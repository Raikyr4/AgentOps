import type { ReactNode } from 'react';
import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Dialog({ open, onOpenChange, title, description, children, className, trigger }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  trigger?: ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <D.Content
          onOpenAutoFocus={trigger ? undefined : (e) => e.preventDefault()}
          // Campo com data-local-escape (ex.: renomear) usa o Esc para cancelar a si mesmo, sem fechar a janela.
          onEscapeKeyDown={(e) => { if ((e.target as Element | null)?.closest?.('[data-local-escape]')) e.preventDefault(); }}
          className={cn('pop fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-80px)] w-[min(520px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border-strong bg-canvas shadow-2xl shadow-black/60 outline-none', className)}
        >
          <div className="flex items-start gap-4 px-5 pb-3 pt-5">
            <div className="min-w-0 flex-1">
              <D.Title className="text-lg font-semibold">{title}</D.Title>
              {description
                ? <D.Description className="mt-1 text-sm text-text-muted">{description}</D.Description>
                : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close aria-label="Fechar" className="-mr-1 -mt-1 flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text"><X className="size-4" /></D.Close>
          </div>
          <div className="min-h-0 overflow-y-auto px-5 pb-5">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
