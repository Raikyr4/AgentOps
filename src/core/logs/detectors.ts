// Detectores: transformam as contagens por hora em achados priorizados.
//   nova         assinatura que não apareceu nos dias anteriores
//   regressao    surgiu num ambiente depois que a versão atual entrou, e ocorre nela
//   pico         muito acima da mediana diária daquele erro naquele ambiente
//   espalhamento passou a aparecer em mais ambientes de produção
//   canario      existe só em homologação (vai chegar à produção com a versão)
//   divergencia  servidores do mesmo ambiente em versões diferentes

import { hourOf, type CountRow, type LogStore } from './store.ts';
import type { DetectorId, Finding, LogsConfig, RadarStatus } from './types.ts';

const H = 3600e3;
const PESO: Record<DetectorId, number> = { canario: 5, regressao: 4, nova: 3, espalhamento: 3, pico: 2, divergencia: 2 };

export const baseVersion = (v: string | null | undefined) => String(v ?? '').split('+')[0]!;

/** Compara versões numéricas (2026.3.10 > 2026.3.9). */
export function compareVersions(a: string, b: string): number {
  const pa = baseVersion(a).split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = baseVersion(b).split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

const iso = (ms: number) => new Date(ms).toISOString();

interface Resumo {
  n: number;
  porAmbiente: Map<string, number>;
  tenants: Set<string>;
  porVersao: Map<string, number>;
  hosts: Set<string>;
}

function summarize(linhas: CountRow[]): Map<string, Resumo> {
  const out = new Map<string, Resumo>();
  for (const l of linhas) {
    let r = out.get(l.assinatura);
    if (!r) out.set(l.assinatura, (r = { n: 0, porAmbiente: new Map(), tenants: new Set(), porVersao: new Map(), hosts: new Set() }));
    r.n += l.n;
    r.porAmbiente.set(l.ambiente, (r.porAmbiente.get(l.ambiente) ?? 0) + l.n);
    if (l.tenant !== 'N/A') r.tenants.add(`${l.ambiente}|${l.tenant}`);
    r.porVersao.set(l.versao, (r.porVersao.get(l.versao) ?? 0) + l.n);
    r.hosts.add(l.host);
  }
  return out;
}

/** Peso do detector x volume (log) x clientes afetados x ambientes. */
export function score(detector: DetectorId, n: number, tenants: number, ambientes: number): number {
  const v = PESO[detector] * Math.log2(1 + n) * (1 + Math.log(1 + tenants)) * (1 + 0.5 * Math.max(0, ambientes - 1));
  return Math.round(v * 10) / 10;
}

const top = (m: Map<string, number>, k = 5) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([chave, n]) => ({ chave, n }));

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export interface DetectResult {
  achados: Finding[];
  avisos: string[];
  radar?: RadarStatus;
}

