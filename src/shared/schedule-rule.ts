// Regras de horário dos agendamentos: funções puras, usadas pelo relógio (processo principal)
// e pela interface (descrição e próxima execução). Sem nada do Node.

/** Dias da semana: 0 = domingo ... 6 = sábado (como Date.getDay). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type ScheduleRule =
  /** Em horários fixos ("09:00", "14:30") nos dias escolhidos (vazio = todos os dias). */
  | { tipo: 'horarios'; horarios: string[]; dias: Weekday[] }
  /** A cada N minutos, opcionalmente só dentro de uma faixa do dia e em certos dias. */
  | { tipo: 'intervalo'; minutos: number; dias: Weekday[]; de?: string; ate?: string };

const DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DIA_CURTO = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** "9:5" → 545 (minutos do dia); inválido → undefined. */
export function parseTime(s: string): number | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * 60 + mi : undefined;
}

export const formatTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Confere e normaliza a regra (horários ordenados e sem repetição). Lança erro com a explicação. */
export function normalizeRule(r: ScheduleRule): ScheduleRule {
  const dias = [...new Set((r.dias ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() as Weekday[];
  if (r.tipo === 'horarios') {
    const mins = [...new Set(r.horarios.map((h) => {
      const v = parseTime(h);
      if (v === undefined) throw new Error(`Horário inválido: "${h}". Use HH:MM, como 09:30.`);
      return v;
    }))].sort((a, b) => a - b);
    if (!mins.length) throw new Error('Escolha pelo menos um horário.');
    return { tipo: 'horarios', horarios: mins.map(formatTime), dias };
  }
  const minutos = Math.round(Number(r.minutos));
  // Mais que 12 h fica melhor como horário fixo (ex.: todo dia às 09:00).
  if (!Number.isFinite(minutos) || minutos < 5 || minutos > 12 * 60) throw new Error('O intervalo vai de 5 minutos a 12 horas. Para menos vezes, use horários fixos.');
  const de = r.de ? parseTime(r.de) : undefined;
  const ate = r.ate ? parseTime(r.ate) : undefined;
  if ((r.de && de === undefined) || (r.ate && ate === undefined)) throw new Error('Faixa do dia inválida. Use HH:MM.');
  if (de !== undefined && ate !== undefined && ate <= de) throw new Error('O fim da faixa do dia precisa ser depois do começo.');
  return { tipo: 'intervalo', minutos, dias, ...(de !== undefined ? { de: formatTime(de) } : {}), ...(ate !== undefined ? { ate: formatTime(ate) } : {}) };
}

/** Meia-noite local do dia de `t`, somando `dias`. */
function startOfDay(t: number, dias = 0): Date {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + dias);
  return d;
}

/** Data local do dia `base` no minuto `min` (respeita horário de verão: usa setHours, não soma ms). */
function at(base: Date, min: number): number {
  const d = new Date(base);
  d.setHours(Math.floor(min / 60), min % 60, 0, 0);
  return d.getTime();
}

/**
 * Próxima execução estritamente depois de `depois` (epoch ms), no horário local. Undefined só para
 * regra sem nenhum horário possível (não acontece com regra normalizada).
 */
export function nextRun(regra: ScheduleRule, depois: number): number | undefined {
  const r = normalizeRule(regra);
  const diaOk = (d: Date) => !r.dias.length || r.dias.includes(d.getDay() as Weekday);
  for (let i = 0; i <= 8; i++) {
    const dia = startOfDay(depois, i);
    if (!diaOk(dia)) continue;
    if (r.tipo === 'horarios') {
      for (const h of r.horarios) {
        const t = at(dia, parseTime(h)!);
        if (t > depois) return t;
      }
      continue;
    }
    // Intervalo: os horários do dia são de + k*minutos (sem faixa: a partir da meia-noite), até o fim da faixa.
    const ini = r.de ? parseTime(r.de)! : 0;
    const fim = r.ate ? parseTime(r.ate)! : 24 * 60 - 1;
    for (let m = ini; m <= fim; m += r.minutos) {
      const t = at(dia, m);
      if (t > depois) return t;
    }
  }
  return undefined;
}

/** Texto curto da regra: "seg a sex às 09:00 e 14:00", "a cada 2 h, das 08:00 às 18:00". */
export function describeRule(regra: ScheduleRule): string {
  const dias = regra.dias ?? [];
  const quando = !dias.length || dias.length === 7 ? 'todo dia'
    : dias.join(',') === '1,2,3,4,5' ? 'seg a sex'
      : dias.join(',') === '0,6' ? 'fim de semana'
        : dias.length === 1 ? `toda ${DIA[dias[0]!]}` : dias.map((d) => DIA_CURTO[d]).join(', ');
  if (regra.tipo === 'horarios') {
    const hs = regra.horarios;
    return `${quando} às ${hs.length > 1 ? `${hs.slice(0, -1).join(', ')} e ${hs[hs.length - 1]}` : hs[0]}`;
  }
  const m = regra.minutos;
  const cada = m % 60 === 0 ? `${m / 60} h` : `${m} min`;
  const faixa = regra.de || regra.ate ? `, das ${regra.de ?? '00:00'} às ${regra.ate ?? '23:59'}` : '';
  return `a cada ${cada}${faixa}, ${quando}`;
}

