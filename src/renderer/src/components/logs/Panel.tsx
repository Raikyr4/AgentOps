import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Minus } from 'lucide-react';
import type { LogsPanel } from '../../../../shared/api';
import { localOfUtcHour, periodDays, periodRangeLabel, PRESET_LABEL, shiftPeriod, shortDay, type LogPeriod, type PeriodPreset } from '../../../../shared/period';
import { SEVERIDADES, SEVERITY_LABEL, type Severity } from '../../../../shared/severity';
import { cn } from '@/lib/utils';
import { MenuContent, MenuRoot, MenuTrigger } from '../ui/menu';
import { fmtNum } from './charts';

// Peças do painel de logs: seletor de período, KPIs com variação, série empilhada por severidade,
// mapa de calor (dia da semana x hora) e barras de distribuição. Clicar filtra a lista.

/** Cor de cada severidade (tokens do tema). */
export const SEVERITY_COLOR: Record<Severity, string> = {
  critica: 'var(--danger)',
  alta: 'var(--warning)',
  media: 'var(--accent)',
  baixa: 'var(--text-dim)',
};
const DE_CIMA = [...SEVERIDADES].reverse() as Severity[];
const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const ORDEM_SEMANA = [1, 2, 3, 4, 5, 6, 0];

export function SeverityDot({ severidade, className }: { severidade?: Severity; className?: string }) {
  if (!severidade) return null;
  return <span title={`Severidade ${SEVERITY_LABEL[severidade].toLowerCase()}`} className={cn('inline-block size-2 shrink-0 rounded-full', className)} style={{ background: SEVERITY_COLOR[severidade] }} />;
}

// ---------- período ----------

const PRESETS: PeriodPreset[] = ['hoje', 'semana', '7d', '30d', 'mes'];

/**
 * Atalhos (hoje, semana, 7 dias, 30 dias, mês), setas para o período anterior e o seguinte e as datas
 * exatas, que abrem o intervalo personalizado. Fica numa faixa fixa no topo do painel.
 */
export function PeriodPicker({ periodo, onChange, maxDias, dias }: {
  periodo: LogPeriod;
  onChange: (p: LogPeriod) => void;
  maxDias: number;
  /** Dias do período em uso: o intervalo abre com eles preenchidos. */
  dias?: [string, string];
}) {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const minimo = new Date(Date.parse(`${hoje}T12:00:00Z`) - (maxDias - 1) * 86400e3).toISOString().slice(0, 10);
  const [de, setDe] = useState(periodo.tipo === 'intervalo' ? periodo.de : hoje);
  const [ate, setAte] = useState(periodo.tipo === 'intervalo' ? periodo.ate : hoje);
  const [aberto, setAberto] = useState(false);
  const valido = !!de && !!ate && de <= ate && ate <= hoje;
  const anterior = shiftPeriod(periodo, -1);
  const seguinte = shiftPeriod(periodo, 1);
  const podeAnterior = !!anterior && periodDays(anterior)[1] >= minimo;
  const seta = 'flex h-full w-9 items-center justify-center text-text-secondary transition-colors hover:bg-surface-hover hover:text-text disabled:pointer-events-none disabled:opacity-30';
  return (
    <div className="no-drag flex flex-wrap items-center gap-2">
      <div className="flex h-9 items-center gap-0.5 rounded-lg border border-border-strong bg-surface p-[3px]" role="group" aria-label="Período">
        {PRESETS.map((p) => (
          <button key={p} onClick={() => onChange({ tipo: p })} aria-pressed={periodo.tipo === p}
            className={cn('h-full rounded-md px-3 text-[13px] font-medium transition-colors',
              periodo.tipo === p ? 'bg-light text-light-fg shadow-sm' : 'text-text-secondary hover:bg-surface-hover hover:text-text')}>
            {PRESET_LABEL[p]}
          </button>
        ))}
      </div>
      <div className="flex h-9 items-center overflow-hidden rounded-lg border border-border-strong bg-surface">
        <button className={seta} disabled={!podeAnterior} onClick={() => anterior && onChange(anterior)}
          title={anterior ? `Período anterior: ${periodRangeLabel(anterior)}` : undefined} aria-label="Período anterior">
          <ChevronLeft className="size-4" />
        </button>
        <MenuRoot open={aberto} onOpenChange={(o) => { if (o && dias) { setDe(dias[0] < minimo ? minimo : dias[0]); setAte(dias[1]); } setAberto(o); }}>
          <MenuTrigger asChild>
            <button title="Escolher as datas" aria-pressed={periodo.tipo === 'intervalo'}
              className={cn('flex h-full items-center gap-2 border-x border-border-strong px-3 text-[13px] font-medium tabular-nums text-text transition-colors hover:bg-surface-hover',
                periodo.tipo === 'intervalo' && 'bg-surface-hover')}>
              <CalendarDays className="size-4 text-text-secondary" />
              {periodRangeLabel(periodo)}
              <ChevronDown className="size-3.5 text-text-muted" />
            </button>
          </MenuTrigger>
          <MenuContent align="start" className="w-[280px] p-3">
            <div className="flex flex-col gap-2" onKeyDown={(e) => e.stopPropagation()}>
              <p className="text-xs text-text-muted">Dias inteiros no horário de Brasília. Os dados ficam {maxDias} dias.</p>
              <label className="flex items-center justify-between gap-2 text-xs text-text-secondary">De
                <input type="date" value={de} min={minimo} max={hoje} onChange={(e) => setDe(e.target.value)}
                  className="h-8 rounded-md border border-border-strong bg-black/10 px-2 text-sm text-text [color-scheme:dark]" />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-text-secondary">Até
                <input type="date" value={ate} min={minimo} max={hoje} onChange={(e) => setAte(e.target.value)}
                  className="h-8 rounded-md border border-border-strong bg-black/10 px-2 text-sm text-text [color-scheme:dark]" />
              </label>
              {!valido && <p className="text-xs text-warning">A data inicial precisa ser antes da final, e a final não pode passar de hoje.</p>}
              <button disabled={!valido} onClick={() => { onChange({ tipo: 'intervalo', de, ate }); setAberto(false); }}
                className="mt-1 h-8 rounded-full bg-light text-xs font-semibold text-light-fg hover:bg-white disabled:opacity-35">Aplicar</button>
            </div>
          </MenuContent>
        </MenuRoot>
        <button className={seta} disabled={!seguinte} onClick={() => seguinte && onChange(seguinte)}
          title={seguinte ? `Período seguinte: ${periodRangeLabel(seguinte)}` : 'Já está em hoje'} aria-label="Período seguinte">
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  );
}

