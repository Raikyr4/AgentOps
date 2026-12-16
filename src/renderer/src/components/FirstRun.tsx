import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, Copy, Loader2, RefreshCw } from 'lucide-react';
import type { EngineName } from '../../../shared/api';
import { cn } from '@/lib/utils';
import { Dialog } from './ui/dialog';
import { Group } from './ui/settings';
import { EngineIcon, ENGINE_LABEL } from './EngineDot';

export const FIRST_RUN_KEY = 'agentops.primeiroUso';

const INSTALL: Record<EngineName, string> = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  codex: 'npm install -g @openai/codex',
};

interface EngineCheck {
  instalado: boolean;
  versao?: string;
  logado?: boolean;
  detalhe?: string;
}

/** Primeiro uso: confere se `claude` e `codex` estão instalados e logados antes de começar. */
export function FirstRun({ open, onOpenChange, onAccounts }: { open: boolean; onOpenChange: (o: boolean) => void; onAccounts: () => void }) {
  const [checks, setChecks] = useState<Partial<Record<EngineName, EngineCheck>>>({});
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    setBusy(true);
    try {
      const [versions, accounts] = await Promise.all([window.agentops.cliVersions(), window.agentops.accounts()]);
      const out: Partial<Record<EngineName, EngineCheck>> = {};
      await Promise.all((['claude', 'codex'] as EngineName[]).map(async (m) => {
        const v = versions[m];
        if (!v.instalado) { out[m] = { instalado: false }; return; }
        const conta = accounts.find((a) => a.motor === m && a.padrao);
        const st = conta ? await window.agentops.accountStatus(m, conta.nome).catch(() => undefined) : undefined;
        out[m] = { instalado: true, versao: v.versao, logado: st?.loggedIn, detalhe: st?.email ?? st?.detail };
      }));
      setChecks(out);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { if (open) void check(); }, [open, check]);

  const done = () => {
    localStorage.setItem(FIRST_RUN_KEY, '1');
    onOpenChange(false);
  };
  const algumPronto = Object.values(checks).some((c) => c?.instalado && c.logado);

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(o) : done())} title="Bem-vindo ao AgentOps"
      description="Os agentes rodam pelos CLIs oficiais, com as suas contas. Basta um dos dois pronto para começar.">
      <div className="flex flex-col gap-4">
        <Group>
          {(['claude', 'codex'] as EngineName[]).map((m) => {
            const c = checks[m];
            const ok = !!c?.instalado && !!c.logado;
            return (
              <div key={m} className="flex items-start gap-3 border-b border-border px-3 py-3 last:border-b-0">
                <EngineIcon motor={m} className="mt-0.5 size-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {ENGINE_LABEL[m]}
                    {c?.versao && <span className="text-xs font-normal text-text-muted">{c.versao}</span>}
                  </div>
                  {!c ? <p className="text-xs text-text-muted">Verificando…</p>
                    : !c.instalado ? (
                      <div className="mt-1 text-xs text-text-muted">
                        Não instalado. No terminal:
                        <CopyLine text={INSTALL[m]} />
                      </div>
                    ) : c.logado ? <p className="truncate text-xs text-text-muted">Logado{c.detalhe ? ` · ${c.detalhe}` : ''}</p>
                    : <p className="text-xs text-text-muted">Instalado, mas sem login. Entre pela tela de Contas.</p>}
                </div>
                <span className={cn('mt-0.5 flex shrink-0 items-center gap-1 text-xs font-medium', ok ? 'text-success' : 'text-warning')}>
                  {!c ? <Loader2 className="size-4 animate-spin text-text-muted" /> : ok ? <><CheckCircle2 className="size-4" /> Pronto</> : <><CircleAlert className="size-4" /> Falta</>}
                </span>
              </div>
            );
          })}
        </Group>
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => void check()} disabled={busy}
            className="flex h-8 items-center gap-1.5 rounded-full px-3 text-sm text-text-muted hover:bg-surface-hover hover:text-text disabled:opacity-50">
            <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} /> Verificar de novo
          </button>
          <div className="flex gap-1.5">
            <button onClick={onAccounts} className="h-8 rounded-full px-4 text-sm text-text hover:bg-surface-hover">Contas</button>
            <button onClick={done} className="h-8 rounded-full bg-light px-4 text-sm font-semibold text-light-fg hover:bg-white">
              {algumPronto ? 'Começar' : 'Continuar assim'}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function CopyLine({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button onClick={() => { void navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1200); }}
      title="Copiar" className="mt-1 flex max-w-full items-center gap-2 rounded-md bg-canvas px-2 py-1 font-mono text-[11px] text-text-secondary hover:text-text">
      <span className="selectable truncate">{text}</span>
      {ok ? <CheckCircle2 className="size-3.5 shrink-0 text-success" /> : <Copy className="size-3.5 shrink-0" />}
    </button>
  );
}
