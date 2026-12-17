// Coleta incremental: de cada fonte, busca as janelas ainda não coletadas até "agora - atraso".
// Cada janela é gravada numa transação junto com o avanço do cursor: uma falha no meio não conta
// nada duas vezes. Entre janelas o laço devolve a vez ao processo (a interface não trava).

import { fetchErrors, type Connection } from './kibana.ts';
import type { Noise } from './noise.ts';
import { computeSignature, sanitize } from './signature.ts';
import { hourOf, RELEITURA_MIN, type LogStore } from './store.ts';
import type { LogsConfig, Occurrence, Signature } from './types.ts';

const MIN = 60e3;
const JANELA_MIN = 60;
const MAX_POR_COLETA = 1_000_000;
/** Documentos por transação na gravação. */
// pedaços pequenos: cada um trava o processo principal por pouco tempo (a janela continua respondendo)
const LOTE_GRAVACAO = 1000;

export interface IngestResult {
  documentos: number;
  suprimidos: number;
  novas: number;
  repetidos: number;
}

const vazio = (): IngestResult => ({ documentos: 0, suprimidos: 0, novas: 0, repetidos: 0 });

/** Grava um lote (assinatura, contagem por hora e amostra mascarada) na transação corrente. */
export function ingest(store: LogStore, cfg: Pick<LogsConfig, 'framesExternos' | 'amostrasPorDia'>, noise: Noise, lote: Occurrence[]): IngestResult {
  const r = vazio();
  // o mesmo erro costuma se repetir com o texto idêntico: a assinatura é calculada uma vez por texto
  const assinaturas = new Map<string, Signature>();
  for (const o of lote) {
    if (!store.markSeen(o.docId, o.ts)) { r.repetidos++; continue; }
    const chave = `${o.fonte}\u0000${o.processo ?? ''}\u0000${o.mensagem}`;
    let a = assinaturas.get(chave);
    if (!a) { a = computeSignature(o, cfg.framesExternos); assinaturas.set(chave, a); }
    const regra = noise.match(o, a);
    if (regra) { store.addNoise(hourOf(o.ts), regra); r.suprimidos++; continue; }
    if (!store.hasSignature(a.id)) r.novas++;
    const querAmostra = store.samplesOnDay(a.id, o.ts.slice(0, 10)) < cfg.amostrasPorDia;
    store.addOccurrence(o, a, querAmostra ? sanitize(o.mensagem).slice(0, 20_000) : null);
    r.documentos++;
  }
  return r;
}

export interface CollectProgress {
  fonte: string;
  ate: string;
  documentos: number;
}

