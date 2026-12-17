import { Bird, GitCompareArrows, Network, Sparkle, TrendingUp, Undo2 } from 'lucide-react';
import type { DetectorId, FindingStatus, Frame } from '../../../../shared/api';
import { DETECTOR_HINT, DETECTOR_LABEL } from '../../../../shared/logs';
import { cn } from '@/lib/utils';

const ICONE: Record<DetectorId, typeof Sparkle> = {
  nova: Sparkle,
  regressao: Undo2,
  pico: TrendingUp,
  espalhamento: Network,
  canario: Bird,
  divergencia: GitCompareArrows,
};

/** Gravidade do detector: cor de estado sempre junto do ícone e do nome, nunca sozinha. */
const TOM: Record<DetectorId, string> = {
  regressao: 'bg-danger/12 text-danger-text',
  canario: 'bg-danger/12 text-danger-text',
  nova: 'bg-warning/12 text-warning',
  espalhamento: 'bg-warning/12 text-warning',
  pico: 'bg-accent/12 text-accent-text',
  divergencia: 'bg-accent/12 text-accent-text',
};

export function DetectorBadge({ detector, compact }: { detector: DetectorId; compact?: boolean }) {
  const Icon = ICONE[detector];
  return (
    <span title={DETECTOR_HINT[detector]} className={cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium', TOM[detector])}>
      <Icon className="size-3" />
      {!compact && DETECTOR_LABEL[detector]}
    </span>
  );
}

export function DetectorIcon({ detector, className }: { detector: DetectorId; className?: string }) {
  const Icon = ICONE[detector];
  return <Icon className={className} />;
}

export const DETECTOR_AVATAR: Record<DetectorId, string> = {
  regressao: 'bg-danger/15 text-danger-text',
  canario: 'bg-danger/15 text-danger-text',
  nova: 'bg-warning/15 text-warning',
  espalhamento: 'bg-warning/15 text-warning',
  pico: 'bg-accent/15 text-accent-text',
  divergencia: 'bg-accent/15 text-accent-text',
};

export const STATUS_TOM: Record<FindingStatus, string> = {
  novo: 'text-warning',
  visto: 'text-text-muted',
  triado: 'text-accent-text',
  corrigido: 'text-success',
  ignorado: 'text-text-dim',
};

/** "NullReferenceException" (sem namespace) e o método mais próximo do erro. */
export function shortType(tipo: string): string {
  return tipo.split('.').pop() ?? tipo;
}

export function whereLabel(frames: Frame[], mensagem: string): string {
  const f = frames[0];
  if (f) return f.metodo.split('.').slice(-2).join('.');
  return mensagem.slice(0, 90);
}

/** Hora UTC "AAAA-MM-DDTHH" (ou ISO) em texto relativo curto. */
export function ago(h?: string): string {
  if (!h) return '';
  const t = Date.parse(h.length === 13 ? `${h}:00:00Z` : h);
  if (!Number.isFinite(t)) return '';
  const min = Math.round((Date.now() - t) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const horas = Math.round(min / 60);
  if (horas < 48) return `${horas} h`;
  return `${Math.round(horas / 24)} d`;
}

export const JANELAS: { horas: number; rotulo: string }[] = [
  { horas: 24, rotulo: '24 h' },
  { horas: 24 * 7, rotulo: '7 dias' },
  { horas: 24 * 30, rotulo: '30 dias' },
];

export function WindowPicker({ horas, onChange }: { horas: number; onChange: (h: number) => void }) {
  return (
    <div className="no-drag flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-border-strong bg-surface p-0.5">
      {JANELAS.map((j) => (
        <button key={j.horas} onClick={() => onChange(j.horas)} aria-pressed={horas === j.horas}
          className={cn('h-full whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium transition-colors', horas === j.horas ? 'bg-light text-light-fg' : 'text-text-secondary hover:bg-surface-hover hover:text-text')}>
          {j.rotulo}
        </button>
      ))}
    </div>
  );
}
