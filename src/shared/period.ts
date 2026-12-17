// Período do painel de logs: atalhos (hoje, semana, 7 dias, 30 dias, mês) e intervalo de datas,
// sempre em dias inteiros no fuso de São Paulo. A semana começa na segunda-feira.
// Puro (sem Node nem DOM): o processo principal resolve as faixas e a tela monta os rótulos.

export const FUSO = 'America/Sao_Paulo';
/** 1 = segunda-feira (ISO 8601). */
export const INICIO_SEMANA = 1;

export type PeriodPreset = 'hoje' | 'semana' | '7d' | '30d' | 'mes';
export type LogPeriod = { tipo: PeriodPreset } | { tipo: 'intervalo'; de: string; ate: string };

export const PERIODO_PADRAO: LogPeriod = { tipo: 'semana' };

export const PRESET_LABEL: Record<PeriodPreset, string> = {
  hoje: 'Hoje',
  semana: 'Esta semana',
  '7d': '7 dias',
  '30d': '30 dias',
  mes: 'Mês atual',
};

/**
 * Faixa de tempo: dias inteiros (no rollup diário, `contagens_dia`) mais um pedaço em horas
 * (na tabela por hora, `contagens`). Os dois lados são opcionais e não se sobrepõem.
 */
export interface TimeRange {
  /** Primeiro e último dia (AAAA-MM-DD, no fuso), inclusivos. */
  dias?: [string, string];
  /** Trechos em horas UTC (AAAA-MM-DDTHH): início inclusivo, fim exclusivo. */
  horas?: [string, string][];
}

export interface ResolvedPeriod {
  periodo: LogPeriod;
  /** Primeiro e último dia do período (inclusivos, no fuso). */
  diaIni: string;
  diaFim: string;
  dias: number;
  /** O período inclui hoje (ainda está correndo). */
  emCurso: boolean;
  /** Mesmas datas em horas UTC (início inclusivo, fim exclusivo, cortado em "agora"). */
  horaIni: string;
  horaFim: string;
  rotulo: string;
  atual: TimeRange;
  /** Período anterior, com a mesma duração decorrida (na segunda de manhã: a segunda passada até a mesma hora). */
  anterior: TimeRange;
  antDiaIni: string;
  antDiaFim: string;
  /** Início e fim (exclusivo, já cortado) do período anterior, em ms. */
  antIniMs: number;
  antFimMs: number;
  anteriorRotulo: string;
}

const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s: unknown): s is string => typeof s === 'string' && DIA_RE.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));

const partes = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
});
const SEMANA: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Data, hora e dia da semana (0 = domingo) de um instante, no fuso. */
export function localParts(ms: number): { dia: string; hora: number; semana: number } {
  const p = Object.fromEntries(partes.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) % 24, semana: SEMANA[p.weekday!] ?? 0 };
}

const cacheHora = new Map<string, { dia: string; hora: number; semana: number }>();
/** Dia, hora e dia da semana no fuso de uma hora UTC (AAAA-MM-DDTHH). Guarda em cache: a ingestão chama milhares de vezes. */
export function localOfUtcHour(horaUtc: string): { dia: string; hora: number; semana: number } {
  let r = cacheHora.get(horaUtc);
  if (!r) {
    r = localParts(Date.parse(`${horaUtc}:00:00Z`));
    if (cacheHora.size > 20_000) cacheHora.clear();
    cacheHora.set(horaUtc, r);
  }
  return r;
}

/** Dia (AAAA-MM-DD, no fuso) de uma hora UTC. */
export const localDayOfUtcHour = (horaUtc: string) => localOfUtcHour(horaUtc).dia;

/** Soma dias a uma data AAAA-MM-DD (calendário puro, sem fuso). */
export function addDays(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400e3);

/** Instante (ms) em que começa a hora local `hh` do dia, no fuso. */
export function localHourStart(dia: string, hh = 0): number {
  const alvo = Date.parse(`${dia}T${String(hh).padStart(2, '0')}:00:00Z`);
  // acha o deslocamento do fuso nesse instante (duas passadas resolvem mudança de horário)
  let t = alvo;
  for (let i = 0; i < 2; i++) {
    const p = localParts(t);
    const visto = Date.parse(`${p.dia}T${String(p.hora).padStart(2, '0')}:00:00Z`);
    t += alvo - visto;
  }
  return t;
}

const horaUtc = (ms: number) => new Date(ms).toISOString().slice(0, 13);

