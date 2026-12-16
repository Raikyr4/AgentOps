import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, Bot, GitCommitHorizontal, Loader2, Sparkles, Workflow as WorkflowIcon } from 'lucide-react';
import type { ConfigChanges, LoadResult, RepoStatus } from '../../../shared/api';
import { errMsg } from '@/lib/utils';
import { Dialog } from './ui/dialog';
import { Input } from './ui/input';
import { Group, Section } from './ui/settings';

/** O que o "Carregar" trouxe. */
export function LoadResultDialog({ result, onClose }: { result: LoadResult | null; onClose: () => void }) {
  const news = !!result && (result.commits.length > 0 || result.total > 0);
  const problems = !!result?.problemas?.length;
  return (
    <Dialog open={!!result} onOpenChange={(o) => !o && onClose()} title={news ? 'Atualizado' : 'Já estava em dia'}
      description={news ? 'O que chegou pelo git pull:' : problems ? 'Nada novo, mas a configuração tem problemas:' : 'Nada novo nesta pasta.'}>
      {result && (
        <div className="flex flex-col gap-5">
          {result.total > 0 && (
            <>
              <Changes titulo="Agentes" icon={<Bot />} g={result.changes.agents} />
              <Changes titulo="Skills" icon={<Sparkles />} g={result.changes.skills} />
              <Changes titulo="Workflows" icon={<WorkflowIcon />} g={result.changes.workflows} />
            </>
          )}
          {problems && (
            <Section title={`${result.problemas.length} problema(s) para corrigir antes de rodar`}>
              <Group className="max-h-56 overflow-y-auto">
                {result.problemas.map((p, i) => (
                  <div key={i} className="flex items-start gap-2 border-b border-border px-3 py-2 text-sm last:border-b-0">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                    <span className="selectable min-w-0">
                      <span className="font-mono text-xs text-text-muted">{p.arquivo}</span>
                      <span className="block break-words">{p.mensagem}</span>
                    </span>
                  </div>
                ))}
              </Group>
            </Section>
          )}
          {result.commits.length > 0 && (
            <Section title={`${result.commits.length} commit(s)`}>
              <Group className="max-h-48 overflow-y-auto">
                {result.commits.map((c) => {
                  const [hash, ...msg] = c.split(' ');
                  return (
                    <div key={c} className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm last:border-b-0">
                      <GitCommitHorizontal className="size-4 shrink-0 text-text-muted" />
                      <span className="font-mono text-xs text-accent-text">{hash}</span>
                      <span className="selectable truncate">{msg.join(' ')}</span>
                    </div>
                  );
                })}
              </Group>
            </Section>
          )}
          <div className="flex justify-end">
            <button onClick={onClose} className="h-8 rounded-full bg-light px-4 text-sm font-semibold text-light-fg hover:bg-white">Ok</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Changes({ titulo, icon, g }: { titulo: string; icon: ReactNode; g: ConfigChanges['agents'] }) {
  const items = [
    ...g.adicionados.map((n) => ({ n, label: 'novo', cls: 'text-success' })),
    ...g.alterados.map((n) => ({ n, label: 'alterado', cls: 'text-warning' })),
    ...g.removidos.map((n) => ({ n, label: 'removido', cls: 'text-danger-text' })),
  ];
  if (!items.length) return null;
  return (
    <Section title={titulo}>
      <Group>
        {items.map((x) => (
          <div key={x.label + x.n} className="flex h-10 items-center gap-2.5 border-b border-border px-3 text-sm last:border-b-0 [&>svg]:size-4 [&>svg]:text-text-muted">
            {icon}
            <span className="flex-1 font-medium">{x.n}</span>
            <span className={`text-xs font-medium ${x.cls}`}>{x.label}</span>
          </div>
        ))}
      </Group>
    </Section>
  );
}

/** Commit + push das edições de agentes, skills e workflows de uma pasta. */
export function PushDialog({ open, onOpenChange, pasta, nome, status, onDone }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Pasta enviada; `nome` é como ela aparece na lista. */
  pasta?: string;
  nome?: string;
  status: RepoStatus | null;
  onDone: () => void;
}) {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (open) {
      setError(undefined);
      setMsg('');
    }
  }, [open]);

  const push = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!pasta) throw new Error('Escolha a pasta.');
      await window.agentops.pushChanges(pasta, msg);
      onDone();
      onOpenChange(false);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const dirty = status?.dirty ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={nome ? `Enviar ${nome}` : 'Enviar para a equipe'}
      description="Faz commit só das mudanças em agentes, skills e workflows desta pasta e envia com git push. O resto do projeto não entra.">
      <div className="flex flex-col gap-3">
        {dirty.length > 0 && (
          <Group className="max-h-40 overflow-y-auto">
            {dirty.map((f) => <div key={f} className="selectable truncate border-b border-border px-3 py-1.5 font-mono text-xs text-text-secondary last:border-b-0">{f}</div>)}
          </Group>
        )}
        {!dirty.length && status?.ahead ? <p className="text-sm text-text-muted">{status.ahead} commit(s) locais ainda não enviados.</p> : null}
        {dirty.length > 0 && (
          <Input autoFocus value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Mensagem do commit (ex.: Ajusta o agente qa)"
            onKeyDown={(e) => e.key === 'Enter' && void push()} />
        )}
        {error && <p className="selectable whitespace-pre-wrap rounded-lg bg-danger/12 px-3 py-2 text-xs text-danger-text">{error}</p>}
        <div className="flex justify-end gap-1.5">
          <button onClick={() => onOpenChange(false)} className="h-8 rounded-full px-4 text-sm text-text-muted hover:bg-surface-hover hover:text-text">Cancelar</button>
          <button onClick={push} disabled={busy} className="flex h-8 items-center gap-1.5 rounded-full bg-light px-4 text-sm font-semibold text-light-fg hover:bg-white disabled:opacity-40">
            {busy && <Loader2 className="size-4 animate-spin" />} Enviar
          </button>
        </div>
      </div>
    </Dialog>
  );
}