export function detect(store: LogStore, cfg: LogsConfig, relogio = new Date()): DetectResult {
  const d = cfg.detectores;
  const avisos: string[] = [];
  const achados: Finding[] = [];
  const fontes = cfg.fontes.filter((f) => f.ativo).map((f) => f.id);
  const histIniIso = store.historyStart(fontes);
  if (!histIniIso) return { achados, avisos: ['Ainda não há histórico: rode a primeira coleta.'] };
  const histIni = Date.parse(histIniIso);
  // Coleta parada (VPN, app fechado): a análise vai até onde há dados, em vez de olhar uma janela
  // recente vazia (onde tudo pareceria ter sumido).
  const histFimIso = store.historyEnd(fontes);
  const atrasoH = histFimIso ? (relogio.getTime() - Date.parse(histFimIso)) / H : Infinity;
  const atrasada = atrasoH > 3 && !!histFimIso;
  const agora = atrasada ? new Date(histFimIso) : relogio;
  if (atrasada) {
    avisos.push(`A coleta parou em ${fmtHora(histFimIso)} (${Math.round(atrasoH)} h atrás): o radar mostra a análise até lá. Colete de novo para chegar ao presente.`);
  }
  const agoraMs = agora.getTime();
  const recenteIni = agoraMs - d.horasRecentes * H;
  const horasAntes = (recenteIni - histIni) / H;
  const historicoOk = horasAntes >= d.horasHistoricoMinimo;
  const espalhamentoOk = horasAntes >= d.horasRecentes;
  const esperando: DetectorId[] = historicoOk ? [] : ['nova', 'pico', 'regressao', 'canario'];
  if (!espalhamentoOk) esperando.push('espalhamento');
  // o pico compara com 3 períodos anteriores inteiros (liga depois dos outros)
  const blocosPico = Math.min(d.diasBaseline, Math.floor(horasAntes / d.horasRecentes));
  if (historicoOk && blocosPico < 3) esperando.push('pico');
  const radar: RadarStatus = {
    ate: agora.toISOString(), atrasada, horasHistorico: Math.max(0, Math.round(horasAntes)),
    horasColetadas: Math.max(0, Math.round((agoraMs - histIni) / H)),
    horasMinimo: d.horasHistoricoMinimo, horasRecentes: d.horasRecentes,
    ligados: (['nova', 'regressao', 'pico', 'espalhamento', 'canario', 'divergencia'] as DetectorId[]).filter((x) => !esperando.includes(x)),
    esperando,
  };
  if (!historicoOk) {
    avisos.push(`Histórico curto (${radar.horasHistorico} h antes das últimas ${d.horasRecentes} h; mínimo ${d.horasHistoricoMinimo} h): erro novo, pico, regressão e canário ligam quando houver mais histórico.`);
  }

  const recentes = store.countsSince(hourOf(iso(recenteIni)), hourOf(iso(agoraMs + H)));
  const resumo = summarize(recentes);
  let homolog: RegExp;
  try {
    homolog = new RegExp(cfg.padraoHomologacao || '(?!)', 'i');
  } catch {
    homolog = /(?!)/;
    avisos.push('O padrão de homologação é uma expressão inválida; o canário ficou desligado.');
  }
  const ehHml = (ambiente: string, host: string) => homolog.test(ambiente) || homolog.test(host);

  const detalheBase = (id: string, r: Resumo) => {
    const a = store.signature(id);
    return {
      assinatura: id,
      tipo: a?.tipoRaiz ?? '?',
      base: a?.base,
      frames: (a?.frames ?? []).slice(0, 3).map((f) => f.metodo),
      arquivo: a?.frames.find((f) => f.arquivo)?.arquivo ?? null,
      mensagem: a?.mensagemNormalizada.slice(0, 200),
      ocorrencias: r.n,
      ambientes: top(r.porAmbiente, 10),
      tenants: r.tenants.size,
      versoes: top(r.porVersao, 5),
      primeiraVez: a?.primeiraVez,
    };
  };
  const rotulo = (id: string) => {
    const a = store.signature(id);
    const onde = a?.frames[0]?.metodo ?? a?.mensagemNormalizada.slice(0, 80) ?? '';
    return `${a?.tipoRaiz ?? '?'} em ${onde}`;
  };

  // 1) nova
  if (historicoOk) {
    const novidadeIni = hourOf(iso(Math.max(histIni, recenteIni - d.diasNovidade * 24 * H)));
    const anteriores = new Set(store.countsSince(novidadeIni, hourOf(iso(recenteIni))).map((l) => l.assinatura));
    for (const [id, r] of resumo) {
      if (anteriores.has(id)) continue;
      achados.push({
        detector: 'nova', chave: `nova|${id}`, assinatura: id,
        pontuacao: score('nova', r.n, r.tenants.size, r.porAmbiente.size),
        titulo: `Erro novo: ${rotulo(id)}`,
        detalhe: detalheBase(id, r),
      });
    }
  }

  // 2) regressão de versão
  if (historicoOk) {
    const inicioVersao = store.firstHourByVersion();
    const inicioAmbiente = store.firstHourByEnvironmentAll();
    const versaoRecente = new Map<string, Map<string, number>>();
    for (const l of recentes) {
      if (l.versao === 'N/A') continue;
      const m = versaoRecente.get(l.ambiente) ?? new Map<string, number>();
      m.set(baseVersion(l.versao), (m.get(baseVersion(l.versao)) ?? 0) + l.n);
      versaoRecente.set(l.ambiente, m);
    }
    for (const [id, r] of resumo) {
      const primeiraPorAmb = store.firstHourByEnvironment(id);
      const regressoes: Record<string, unknown>[] = [];
      let versaoAlvo = '';
      for (const ambiente of r.porAmbiente.keys()) {
        const atual = top(versaoRecente.get(ambiente) ?? new Map(), 1)[0]?.chave;
        if (!atual) continue;
        const desdeLog = inicioVersao.get(`${ambiente.toLowerCase()}|${atual}`);
        const desde = desdeLog ? Date.parse(`${desdeLog}:00:00Z`) : NaN;
        // precisa ter visto o ambiente na versão anterior por um tempo, sem esse erro
        if (!Number.isFinite(desde) || desde - histIni < d.horasHistoricoMinimo * H) continue;
        const visto = inicioAmbiente.get(ambiente.toLowerCase());
        if (!visto || Date.parse(`${visto}:00:00Z`) > desde - d.horasHistoricoMinimo * H) continue;
        const primeira = primeiraPorAmb.get(ambiente);
        if (!primeira || primeira < hourOf(iso(desde))) continue;
        const linhas = recentes.filter((l) => l.assinatura === id && l.ambiente === ambiente);
        const comVersao = linhas.filter((l) => l.versao !== 'N/A');
        const daAtual = comVersao.filter((l) => baseVersion(l.versao) === atual).reduce((s, l) => s + l.n, 0);
        const totalComVersao = comVersao.reduce((s, l) => s + l.n, 0);
        if (totalComVersao > 0 && daAtual / totalComVersao < 0.8) continue;
        const anterior = store.previousVersion(ambiente, atual);
        regressoes.push({ ambiente, versao: atual, versaoAnterior: anterior, desde: iso(desde), primeiraOcorrencia: primeira, ocorrencias: r.porAmbiente.get(ambiente) });
        if (!versaoAlvo || compareVersions(atual, versaoAlvo) > 0) versaoAlvo = atual;
      }
      if (!regressoes.length) continue;
      achados.push({
        detector: 'regressao', chave: `regressao|${id}|${versaoAlvo}`, assinatura: id,
        pontuacao: score('regressao', r.n, r.tenants.size, regressoes.length),
        titulo: `Regressão na ${versaoAlvo}: ${rotulo(id)}`,
        detalhe: { ...detalheBase(id, r), regressoes },
      });
    }
  }

  // 3) pico
  if (historicoOk) {
    const blocos = blocosPico;
    if (blocos < 3) avisos.push(`Pico desligado: precisa de 3 períodos de ${d.horasRecentes} h de base (há ${blocos}).`);
    else {
      const baseIni = recenteIni - blocos * d.horasRecentes * H;
      const porBloco = new Map<string, number[]>();
      for (const l of store.countsSince(hourOf(iso(baseIni)), hourOf(iso(recenteIni)))) {
        const b = Math.floor((Date.parse(`${l.hora}:00:00Z`) - baseIni) / (d.horasRecentes * H));
        if (b < 0 || b >= blocos) continue;
        const k = `${l.assinatura}|${l.ambiente}`;
        const arr = porBloco.get(k) ?? new Array<number>(blocos).fill(0);
        arr[b]! += l.n;
        porBloco.set(k, arr);
      }
      for (const [id, r] of resumo) {
        for (const [ambiente, n] of r.porAmbiente) {
          const base = porBloco.get(`${id}|${ambiente}`);
          if (!base || base.every((x) => x === 0)) continue; // sem base: caso de "nova" ou "espalhamento"
          const med = median(base);
          if (n < d.minimoPico || n <= d.fatorPico * Math.max(med, 1)) continue;
          const tenants = [...r.tenants].filter((t) => t.startsWith(`${ambiente}|`)).length;
          achados.push({
            detector: 'pico', chave: `pico|${id}|${ambiente}`, assinatura: id, ambiente,
            pontuacao: score('pico', n, tenants, 1),
            titulo: `Pico em ${ambiente} (${n} contra mediana ${med}): ${rotulo(id)}`,
            detalhe: { ...detalheBase(id, r), ambiente, recente: n, medianaBase: med, base },
          });
        }
      }
    }
  }

  // 4) espalhamento (precisa da janela anterior inteira para comparar)
  if (espalhamentoOk) {
    const anteriorIni = recenteIni - d.horasRecentes * H;
    const anteriores = summarize(store.countsSince(hourOf(iso(anteriorIni)), hourOf(iso(recenteIni))));
    for (const [id, r] of resumo) {
      const prod = [...r.porAmbiente.keys()].filter((a) => !homolog.test(a) && a !== 'N/A');
      if (prod.length < d.minimoAmbientesEspalhamento) continue;
      const antes = new Set([...(anteriores.get(id)?.porAmbiente.keys() ?? [])].filter((a) => !homolog.test(a)));
      const novos = prod.filter((a) => !antes.has(a));
      if (!novos.length) continue;
      achados.push({
        detector: 'espalhamento', chave: `espalhamento|${id}`, assinatura: id,
        pontuacao: score('espalhamento', r.n, r.tenants.size, prod.length),
        titulo: `Espalhando (${prod.length} ambientes, +${novos.length}): ${rotulo(id)}`,
        detalhe: { ...detalheBase(id, r), ambientesNovos: novos, ambientesAntes: [...antes] },
      });
    }
  }

  // 5) canário de homologação
  if (historicoOk) {
    const emProducao = new Set(store.countsSince(hourOf(iso(histIni))).filter((l) => !ehHml(l.ambiente, l.host)).map((l) => l.assinatura));
    for (const [id, r] of resumo) {
      if (emProducao.has(id)) continue;
      const linhas = recentes.filter((l) => l.assinatura === id);
      if (!linhas.length || !linhas.every((l) => ehHml(l.ambiente, l.host))) continue;
      achados.push({
        detector: 'canario', chave: `canario|${id}`, assinatura: id,
        pontuacao: score('canario', r.n, r.tenants.size, r.porAmbiente.size),
        titulo: `Só em homologação (ainda não chegou à produção): ${rotulo(id)}`,
        detalhe: detalheBase(id, r),
      });
    }
  }

  // 6) divergência de versão entre servidores do mesmo ambiente
  {
    const porAmbiente = new Map<string, Map<string, { versoes: Map<string, number>; erros: number }>>();
    for (const l of recentes) {
      if (l.ambiente === 'N/A') continue;
      const hosts = porAmbiente.get(l.ambiente) ?? new Map<string, { versoes: Map<string, number>; erros: number }>();
      const h = hosts.get(l.host) ?? { versoes: new Map<string, number>(), erros: 0 };
      h.erros += l.n;
      if (l.versao !== 'N/A') h.versoes.set(baseVersion(l.versao), (h.versoes.get(baseVersion(l.versao)) ?? 0) + l.n);
      hosts.set(l.host, h);
      porAmbiente.set(l.ambiente, hosts);
    }
    for (const [ambiente, hosts] of porAmbiente) {
      const servidores = [...hosts]
        .map(([host, h]) => ({ host, versao: top(h.versoes, 1)[0]?.chave ?? null, erros: h.erros }))
        .filter((s): s is { host: string; versao: string; erros: number } => s.versao !== null);
      const versoes = [...new Set(servidores.map((s) => s.versao))].sort(compareVersions);
      if (versoes.length < 2) continue;
      achados.push({
        detector: 'divergencia', chave: `divergencia|${ambiente}|${versoes.join(',')}`, ambiente,
        pontuacao: score('divergencia', servidores.reduce((s, x) => s + x.erros, 0), 0, 1),
        titulo: `Servidores de ${ambiente} em versões diferentes (${versoes.join(' / ')})`,
        detalhe: { ambiente, versoes, servidores },
      });
    }
  }

  achados.sort((x, y) => y.pontuacao - x.pontuacao);
  return { achados, avisos, radar };
}

/** "15/12 17:16" no fuso da máquina. */
function fmtHora(isoTs: string): string {
  return new Date(isoTs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