/** Junta trechos de horas encostados ou sobrepostos. */
function mergeSegments(xs: [string, string][]): [string, string][] {
  const out: [string, string][] = [];
  for (const x of [...xs].sort((p, q) => (p[0] < q[0] ? -1 : 1))) {
    const u = out.at(-1);
    if (u && x[0] <= u[1]) { if (x[1] > u[1]) u[1] = x[1]; } else out.push([x[0], x[1]]);
  }
  return out;
}
const H = 3600e3;

/** Rótulo curto de um dia: 16/12. */
export const shortDay = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

function rotuloDias(a: string, b: string): string {
  if (a === b) return shortDay(a);
  return `${shortDay(a)} a ${shortDay(b)}${a.slice(0, 4) !== b.slice(0, 4) ? `/${b.slice(0, 4)}` : ''}`;
}

/** Datas inicial e final (inclusivas) do período, no fuso. */
export function periodDays(p: LogPeriod, agora = new Date()): [string, string] {
  const hoje = localParts(agora.getTime());
  switch (p.tipo) {
    case 'hoje': return [hoje.dia, hoje.dia];
    case 'semana': return [addDays(hoje.dia, -((hoje.semana - INICIO_SEMANA + 7) % 7)), hoje.dia];
    case '7d': return [addDays(hoje.dia, -6), hoje.dia];
    case '30d': return [addDays(hoje.dia, -29), hoje.dia];
    case 'mes': return [`${hoje.dia.slice(0, 8)}01`, hoje.dia];
    case 'intervalo': {
      let a = isDay(p.de) ? p.de : hoje.dia;
      let b = isDay(p.ate) ? p.ate : a;
      if (b < a) [a, b] = [b, a];
      if (b > hoje.dia) b = hoje.dia;
      if (a > b) a = b;
      return [a, b];
    }
  }
}

/** Normaliza o que veio da tela (atalho desconhecido ou datas inválidas viram o padrão). */
export function cleanPeriod(p: unknown): LogPeriod {
  const x = p as Partial<{ tipo: string; de: string; ate: string }> | undefined;
  if (x?.tipo === 'intervalo' && isDay(x.de) && isDay(x.ate)) return { tipo: 'intervalo', de: x.de, ate: x.ate };
  if (x?.tipo && x.tipo in PRESET_LABEL) return { tipo: x.tipo as PeriodPreset };
  return PERIODO_PADRAO;
}

/**
 * Resolve o período em faixas. `rollupDesde` = primeiro dia que o rollup diário já cobre;
 * dias antes dele saem da tabela por hora (a migração ainda está montando o rollup).
 */
export function resolvePeriod(periodo: LogPeriod, agora = new Date(), rollupDesde = '0000-00-00'): ResolvedPeriod {
  const p = cleanPeriod(periodo);
  const [diaIni, diaFim] = periodDays(p, agora);
  const hoje = localParts(agora.getTime()).dia;
  const emCurso = diaFim === hoje;
  const dias = diffDays(diaIni, diaFim) + 1;
  const agoraHora = horaUtc(agora.getTime() + H); // a hora corrente entra inteira
  const fimMs = (dia: string) => localHourStart(addDays(dia, 1));
  const horaIni = horaUtc(localHourStart(diaIni));
  const horaFimCheia = horaUtc(fimMs(diaFim));
  const horaFim = emCurso && agoraHora < horaFimCheia ? agoraHora : horaFimCheia;

  const faixa = (a: string, b: string, corteMs?: number): TimeRange => {
    // dias inteiros pelo rollup (só os que ele já cobre); antes dele e o último dia cortado, pela tabela por hora
    const ultimoInteiro = corteMs !== undefined ? addDays(b, -1) : b;
    const r: TimeRange = { horas: [] };
    const iniDias = a < rollupDesde ? rollupDesde : a;
    if (a < rollupDesde) {
      const fimHoras = iniDias <= ultimoInteiro ? iniDias : addDays(ultimoInteiro, 1);
      r.horas!.push([horaUtc(localHourStart(a)), horaUtc(localHourStart(fimHoras))]);
    }
    if (iniDias <= ultimoInteiro) r.dias = [iniDias, ultimoInteiro];
    if (corteMs !== undefined) r.horas!.push([horaUtc(localHourStart(b)), horaUtc(corteMs)]);
    r.horas = mergeSegments(r.horas!.filter(([x, y]) => x < y));
    if (!r.horas.length) delete r.horas;
    return r;
  };

  // período atual: rollup até hoje (o dia de hoje está no rollup até agora)
  const atual = faixa(diaIni, diaFim);
  // anterior: semana passada (mesmos dias da semana), mês passado (mesmos dias do mês) ou os N dias logo antes;
  // se o atual está em curso, o último dia do anterior é cortado na mesma hora de agora
  const [antIni, antFim] = previousDays(p, diaIni, diaFim, dias);
  const corte = emCurso ? localHourStart(antFim) + (agora.getTime() - localHourStart(hoje)) : undefined;
  const anterior = faixa(antIni, antFim, corte);
  const antFimMs = corte ?? localHourStart(addDays(antFim, 1));

  const rotulo = p.tipo === 'intervalo' ? rotuloDias(diaIni, diaFim) : `${PRESET_LABEL[p.tipo]} (${rotuloDias(diaIni, diaFim)})`;
  return {
    periodo: p, diaIni, diaFim, dias, emCurso, horaIni, horaFim, rotulo, atual, anterior,
    antDiaIni: antIni, antDiaFim: antFim, antIniMs: localHourStart(antIni), antFimMs, anteriorRotulo: rotuloDias(antIni, antFim),
  };
}

