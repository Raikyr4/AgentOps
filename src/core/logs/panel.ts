// Painel de logs por período (dias inteiros no fuso de São Paulo): KPIs com o período anterior,
// série por severidade, mapa de calor, distribuições e a lista paginada de erros. Tudo agregado
// aqui, no processo principal, a partir do rollup diário e da tabela por hora.

import { addDays, cleanPeriod, localHourStart, localOfUtcHour, resolvePeriod, type LogPeriod, type TimeRange } from '../../shared/period.ts';
import { isSeverity, SEVERIDADES, severityOf, type Severity } from '../../shared/severity.ts';
import { CATEGORIAS, isCategory, type Category } from '../../shared/category.ts';
import { cleanFilter } from './report.ts';
import { hourOf, type LogStore, type SignatureFilter } from './store.ts';
import type { LogsConfig, LogsFilter, LogsPanel, LogsState, SignaturePage } from './types.ts';

const H = 3600e3;
const iso = (ms: number) => new Date(ms).toISOString();

/** Filtro da tela já limpo, com severidade e célula do mapa de calor. */
export function cleanPanelFilter(f: unknown): LogsFilter {
  const o = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
  const out = cleanFilter(o);
  if (isSeverity(o.severidade)) out.severidade = o.severidade;
  if (isCategory(o.categoria)) out.categoria = o.categoria;
  const c = o.celula as { semana?: unknown; hora?: unknown } | undefined;
  const semana = Number(c?.semana);
  const hora = Number(c?.hora);
  if (c && Number.isInteger(semana) && semana >= 0 && semana <= 6 && Number.isInteger(hora) && hora >= 0 && hora <= 23) out.celula = { semana, hora };
  return out;
}

/** Horas UTC de uma faixa cujo dia da semana e hora locais batem com a célula. */
function cellHours(r: TimeRange, celula: { semana: number; hora: number }): string[] {
  const trechos: [number, number][] = [];
  if (r.dias) trechos.push([localHourStart(r.dias[0]), localHourStart(addDays(r.dias[1], 1))]);
  for (const [a, b] of r.horas ?? []) trechos.push([Date.parse(`${a}:00:00Z`), Date.parse(`${b}:00:00Z`)]);
  const out: string[] = [];
  for (const [a, b] of trechos) {
    for (let t = a; t < b; t += H) {
      const h = hourOf(iso(t));
      const l = localOfUtcHour(h);
      if (l.semana === celula.semana && l.hora === celula.hora) out.push(h);
    }
  }
  return out;
}

/** Filtro da tela no formato das consultas (novos = primeira vez a partir de `inicioIso`; célula = lista de horas). */
function sqlFilter(f: LogsFilter, inicioIso: string, r: TimeRange): SignatureFilter {
  const { novos, celula, ...resto } = f;
  const out: SignatureFilter = { ...resto, ...(novos ? { novosDesde: inicioIso } : {}) };
  if (celula) out.horasLista = cellHours(r, celula).concat('vazio'); // 'vazio' garante lista não vazia (nenhuma hora casa)
  return out;
}

