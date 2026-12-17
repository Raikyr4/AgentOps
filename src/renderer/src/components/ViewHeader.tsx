import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { NavButtons } from '@/lib/nav';

/**
 * Faixa de 38 px no topo do conteúdo, fora do cartão: serve de barra de título (arrastar) e de
 * cabeçalho da tela. Começa com voltar, avançar e recarregar; a aba da tela (TabShape) encosta no cartão logo abaixo.
 */
export function ViewHeader({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <header className={cn('drag flex h-[var(--titlebar)] shrink-0 items-center gap-1 pl-1.5 pr-[calc(var(--titlebar-controls)+8px)] pt-0.5', className)}>
      <NavButtons className="mr-1" />
      {children}
    </header>
  );
}

/** Formato de aba de navegador: mesma cor do cartão, cantos de cima arredondados, sem borda embaixo. */
export function TabShape({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('relative mt-1 flex h-8 min-w-0 shrink items-start self-end rounded-t-md border border-b-0 border-border bg-canvas', className)}>
      {children}
    </div>
  );
}

/** Aba do cabeçalho: ícone, nome e um rótulo apagado. */
export function HeaderTab({ icon, title, sub, trailing, className }: { icon?: ReactNode; title: string; sub?: string; trailing?: ReactNode; className?: string }) {
  return (
    <TabShape className={className}>
      <span className="flex h-7 min-w-0 items-center gap-1.5 pl-1.5 pr-2 text-xs leading-[18px]">
        {icon}
        <span className="truncate text-text">{title}</span>
        {sub && <span className="truncate text-text-muted">· {sub}</span>}
        {trailing}
      </span>
    </TabShape>
  );
}
