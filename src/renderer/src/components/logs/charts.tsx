import { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';

const fmtHora = (h: string) => {
  const d = new Date(`${h}:00:00Z`);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

export const fmtNum = (n: number) => n.toLocaleString('pt-BR');

/**
 * Erros por hora: uma série só (cor de destaque, sem legenda), barras finas com topo arredondado
 * presas na base, 2 px de vão entre elas e dica ao passar o mouse sobre a coluna inteira.
 */
export function HourlyBars({ serie, height = 120, className, marca, coletado }: {
  serie: { hora: string; n: number }[];
  height?: number;
  className?: string;
  /** Hora destacada (ex.: quando a versão entrou). */
  marca?: string;
  /** Trecho que a coleta cobre: hora vazia fora dele é "sem coleta", não "zero erros". */
  coletado?: { inicio: string; fim: string };
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = useMemo(() => Math.max(1, ...serie.map((s) => s.n)), [serie]);
  const total = useMemo(() => serie.reduce((s, x) => s + x.n, 0), [serie]);
  if (!serie.length) return <div className={cn('flex items-center justify-center text-xs text-text-dim', className)} style={{ height }}>Sem dados</div>;
  const w = 1000;
  const passo = w / serie.length;
  const gap = Math.min(2, passo * 0.25);
  const bar = Math.max(1, passo - gap);
  const raio = Math.min(4, bar / 2);
  const ticks = [0, Math.floor(serie.length / 2), serie.length - 1];
  const h = hover != null ? serie[hover] : undefined;
  const desde = coletado?.inicio.slice(0, 13);
  const ate = coletado?.fim.slice(0, 13);
  const semColeta = (s: { hora: string; n: number }) => !!coletado && s.n === 0 && (s.hora < desde! || s.hora > ate!);
  const temLacuna = serie.some(semColeta);
  return (
    <div className={cn('relative', className)} role="img" aria-label={`${fmtNum(total)} erros em ${serie.length} horas; pico de ${fmtNum(max)} numa hora`}>
      <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="barras-hora" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--accent-text)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--accent)' }} />
          </linearGradient>
          <pattern id="sem-coleta" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="transparent" />
            <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: 'var(--text-dim)' }} strokeWidth="1.5" opacity="0.45" />
          </pattern>
        </defs>
        <line x1={0} x2={w} y1={height - 0.5} y2={height - 0.5} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <line x1={0} x2={w} y1={0.5} y2={0.5} className="stroke-border" strokeDasharray="3 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {serie.map((s, i) => {
          const bh = s.n ? Math.max(2, (s.n / max) * (height - 6)) : 0;
          const x = i * passo + gap / 2;
          const y = height - bh;
          return (
            <g key={s.hora} onMouseEnter={() => setHover(i)}>
              <rect x={i * passo} y={0} width={passo} height={height} fill={semColeta(s) ? 'url(#sem-coleta)' : 'transparent'} />
              {s.hora === marca && <line x1={x + bar / 2} x2={x + bar / 2} y1={0} y2={height} className="stroke-warning" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />}
              {bh > 0 && (
                <path
                  d={`M${x},${height} V${y + raio} Q${x},${y} ${x + raio},${y} H${x + bar - raio} Q${x + bar},${y} ${x + bar},${y + raio} V${height} Z`}
                  fill="url(#barras-hora)"
                  className={cn('transition-opacity', hover == null || hover === i ? '' : 'opacity-40')}
                />
              )}
            </g>
          );
        })}
      </svg>
      <div className="pointer-events-none mt-1 flex justify-between text-[11px] tabular-nums text-text-dim">
        {ticks.map((t, i) => <span key={i}>{serie[t] ? fmtHora(serie[t]!.hora) : ''}</span>)}
      </div>
      <span className="pointer-events-none absolute right-0 top-0 -translate-y-full pb-0.5 text-[11px] tabular-nums text-text-dim">máx. {fmtNum(max)}/h</span>
      {temLacuna && (
        <span className="pointer-events-none absolute left-0 top-0 flex -translate-y-full items-center gap-1.5 pb-0.5 text-[11px] text-text-dim">
          <svg width="10" height="10" aria-hidden><rect width="10" height="10" rx="2" fill="url(#sem-coleta)" style={{ stroke: 'var(--border-strong)' }} /></svg>
          sem coleta (não é zero erros)
        </span>
      )}
      {h && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 -translate-y-[calc(100%+6px)] whitespace-nowrap rounded-md border border-border-strong bg-surface-raised px-2 py-1 text-xs shadow-lg"
          style={{ left: `${((hover! + 0.5) / serie.length) * 100}%` }}
        >
          <span className="text-text-muted">{fmtHora(h.hora)}</span>{' '}
          {semColeta(h) ? <span className="text-text-muted">sem coleta nessa hora</span> : <><strong className="tabular-nums text-text">{fmtNum(h.n)}</strong> <span className="text-text-muted">erros</span></>}
        </div>
      )}
    </div>
  );
}