/** Dias do período anterior (inclusivos). */
function previousDays(p: LogPeriod, diaIni: string, diaFim: string, dias: number): [string, string] {
  if (p.tipo === 'semana') return [addDays(diaIni, -7), addDays(diaFim, -7)];
  if (p.tipo === 'mes') {
    // mês passado, do dia 1 até o mesmo dia do mês (ou o último dia dele, se for mais curto)
    const ini = `${addDays(diaIni, -1).slice(0, 8)}01`;
    const ultimo = addDays(diaIni, -1);
    const mesmo = `${ini.slice(0, 8)}${diaFim.slice(8, 10)}`;
    return [ini, isDay(mesmo) && mesmo <= ultimo ? mesmo : ultimo];
  }
  return [addDays(diaIni, -dias), addDays(diaFim, -dias)];
}

/**
 * Janela em horas (24 h, 7 ou 30 dias, contadas de agora para trás) que cobre o começo do período: a tela de um
 * erro abre com ela, para mostrar o mesmo trecho que o painel de onde veio.
 */
export function windowHoursFor(p: LogPeriod, agora = new Date()): 24 | 168 | 720 {
  const desde = (agora.getTime() - localHourStart(periodDays(p, agora)[0])) / 3600e3;
  return desde <= 24 ? 24 : desde <= 168 ? 168 : 720;
}

/** Dia da semana (0 = domingo) de uma data AAAA-MM-DD. */
const diaDaSemana = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();
const inicioDaSemana = (dia: string) => addDays(dia, -((diaDaSemana(dia) - INICIO_SEMANA + 7) % 7));
const ultimoDoMes = (dia: string) => {
  const d = new Date(`${dia.slice(0, 8)}01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
};
const somarMeses = (dia: string, n: number) => {
  const d = new Date(`${dia.slice(0, 8)}01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Período vizinho, para as setas ao lado do seletor: o mês anterior ou seguinte quando o período é um mês,
 * a semana (segunda a domingo) quando é uma semana, e senão o mesmo número de dias encostado.
 * O seguinte para em hoje e volta a ser um atalho quando cai nele; null quando já está em hoje.
 */
export function shiftPeriod(p: LogPeriod, dir: -1 | 1, agora = new Date()): LogPeriod | null {
  const hoje = localParts(agora.getTime()).dia;
  const [a, b] = periodDays(p, agora);
  const mes = a.slice(8) === '01' && (b === ultimoDoMes(a) || (p.tipo === 'mes' && b === hoje));
  const semana = !mes && diaDaSemana(a) === INICIO_SEMANA && (diffDays(a, b) === 6 || (p.tipo === 'semana' && b === hoje));
  let de: string;
  let ate: string;
  if (mes) {
    de = somarMeses(a, dir);
    ate = ultimoDoMes(de);
  } else if (semana) {
    de = addDays(a, 7 * dir);
    ate = addDays(de, 6);
  } else {
    const n = diffDays(a, b) + 1;
    de = addDays(a, n * dir);
    ate = addDays(b, n * dir);
  }
  if (dir > 0 && b >= hoje) return null;
  if (de > hoje) return null;
  if (ate >= hoje) {
    ate = hoje;
    if (mes && de === `${hoje.slice(0, 8)}01`) return { tipo: 'mes' };
    if (semana && de === inicioDaSemana(hoje)) return { tipo: 'semana' };
    const n = diffDays(de, ate) + 1;
    if (!mes && !semana) {
      if (n === 1) return { tipo: 'hoje' };
      if (n === 7) return { tipo: '7d' };
      if (n === 30) return { tipo: '30d' };
    }
  }
  return { tipo: 'intervalo', de, ate };
}

/** Rótulo das datas exatas do período (16/12, 15/12 a 21/12). */
export function periodRangeLabel(p: LogPeriod, agora = new Date()): string {
  const [a, b] = periodDays(p, agora);
  return rotuloDias(a, b);
}
