import { useEffect, type ReactNode } from 'react';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { HeaderTab, ViewHeader } from './ViewHeader';

/** Moldura das telas de edição (agente, workflow): cabeçalho com salvar e uma coluna de ajustes. */
export function FormShell({ icon, title, sub, extra, error, children, dirty, saving, saved, canSave, onSave, wide }: {
  icon?: ReactNode;
  title: string;
  sub?: string;
  extra?: ReactNode;
  error?: string;
  children: ReactNode;
  dirty: boolean;
  saving: boolean;
  saved: boolean;
  canSave: boolean;
  onSave: () => void;
  /** Coluna mais larga (editor de workflow). */
  wide?: boolean;
}) {
  const ok = dirty && canSave && !saving;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (ok) onSave();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [ok, onSave]);

  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        <HeaderTab icon={icon} title={title} sub={sub} />
        {dirty && !saving && <span className="ml-1 size-1.5 shrink-0 rounded-full bg-warning" title="Alterações não salvas" />}
        <div className="ml-auto flex items-center gap-1.5">
          {extra}
          <button
            onClick={onSave}
            disabled={!ok}
            title="Salvar (Ctrl+S)"
            className="flex h-7 items-center gap-1.5 rounded-full bg-light px-3 text-xs font-semibold text-light-fg transition-opacity hover:bg-white disabled:opacity-35"
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : saved ? <Check className="size-3.5" /> : null}
            {saved ? 'Salvo' : 'Salvar'}
          </button>
        </div>
      </ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`mx-auto flex ${wide ? 'max-w-[760px]' : 'max-w-[560px]'} flex-col gap-6 px-6 pb-16 pt-4`}>
          {error && (
            <div className="flex items-start gap-2 rounded-lg bg-danger/12 px-3 py-2 text-sm text-danger-text">
              <AlertCircle className="mt-px size-4 shrink-0" />
              <span className="selectable">{error}</span>
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