// ---------- KPIs ----------

/** Variação contra o período anterior; `bomQuandoCai` pinta queda de verde (erros) ou de vermelho. */
function Delta({ atual, anterior }: { atual: number; anterior: number }) {
  if (!anterior && !atual) return <span className="text-xs text-text-dim">zero aqui e no período anterior</span>;
  if (!anterior) return <span className="flex items-center gap-0.5 text-xs text-danger-text"><ArrowUpRight className="size-3" />novo no período</span>;
  const pct = Math.round(((atual - anterior) / anterior) * 100);
  const Icone = pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : Minus;
  return (
    <span className={cn('flex items-center gap-0.5 text-xs tabular-nums', pct > 5 ? 'text-danger-text' : pct < -5 ? 'text-success' : 'text-text-muted')}
      title={`Período anterior: ${fmtNum(anterior)}`}>
      <Icone className="size-3" />{pct > 0 ? '+' : ''}{pct}% <span className="text-text-dim">vs. anterior</span>
    </span>
  );
}

export function Kpi({ icon, tom, rotulo, valor, atual, anterior, sub, onClick, title }: {
  icon: ReactNode; tom: string; rotulo: string; valor: string; atual?: number; anterior?: number; sub?: ReactNode; onClick?: () => void; title?: string;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag onClick={onClick} title={title} className={cn('flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-3 text-left', onClick && 'hover:bg-surface-hover')}>
      <span className="flex items-center gap-2 text-xs text-text-muted">
        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md [&_svg]:size-3.5', tom)}>{icon}</span>
        <span className="truncate">{rotulo}</span>
      </span>
      <span className="text-2xl font-semibold tabular-nums">{valor}</span>
      {atual !== undefined && anterior !== undefined ? <Delta atual={atual} anterior={anterior} /> : sub ? <span className="truncate text-xs text-text-muted">{sub}</span> : null}
    </Tag>
  );
}

// ---------- série por severidade ----------

const rotuloPonto = (t: string, granularidade: 'hora' | 'dia') => {
  if (granularidade === 'dia') return shortDay(t);
  const l = localOfUtcHour(t);
  return `${shortDay(l.dia)} ${String(l.hora).padStart(2, '0')}h`;
};

/**
 * Volume por severidade, barras empilhadas (crítica em cima). Clicar numa barra mostra aquele dia;
 * clicar na legenda filtra a severidade.
 */
