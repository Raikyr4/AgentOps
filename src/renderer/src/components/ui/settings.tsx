import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Seção com título pequeno e um grupo de linhas (estilo painel de ajustes). */
export function Section({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-2', className)}>
      {(title || action) && (
        <div className="flex items-center justify-between px-1">
          {title && <h3 className="text-xs font-medium text-text-muted">{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Group({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('overflow-hidden rounded-md border border-border bg-surface', className)}>{children}</div>;
}

/** Linha de um grupo: ícone, rótulo, valor à direita e, se clicável, uma seta. */
export function Row({ icon, label, sub, value, onClick, children, className, chevron }: {
  icon?: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  onClick?: () => void;
  children?: ReactNode;
  className?: string;
  chevron?: boolean;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={onClick}
      className={cn(
        'flex min-h-10 w-full items-center gap-2.5 border-b border-border px-3 py-1.5 text-left last:border-b-0 [&>svg]:size-4',
        onClick && 'transition-colors hover:bg-surface-hover',
        className,
      )}
    >
      {icon && <span className="flex size-4 shrink-0 items-center justify-center text-text-muted [&_svg]:size-4">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-text">{label}</span>
        {sub && <span className="block truncate text-xs text-text-muted">{sub}</span>}
      </span>
      {value !== undefined && <span className="flex min-w-0 shrink items-center gap-1.5 truncate text-sm text-text-muted">{value}</span>}
      {children}
      {(chevron ?? !!onClick) && <ChevronRight className="shrink-0 text-text-dim" />}
    </Tag>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={cn('relative h-[22px] w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-surface-hover border border-border-strong')}
    >
      <span className={cn('absolute top-1/2 size-[18px] -translate-y-1/2 rounded-full bg-white shadow transition-[left]', checked ? 'left-[16px]' : 'left-[2px]')} />
    </button>
  );
}