/** Soma em memória as contagens agrupadas de uma faixa. */
function summarize(rows: { s: string; amb: string; ten: string; n: number }[], meta: ReturnType<LogStore['signatureMeta']>, novosDe: string, novosAte: string) {
  let n = 0;
  const sigs = new Set<string>();
  const clientes = new Set<string>();
  const novas = new Set<string>();
  const porSev = SEVERIDADES.map(() => ({ n: 0, sigs: new Set<string>() }));
  const porCat = new Map<Category, { n: number; sigs: Set<string> }>();
  const porAmb = new Map<string, { n: number; sigs: Set<string> }>();
  const porFonte = new Map<string, number>();
  for (const r of rows) {
    const q = Number(r.n);
    n += q;
    sigs.add(r.s);
    if (r.ten !== 'N/A') clientes.add(`${r.amb}|${r.ten}`);
    const m = meta.get(r.s);
    const sev = porSev[m?.sev ?? 1]!;
    sev.n += q;
    sev.sigs.add(r.s);
    const cat = m?.cat ?? 'outros';
    const pc = porCat.get(cat) ?? { n: 0, sigs: new Set<string>() };
    pc.n += q;
    pc.sigs.add(r.s);
    porCat.set(cat, pc);
    if (m && m.primeira >= novosDe && m.primeira < novosAte) novas.add(r.s);
    if (m) porFonte.set(m.fonte, (porFonte.get(m.fonte) ?? 0) + q);
    if (r.amb !== 'N/A') {
      const a = porAmb.get(r.amb) ?? { n: 0, sigs: new Set<string>() };
      a.n += q;
      a.sigs.add(r.s);
      porAmb.set(r.amb, a);
    }
  }
  return {
    n, assinaturas: sigs.size, clientes: clientes.size, novas: novas.size, ambientes: porAmb.size,
    porSeveridade: [...SEVERIDADES].reverse().map((s) => ({ severidade: s, n: porSev[SEVERIDADES.indexOf(s)]!.n, assinaturas: porSev[SEVERIDADES.indexOf(s)]!.sigs.size })),
    porCategoria: [...porCat].map(([categoria, c]) => ({ categoria, n: c.n, assinaturas: c.sigs.size }))
      .sort((a, b) => b.n - a.n || CATEGORIAS.indexOf(a.categoria) - CATEGORIAS.indexOf(b.categoria)),
    porAmbiente: [...porAmb].map(([chave, a]) => ({ chave, n: a.n, assinaturas: a.sigs.size })).sort((a, b) => b.n - a.n),
    porFonte: [...porFonte].map(([chave, q]) => ({ chave, n: q })).sort((a, b) => b.n - a.n),
  };
}