export function SeverityBars({ data, height = 140, severidade, onDia, onSeveridade }: {
  data: Pick<LogsPanel, 'serie' | 'granularidade'>;
  height?: number;
  severidade?: Severity;
  onDia: (dia: string) => void;
  onSeveridade: (s: Severity | undefined) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const { serie, granularidade } = data;
  const totais = useMemo(() => serie.map((p) => p.critica + p.alta + p.media + p.baixa), [serie]);
  const max = Math.max(1, ...totais);
  if (!serie.length) return <div className="flex items-center justify-center text-xs text-text-dim" style={{ height }}>Sem dados no período</div>;
  const w = 1000;
  const passo = w / serie.length;
  const gap = Math.min(3, passo * 0.25);
  const bar = Math.max(1, passo - gap);
  const ticks = [...new Set([0, Math.floor(serie.length / 2), serie.length - 1])];
  const h = hover != null ? serie[hover] : undefined;
  const diaDe = (t: string) => (granularidade === 'dia' ? t : localOfUtcHour(t).dia);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {DE_CIMA.map((s) => (
          <button key={s} onClick={() => onSeveridade(severidade === s ? undefined : s)} aria-pressed={severidade === s}
            className={cn('flex items-center gap-1.5 rounded-full px-1.5 py-0.5 transition-colors hover:bg-surface-hover',
              severidade && severidade !== s ? 'text-text-dim' : 'text-text-secondary', severidade === s && 'bg-surface-hover text-text')}>
            <span className="size-2.5 rounded-[3px]" style={{ background: SEVERITY_COLOR[s] }} />{SEVERITY_LABEL[s]}
          </button>
        ))}
        <span className="ml-auto text-text-dim">máx. {fmtNum(max)} {granularidade === 'hora' ? 'por hora' : 'por dia'} · clique numa barra para ver o dia</span>
      </div>
      <div className="relative" role="img" aria-label={`Volume por severidade, ${serie.length} ${granularidade === 'hora' ? 'horas' : 'dias'}; pico de ${fmtNum(max)}`}>
        <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} onMouseLeave={() => setHover(null)}>
          <line x1={0} x2={w} y1={height - 0.5} y2={height - 0.5} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={w} y1={0.5} y2={0.5} className="stroke-border" strokeDasharray="3 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {serie.map((p, i) => {
            let y = height;
            const x = i * passo + gap / 2;
            return (
              <g key={p.t} onMouseEnter={() => setHover(i)} onClick={() => onDia(diaDe(p.t))} className="cursor-pointer">
                <rect x={i * passo} y={0} width={passo} height={height} fill="transparent" />
                {SEVERIDADES.map((s) => {
                  const v = p[s];
                  if (!v) return null;
                  const bh = Math.max(1, (v / max) * (height - 6));
                  y -= bh;
                  return <rect key={s} x={x} y={y} width={bar} height={bh} rx={Math.min(2, bar / 3)} style={{ fill: SEVERITY_COLOR[s] }}
                    className={cn('transition-opacity', (hover != null && hover !== i) || (severidade && severidade !== s) ? 'opacity-35' : '')} />;
                })}
              </g>
            );
          })}
        </svg>
        <div className="pointer-events-none mt-1 flex justify-between text-[11px] tabular-nums text-text-dim">
          {ticks.map((t) => <span key={t}>{rotuloPonto(serie[t]!.t, granularidade)}</span>)}
        </div>
        {h && (
          <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 -translate-y-[calc(100%+6px)] whitespace-nowrap rounded-md border border-border-strong bg-surface-raised px-2 py-1.5 text-xs shadow-lg"
            style={{ left: `${Math.min(92, Math.max(8, ((hover! + 0.5) / serie.length) * 100))}%` }}>
            <p className="mb-1 text-text-muted">{rotuloPonto(h.t, granularidade)} · <strong className="tabular-nums text-text">{fmtNum(totais[hover!]!)}</strong></p>
            {DE_CIMA.filter((s) => h[s]).map((s) => (
              <p key={s} className="flex items-center gap-1.5 tabular-nums"><span className="size-2 rounded-[2px]" style={{ background: SEVERITY_COLOR[s] }} />{SEVERITY_LABEL[s]} {fmtNum(h[s])}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- mapa de calor ----------

/** Dia da semana x hora local. Clicar numa célula filtra os erros daquela hora (em todos os dias do período com esse dia da semana). */
export function Heatmap({ grade, celula, onCelula }: { grade: number[][]; celula?: { semana: number; hora: number }; onCelula: (c: { semana: number; hora: number } | undefined) => void }) {
  const max = Math.max(1, ...grade.flat());
  const total = grade.flat().reduce((s, x) => s + x, 0);
  if (!total) return <p className="px-1 py-6 text-center text-sm text-text-muted">Sem erros no período.</p>;
  return (
    <div className="flex flex-col gap-1" role="grid" aria-label="Erros por dia da semana e hora">
      {ORDEM_SEMANA.map((d) => (
        <div key={d} className="flex items-center gap-1" role="row">
          <span className="w-8 shrink-0 text-[11px] text-text-dim">{DIAS_SEMANA[d]}</span>
          <div className="grid flex-1 grid-cols-24 gap-[3px]" style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }}>
            {grade[d]!.map((n, hr) => {
              const ativo = celula?.semana === d && celula.hora === hr;
              return (
                <button key={hr} role="gridcell" onClick={() => onCelula(ativo ? undefined : { semana: d, hora: hr })}
                  title={`${DIAS_SEMANA[d]} ${String(hr).padStart(2, '0')}h: ${fmtNum(n)} erros`} aria-pressed={ativo}
                  className={cn('h-4 rounded-[3px] outline-offset-1 transition-[outline]', ativo ? 'outline outline-2 outline-text' : 'hover:outline hover:outline-1 hover:outline-text-muted')}
                  style={{ background: n ? `color-mix(in srgb, var(--danger) ${Math.round(12 + (n / max) * 78)}%, transparent)` : 'rgb(255 255 255 / 0.04)' }} />
              );
            })}
          </div>
        </div>
      ))}
      {/* Mesma grade das células: cada rótulo fica sobre a coluna da sua hora. */}
      <div className="flex items-center gap-1">
        <span className="w-8 shrink-0" />
        <div className="grid flex-1 gap-[3px] text-[10px] tabular-nums text-text-dim" style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }}>
          {[0, 6, 12, 18, 23].map((hr) => <span key={hr} className="whitespace-nowrap" style={{ gridColumnStart: hr + 1 }}>{String(hr).padStart(2, '0')}h</span>)}
        </div>
      </div>
    </div>
  );
}

// ---------- barras ----------

/** Barras horizontais clicáveis (severidade, ambiente). `ativo` marca o item filtrado. */
export function BarList({ itens, ativo, onClick, vazio = 'Nada no período', cor }: {
  itens: { chave: string; rotulo: string; n: number; sub?: string; icone?: ReactNode; titulo?: string }[];
  ativo?: string;
  onClick: (chave: string) => void;
  vazio?: string;
  cor?: (chave: string) => string;
}) {
  if (!itens.length || !itens.some((i) => i.n)) return <p className="px-1 py-4 text-center text-sm text-text-muted">{vazio}</p>;
  const max = Math.max(1, ...itens.map((i) => i.n));
  return (
    <div className="flex flex-col gap-0.5">
      {itens.map((i) => (
        <button key={i.chave} onClick={() => onClick(i.chave)} aria-pressed={ativo === i.chave} title={i.titulo}
          className={cn('relative flex h-8 items-center gap-2 overflow-hidden rounded-md px-2.5 text-left text-sm hover:bg-surface-hover', ativo === i.chave && 'bg-surface-hover ring-1 ring-border-strong')}>
          <span aria-hidden className="absolute inset-y-1 left-0 rounded-r-[4px] opacity-25" style={{ width: `${Math.max(2, (i.n / max) * 100)}%`, background: cor?.(i.chave) ?? 'var(--accent)' }} />
          {i.icone && <span className="relative flex shrink-0">{i.icone}</span>}
          <span className="relative min-w-0 flex-1 truncate text-text">{i.rotulo}</span>
          {i.sub && <span className="relative shrink-0 truncate text-xs text-text-muted">{i.sub}</span>}
          <span className="relative shrink-0 tabular-nums text-text-secondary">{fmtNum(i.n)}</span>
        </button>
      ))}
    </div>
  );
}

// ---------- paginação ----------

export function Pager({ pagina, porPagina, total, onPagina, onPorPagina }: { pagina: number; porPagina: number; total: number; onPagina: (p: number) => void; onPorPagina: (n: number) => void }) {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const de = total ? (pagina - 1) * porPagina + 1 : 0;
  const ate = Math.min(total, pagina * porPagina);
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-text-muted">
      <span className="tabular-nums">{fmtNum(de)}-{fmtNum(ate)} de {fmtNum(total)}</span>
      <select value={porPagina} onChange={(e) => onPorPagina(Number(e.target.value))} aria-label="Itens por página"
        className="h-7 rounded-md border border-border-strong bg-transparent px-1.5 text-xs text-text [color-scheme:dark]">
        {[25, 50, 100].map((n) => <option key={n} value={n}>{n} por página</option>)}
      </select>
      <div className="ml-auto flex items-center gap-1">
        <button disabled={pagina <= 1} onClick={() => onPagina(pagina - 1)} aria-label="Página anterior" className="flex size-7 items-center justify-center rounded-md hover:bg-surface-hover hover:text-text disabled:opacity-30"><ChevronLeft className="size-4" /></button>
        <span className="tabular-nums">{pagina} / {paginas}</span>
        <button disabled={pagina >= paginas} onClick={() => onPagina(pagina + 1)} aria-label="Próxima página" className="flex size-7 items-center justify-center rounded-md hover:bg-surface-hover hover:text-text disabled:opacity-30"><ChevronRight className="size-4" /></button>
      </div>
    </div>
  );
}
