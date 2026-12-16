import type { ReactNode } from 'react';
import { ViewHeader } from './ViewHeader';

export function EmptyState({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <ViewHeader>{null}</ViewHeader>
      <div className="flex flex-1 items-center justify-center p-8 pb-24">
        <div className="fade-up flex max-w-sm flex-col items-center text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-[18px] bg-surface text-text-muted [&_svg]:size-6">{icon}</div>
          <h2 className="text-xl font-semibold">{title}</h2>
          {text && <p className="selectable mt-1.5 text-sm text-text-muted [overflow-wrap:anywhere]">{text}</p>}
          {children && <div className="mt-6 flex gap-2">{children}</div>}
        </div>
      </div>
    </div>
  );
}

/** Botão principal das telas vazias: pílula clara, como o "+" da barra lateral. */
export function PillButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex h-9 items-center gap-1.5 rounded-full bg-light px-4 text-sm font-semibold text-light-fg hover:bg-white [&_svg]:size-4">
      {children}
    </button>
  );
}