export function panel(store: LogStore, cfg: LogsConfig, estado: LogsState, periodoBruto: LogPeriod, filtroBruto: unknown, avisos: string[], agora = new Date()): LogsPanel {
  const rollupDesde = store.rollupFrom();
  const p = resolvePeriod(cleanPeriod(periodoBruto), agora, rollupDesde);
  const filtro = cleanPanelFilter(filtroBruto);
  const iniMs = localHourStart(p.diaIni);
  const meta = store.signatureMeta();

  const fAtual = sqlFilter(filtro, iso(iniMs), p.atual);
  const fAnterior = sqlFilter(filtro, iso(p.antIniMs), p.anterior);
  const atual = summarize(store.rangeGroups(p.atual, fAtual), meta, iso(iniMs), iso(agora.getTime() + 1));
  const anterior = summarize(store.rangeGroups(p.anterior, fAnterior), meta, iso(p.antIniMs), iso(p.antFimMs));
  const horasDecorridas = Math.max(1, Math.round((Math.min(agora.getTime(), localHourStart(addDays(p.diaFim, 1))) - iniMs) / H));

  // série: por hora até 7 dias, por dia acima disso; todas as posições preenchidas (zero onde não houve erro)
  const granularidade: 'hora' | 'dia' = p.dias <= 7 ? 'hora' : 'dia';
  const chaves: string[] = [];
  if (granularidade === 'hora') {
    for (let t = Date.parse(`${p.horaIni}:00:00Z`); t < Date.parse(`${p.horaFim}:00:00Z`); t += H) chaves.push(hourOf(iso(t)));
  } else {
    for (let d = p.diaIni; d <= p.diaFim; d = addDays(d, 1)) chaves.push(d);
  }
  const vazio = () => ({ critica: 0, alta: 0, media: 0, baixa: 0 }) as Record<Severity, number>;
  const porChave = new Map(chaves.map((k) => [k, vazio()]));
  const faixaSerie: TimeRange = granularidade === 'hora' ? { horas: [[p.horaIni, p.horaFim]] } : p.atual;
  for (const x of store.rangeSeries(faixaSerie, granularidade, fAtual)) {
    const v = porChave.get(x.t);
    if (v) v[severityOf(meta.get(x.s)?.sev ?? 1)] += Number(x.n);
  }
  const serie = chaves.map((t) => ({ t, ...porChave.get(t)! }));

  // mapa de calor (dia da semana x hora local): da própria série por hora, ou de uma soma por hora nos períodos longos
  const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const porHora = granularidade === 'hora'
    ? serie.map((x) => ({ t: x.t, n: x.critica + x.alta + x.media + x.baixa }))
    : store.hourTotals(p.horaIni, p.horaFim, fAtual);
  for (const x of porHora) {
    if (!x.n) continue;
    const l = localOfUtcHour(x.t);
    heatmap[l.semana]![l.hora]! += Number(x.n);
  }

  const semFiltro = !Object.keys(filtro).length;
  const geral = semFiltro ? atual : summarize(store.rangeGroups(p.atual, {}), meta, iso(iniMs), iso(agora.getTime() + 1));
  const ruido = store.noiseBetween(p.horaIni, p.horaFim).map((r) => ({ ...r, motivo: cfg.ruido.find((x) => x.id === r.regra)?.motivo ?? 'Regra removida' }));
  const nomeFonte = (id: string) => cfg.fontes.find((f) => f.id === id)?.nome ?? id;
  return {
    estado,
    periodo: p,
    filtro,
    opcoes: {
      ambientes: geral.porAmbiente.slice(0, 300).map(({ chave, n }) => ({ chave, n })),
      versoes: store.rangeBy(p.atual, 'versao', {}, 60).map(({ chave, n }) => ({ chave, n })),
      fontes: geral.porFonte.map(({ chave, n }) => ({ chave, n, nome: nomeFonte(chave) })),
      categorias: geral.porCategoria.map(({ categoria, n }) => ({ chave: categoria, n })),
    },
    kpis: {
      ocorrencias: atual.n,
      ocorrenciasAnterior: anterior.n,
      assinaturas: atual.assinaturas,
      assinaturasAnterior: anterior.assinaturas,
      novas: atual.novas,
      novasAnterior: anterior.novas,
      ambientes: atual.ambientes,
      clientes: atual.clientes,
      porHora: Math.round((atual.n / horasDecorridas) * 10) / 10,
      suprimidos: ruido.reduce((s, r) => s + r.n, 0),
    },
    granularidade,
    serie,
    porSeveridade: atual.porSeveridade,
    porCategoria: atual.porCategoria,
    porAmbiente: atual.porAmbiente.slice(0, 12),
    heatmap,
    // o radar e a barra lateral mostram os achados de pelo menos 7 dias, como antes: na segunda de manhã,
    // "Esta semana" não pode esconder o que abriu no fim de semana
    achados: store.findings(iso(Math.min(iniMs, agora.getTime() - 7 * 24 * H))),
    ruido,
    avisos,
    rollupCompleto: rollupDesde <= p.diaIni,
    retencaoDias: cfg.retencao.dias,
  };
}

export const PAGE_SIZES = [25, 50, 100] as const;

/** Uma página da lista de erros do período, por frequência ou por impacto. */
export function signaturePage(store: LogStore, periodoBruto: LogPeriod, filtroBruto: unknown, ordem: unknown, pagina: unknown, porPagina: unknown, agora = new Date()): SignaturePage {
  const p = resolvePeriod(cleanPeriod(periodoBruto), agora, store.rollupFrom());
  const filtro = cleanPanelFilter(filtroBruto);
  const f = sqlFilter(filtro, iso(localHourStart(p.diaIni)), p.atual);
  const tam = (PAGE_SIZES as readonly number[]).includes(Number(porPagina)) ? Number(porPagina) : 25;
  const total = store.rangeTotals(p.atual, f).assinaturas;
  const paginas = Math.max(1, Math.ceil(total / tam));
  const pag = Math.min(Math.max(1, Math.floor(Number(pagina) || 1)), paginas);
  const o = ordem === 'impacto' ? 'impacto' : 'frequencia';
  return {
    itens: store.rangeSignatures(p.atual, f, { ordem: o, limite: tam, offset: (pag - 1) * tam }),
    total,
    pagina: pag,
    porPagina: tam,
    ordem: o,
  };
}
