// Ritmo das leituras de uso. Cada leitura abre o CLI, que consulta o servidor; pedir demais leva a HTTP 429.
//
// - Leitura boa vale 4 minutos (ou até uma janela renovar). O botão de atualizar relê depois de 10 s.
// - Durante um turno, o próprio Claude Code manda o uso das janelas (rate_limit_event): isso entra
//   por `patch`, em tempo real e sem consulta a mais.
// - Falhou: espera 5 min, dobrando até 1 hora, inclusive para o botão.
// - Enquanto falha, continua valendo a última leitura boa (também a guardada de antes de abrir o app).

import type { UsageInfo, UsageWindow } from './usage.ts';
import type { EngineName } from './types.ts';

const INTERVALO_MS = 4 * 60_000;
const BOTAO_MS = 10_000;
const ESPERA_MS = 5 * 60_000;
const ESPERA_MAX_MS = 60 * 60_000;

interface Estado {
  boa?: UsageInfo;
  falha?: UsageInfo;
  falhas: number;
  proximaEm: number;
  emCurso?: Promise<UsageInfo>;
}

export interface UsageGateOptions {
  /** Chamado quando a última leitura boa de alguma conta muda (para guardar em disco). */
  onChange?: (boas: Record<string, UsageInfo>) => void;
}

export function createUsageGate(now: () => number = Date.now, opts: UsageGateOptions = {}) {
  const estados = new Map<string, Estado>();

  const renovou = (u: UsageInfo) => u.janelas.some((w) => w.renovaEm !== undefined && w.renovaEm > u.lidoEm && w.renovaEm <= now());
  // Janela que já renovou desde a leitura (app fechado, leitura falhando): o uso dela recomeçou do zero.
  const atual = (u: UsageInfo): UsageInfo => (renovou(u)
    ? { ...u, janelas: u.janelas.map((w) => (w.renovaEm !== undefined && w.renovaEm <= now() ? { ...w, usadoPct: 0, renovaEm: undefined } : w)) }
    : u);
  const avisar = () => {
    if (!opts.onChange) return;
    const boas: Record<string, UsageInfo> = {};
    for (const [k, e] of estados) if (e.boa) boas[k] = e.boa;
    opts.onChange(boas);
  };
  const estado = (key: string): Estado => {
    let e = estados.get(key);
    if (!e) estados.set(key, (e = { falhas: 0, proximaEm: 0 }));
    return e;
  };

  return {
    get(key: string, read: () => Promise<UsageInfo>, atualizar = false): Promise<UsageInfo> {
      const e = estado(key);
      if (e.emCurso) return e.emCurso;
      const guardada = e.falhas ? (e.boa ?? e.falha) : e.boa;
      if (guardada && now() < e.proximaEm) {
        const idade = now() - guardada.lidoEm;
        const reler = !e.falhas && ((atualizar && idade >= BOTAO_MS) || renovou(guardada));
        if (!reler) return Promise.resolve(e.falhas && !e.boa ? { ...guardada, tentaEm: e.proximaEm } : atual(guardada));
      }
      e.emCurso = read().then((u) => {
        if (u.falhou) {
          e.falhas += 1;
          e.falha = u;
          e.proximaEm = now() + Math.min(ESPERA_MS * 2 ** (e.falhas - 1), ESPERA_MAX_MS);
          return e.boa ? atual(e.boa) : { ...u, tentaEm: e.proximaEm };
        }
        e.falhas = 0;
        e.boa = u;
        e.proximaEm = now() + INTERVALO_MS;
        avisar();
        return u;
      }).finally(() => { e.emCurso = undefined; });
      return e.emCurso;
    },
    /**
     * Uso que o CLI informou no meio de um turno: troca as janelas da leitura guardada (mantém plano e
     * crédito) e adia a próxima consulta, que seria repetida. Sem leitura guardada, vira a leitura.
     */
    patch(key: string, motor: EngineName, janelas: UsageWindow[]): UsageInfo | undefined {
      if (!janelas.length) return undefined;
      const e = estado(key);
      const base = e.boa ?? { motor, janelas: [], plano: e.falha?.plano, lidoEm: 0 };
      const porDuracao = new Map(base.janelas.map((w) => [w.minutos, w]));
      for (const w of janelas) porDuracao.set(w.minutos, w);
      e.boa = { ...base, janelas: [...porDuracao.values()].sort((a, b) => a.minutos - b.minutos), lidoEm: now() };
      delete e.boa.erro;
      delete e.boa.falhou;
      e.proximaEm = Math.max(e.proximaEm, now() + INTERVALO_MS);
      avisar();
      return e.boa;
    },
    /** Leituras boas guardadas de antes de abrir o app: valem até a primeira leitura nova. */
    seed(boas: Record<string, UsageInfo> | undefined): void {
      for (const [k, u] of Object.entries(boas ?? {})) {
        if (!u || !Array.isArray(u.janelas) || typeof u.lidoEm !== 'number') continue;
        const e = estado(k);
        if (!e.boa) e.boa = u;
      }
    },
    /** Login, logout ou CLI atualizado: o que estava guardado não vale mais. */
    clear(): void {
      estados.clear();
      avisar();
    },
  };
}