export async function collect(opts: {
  store: LogStore;
  cfg: LogsConfig;
  noise: Noise;
  con: Connection;
  agora?: Date;
  signal?: AbortSignal;
  progresso?: (p: CollectProgress) => void;
  /** Tempo de cada janela (para medir a coleta). */
  medida?: (m: { fonte: string; de: string; documentos: number; baixarMs: number; gravarMs: number }) => void;
  /** Espera entre tentativas de rede (testes usam 0). */
  esperaMs?: number;
}): Promise<IngestResult & { avisos: string[] }> {
  const { store, cfg, noise, con } = opts;
  const agora = opts.agora ?? new Date();
  const total = { ...vazio(), avisos: [] as string[] };
  const limite = new Date(Math.floor((agora.getTime() - cfg.minutosAtraso * MIN) / MIN) * MIN);
  const fontes = cfg.fontes.filter((f) => f.ativo);
  // as fontes andam juntas (o limite de buscas ao mesmo tempo fica na conexão) e uma não derruba
  // a outra: o que uma já gravou vale, e a falha vira aviso com o nome da fonte
  const falhas: string[] = [];
  await Promise.all(fontes.map(async (fonte) => { try {
    const cur = store.cursor(fonte.id);
    const inicioHist = cur?.inicio ?? new Date(limite.getTime() - cfg.horasPrimeiraColeta * 3600e3).toISOString();
    // relê um pedaço antes do cursor: documentos atrasados entram, os já contados saem pelo id
    let de = new Date(cur ? Math.max(Date.parse(cur.inicio), Date.parse(cur.ate) - RELEITURA_MIN * MIN) : Date.parse(inicioHist));
    let daFonte = 0;
    // o mesmo aviso (milissegundo cheio) volta na releitura: uma vez por coleta basta
    const avisos = new Set<string>();
    const avisar = (m: string) => { if (!avisos.has(m)) { avisos.add(m); total.avisos.push(m); } };
    const baixar = (a: Date, b: Date) => {
      const p = (async () => {
        const lote: Occurrence[] = [];
        for await (const parte of fetchErrors(con, cfg, fonte, a, b, opts.esperaMs, undefined, avisar)) lote.push(...parte);
        return lote;
      })();
      p.catch(() => {}); // quem espera é o laço; sem isso, a janela adiantada que falha vira rejeição solta
      return p;
    };
    const fimDe = (a: Date) => new Date(Math.min(a.getTime() + JANELA_MIN * MIN, limite.getTime()));
    let adiantada: { de: Date; lote: Promise<Occurrence[]> } | undefined;
    while (de < limite) {
      if (opts.signal?.aborted) return;
      if (daFonte >= MAX_POR_COLETA) {
        total.avisos.push(`${fonte.nome}: teto de ${MAX_POR_COLETA} erros por coleta; o resto fica para a próxima (parou em ${de.toISOString()}).`);
        break;
      }
      const ate = fimDe(de);
      const t0 = Date.now();
      const lote = await (adiantada?.de.getTime() === de.getTime() ? adiantada.lote : baixar(de, ate));
      const t1 = Date.now();
      // a próxima janela já vai baixando enquanto esta é gravada
      adiantada = ate < limite && !opts.signal?.aborted ? { de: ate, lote: baixar(ate, fimDe(ate)) } : undefined;
      // grava em pedaços, devolvendo a vez entre eles (a tela continua respondendo); o cursor só anda
      // no último: se cair no meio, a janela é relida e os ids já gravados não contam de novo
      const r = vazio();
      for (let i = 0; i < lote.length || i === 0; i += LOTE_GRAVACAO) {
        const pedaco = lote.slice(i, i + LOTE_GRAVACAO);
        const ultimo = i + LOTE_GRAVACAO >= lote.length;
        const res = store.transaction(() => {
          const x = ingest(store, cfg, noise, pedaco);
          if (ultimo) {
            // o cursor nunca volta (a releitura começa antes dele)
            const atual = store.cursor(fonte.id)?.ate;
            store.advanceCursor(fonte.id, inicioHist, atual && atual > ate.toISOString() ? atual : ate.toISOString());
          }
          return x;
        });
        r.documentos += res.documentos; r.suprimidos += res.suprimidos; r.novas += res.novas; r.repetidos += res.repetidos;
        if (!ultimo) await new Promise((ok) => setImmediate(ok));
      }
      opts.medida?.({ fonte: fonte.nome, de: de.toISOString(), documentos: lote.length, baixarMs: t1 - t0, gravarMs: Date.now() - t1 });
      total.documentos += r.documentos;
      total.suprimidos += r.suprimidos;
      total.novas += r.novas;
      total.repetidos += r.repetidos;
      daFonte += r.documentos;
      de = ate;
      opts.progresso?.({ fonte: fonte.nome, ate: ate.toISOString(), documentos: total.documentos });
      await new Promise((ok) => setImmediate(ok));
    }
  } catch (err) {
    const msg = (err as Error).message;
    falhas.push(msg);
    total.avisos.push(`${fonte.nome}: ${msg}`);
  } }));
  if (fontes.length && falhas.length === fontes.length) throw new Error(falhas[0]);
  // os ids só precisam cobrir a janela de releitura (com folga), a partir do cursor mais atrasado
  const fim = store.historyEnd(fontes.map((f) => f.id));
  if (fim) store.forgetSeen(new Date(Date.parse(fim) - 3 * RELEITURA_MIN * MIN).toISOString());
  return total;
}