/** Tendência curta (cartões e linhas de lista): só a forma, sem eixos. */
export function Sparkline({ valores, width = 96, height = 24, className }: { valores: number[]; width?: number; height?: number; className?: string }) {
  if (valores.length < 2) return null;
  const max = Math.max(1, ...valores);
  const pts = valores.map((v, i) => `${(i / (valores.length - 1)) * width},${height - 2 - (v / max) * (height - 4)}`);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn('shrink-0 overflow-visible', className)} aria-hidden>
      <polyline points={`0,${height} ${pts.join(' ')} ${width},${height}`} className="fill-accent/15 stroke-none" />
      <polyline points={pts.join(' ')} fill="none" className="stroke-accent" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Lista de distribuição (ambiente, versão, servidor): barra proporcional atrás do rótulo e o número à direita. */
export function DistributionList({ itens, total, onClick, vazio = 'Nada', max = 8 }: {
  /** `rotulo`: o que aparece no lugar da chave (ex.: nome do cliente de um tenant). */
  itens: { chave: string; rotulo?: string; n: number; sub?: string }[];
  total?: number;
  onClick?: (chave: string) => void;
  vazio?: string;
  max?: number;
}) {
  const [todos, setTodos] = useState(false);
  if (!itens.length) return <p className="px-1 text-sm text-text-muted">{vazio}</p>;
  const base = total ?? Math.max(...itens.map((i) => i.n));
  const lista = todos ? itens : itens.slice(0, max);
  return (
    <div className="flex flex-col gap-0.5">
      {lista.map((i) => {
        const Tag = onClick ? 'button' : 'div';
        return (
          <Tag key={i.chave} onClick={onClick ? () => onClick(i.chave) : undefined}
            className={cn('relative flex h-8 items-center gap-2 overflow-hidden rounded-md px-2.5 text-left text-sm', onClick && 'hover:bg-surface-hover')}>
            <span aria-hidden className="absolute inset-y-1 left-0 rounded-r-[4px] bg-accent/15" style={{ width: `${Math.max(2, (i.n / Math.max(1, base)) * 100)}%` }} />
            <span className="relative min-w-0 flex-1 truncate text-text" title={i.rotulo && i.sub ? `${i.rotulo} · ${i.sub}` : undefined}>{i.rotulo ?? i.chave}</span>
            {i.sub && <span className="relative shrink-0 truncate text-xs text-text-muted">{i.sub}</span>}
            <span className="relative shrink-0 tabular-nums text-text-secondary">{fmtNum(i.n)}</span>
          </Tag>
        );
      })}
      {itens.length > max && (
        <button onClick={() => setTodos((t) => !t)} className="self-start px-2.5 py-1 text-xs text-text-muted hover:text-text">
          {todos ? 'Mostrar menos' : `Mostrar todos (${itens.length})`}
        </button>
      )}
    </div>
  );
}
