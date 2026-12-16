import type { ReactNode } from 'react';
import { DropdownMenu as M } from 'radix-ui';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export const MenuRoot = M.Root;
export const MenuTrigger = M.Trigger;

export function MenuContent({ children, align = 'start', className, side, onCloseAutoFocus }: {
  children: ReactNode; align?: 'start' | 'end' | 'center'; className?: string; side?: 'top' | 'bottom';
  /** Ao fechar, o foco volta para o botão do menu; preventDefault deixa o foco onde a ação o pôs (ex.: campo de renomear). */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        side={side}
        onCloseAutoFocus={onCloseAutoFocus}
        sideOffset={6}
        collisionPadding={8}
        className={cn('pop z-50 max-h-[min(460px,var(--radix-dropdown-menu-content-available-height))] min-w-[200px] overflow-y-auto rounded-card border border-border-strong bg-surface-raised p-1.5 shadow-2xl shadow-black/50 outline-none', className)}
      >
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function MenuItem({ children, icon, onSelect, checked, hint, danger, large, keepOpen }: {
  children: ReactNode; icon?: ReactNode; onSelect: () => void; checked?: boolean; hint?: ReactNode; danger?: boolean; large?: boolean;
  /** Não fecha o menu ao escolher (listas de várias escolhas). */
  keepOpen?: boolean;
}) {
  return (
    <M.Item
      onSelect={(e) => { if (keepOpen) e.preventDefault(); onSelect(); }}
      className={cn(
        'flex cursor-pointer items-center rounded-[10px] px-2 outline-none data-[highlighted]:bg-surface-hover',
        large ? 'h-9 gap-2.5 text-sm' : 'h-8 gap-2 text-sm [&_svg]:size-4',
        danger ? 'text-danger-text' : 'text-text',
      )}
    >
      {icon && <span className={cn('flex shrink-0 items-center justify-center text-text-muted', large ? 'size-6' : 'size-5')}>{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-xs text-text-muted">{hint}</span>}
      {checked && <Check className="size-4 shrink-0 text-text" />}
    </M.Item>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <M.Label className="px-2 pb-1 pt-2 text-xs font-medium text-text-muted">{children}</M.Label>;
}

export function MenuSeparator() {
  return <M.Separator className="mx-1 my-1.5 h-px bg-border-strong" />;
}
