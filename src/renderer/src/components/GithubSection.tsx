import { useEffect, useState } from 'react';
import { CheckCircle2, GitBranch, KeyRound, Laptop, Loader2, LogOut, RefreshCw } from 'lucide-react';
import type { GithubMode, GithubStatus } from '../../../shared/api';
import { cn, errMsg } from '@/lib/utils';
import { Input } from './ui/input';
import { Group, Section } from './ui/settings';

const MODES: { id: Exclude<GithubMode, 'nenhum'>; icon: React.ReactNode; label: string; hint: string }[] = [
  { id: 'maquina', icon: <Laptop />, label: 'Login desta máquina', hint: 'Usa a conta já logada no gh e as credenciais que o Git já tem. O AgentOps não lê o token.' },
  { id: 'token', icon: <KeyRound />, label: 'Token pessoal', hint: 'Cole um token do GitHub. Fica cifrado neste computador e só o Git do AgentOps usa, no github.com.' },
];

/**
 * Conta do GitHub: login da máquina (gh) ou token pessoal. O token entra no Git do AgentOps (clonar,
 * Carregar, Enviar) só para o github.com e nunca vai para os agentes nem volta para a tela.
 */
export function GithubSection() {
  const [st, setSt] = useState<GithubStatus>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [token, setToken] = useState('');
  const [trocando, setTrocando] = useState(false);

  useEffect(() => {
    void window.agentops.githubStatus(false).then((s) => {
      setSt(s);
      // Leitura velha (mais de 1 hora) ou nunca conferida: confere sozinho.
      if (s.modo !== 'nenhum' && Date.now() - s.conferidoEm > 3_600_000) void run('conferir', () => window.agentops.githubStatus(true));
    }).catch((err) => setError(errMsg(err)));
  }, []);

  async function run(tag: string, fn: () => Promise<GithubStatus>) {
    setBusy(tag);
    setError(undefined);
    try {
      setSt(await fn());
      return true;
    } catch (err) {
      setError(errMsg(err));
      return false;
    } finally {
      setBusy(undefined);
    }
  }

  const saveToken = async () => {
    if (await run('token', () => window.agentops.githubSaveToken(token))) {
      setToken('');
      setTrocando(false);
    }
  };

  if (!st) return null;
  const conectado = st.modo !== 'nenhum' && !!st.usuario && !st.erro;
  const pedirToken = st.modo === 'token' ? trocando || !conectado : false;

  return (
    <Section
      title="GitHub"
      action={st.modo !== 'nenhum' && (
        <div className="flex items-center gap-1">
          <button onClick={() => void run('conferir', () => window.agentops.githubStatus(true))} disabled={!!busy}
            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text disabled:opacity-50">
            {busy === 'conferir' ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Conferir
          </button>
          <button onClick={() => confirm('Desligar o GitHub do AgentOps? Um token gravado é apagado.') && void run('sair', () => window.agentops.githubDisconnect())}
            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
            <LogOut className="size-3.5" /> Desligar
          </button>
        </div>
      )}
    >
      {conectado && st.usuario && (
        <Group>
          <div className="flex min-h-14 items-center gap-3 px-3 py-2">
            {st.usuario.avatar
              ? <img src={st.usuario.avatar} alt="" className="size-8 shrink-0 rounded-full bg-surface-hover" />
              : <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-hover"><GitBranch className="size-4" /></span>}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                {st.usuario.nome ?? st.usuario.login}
                <CheckCircle2 className="size-3.5 text-success" />
              </div>
              <div className="truncate text-xs text-text-muted">
                @{st.usuario.login} · {st.modo === 'token' ? 'token pessoal' : 'login desta máquina'}
                {st.escopos && ` · escopos: ${st.escopos.length ? st.escopos.join(', ') : 'nenhum'}`}
              </div>
            </div>
            {st.modo === 'token' && !trocando && (
              <button onClick={() => setTrocando(true)} className="h-7 rounded-md px-2 text-xs text-text-muted hover:bg-surface-hover hover:text-text">Trocar token</button>
            )}
          </div>
          {st.modo === 'maquina' && (st.contasMaquina?.length ?? 0) > 1 && (
            <div className="border-t border-border px-3 py-2 text-xs text-text-muted">
              Contas no gh: {st.contasMaquina!.map((c) => (
                <span key={c.login} className={cn('mr-2', c.ativa && 'font-semibold text-text')}>@{c.login}{c.ativa && ' (ativa)'}</span>
              ))}
              <span className="block text-text-dim">Para usar outra, rode <code className="font-mono">gh auth switch</code> no terminal e clique em Conferir.</span>
            </div>
          )}
          {st.git && (st.git.nome || st.git.email) && (
            <div className="border-t border-border px-3 py-2 text-xs text-text-muted">
              Commits saem como <span className="text-text">{st.git.nome ?? '?'}</span>{st.git.email && <> &lt;{st.git.email}&gt;</>}
            </div>
          )}
        </Group>
      )}

      {!conectado && (
        <Group>
          {MODES.map((m) => (
            <button key={m.id} disabled={!!busy}
              onClick={() => (m.id === 'maquina' ? void run('maquina', () => window.agentops.githubUseMachine()) : setSt({ ...st, modo: 'token', erro: undefined }))}
              className="flex w-full items-start gap-2.5 border-b border-border px-3 py-2 text-left last:border-b-0 hover:bg-surface-hover disabled:opacity-60">
              <span className={cn('mt-1 flex size-3.5 shrink-0 items-center justify-center rounded-full border', st.modo === m.id ? 'border-accent' : 'border-border-strong')}>
                {st.modo === m.id && <span className="size-2 rounded-full bg-accent" />}
              </span>
              <span className="mt-0.5 shrink-0 text-text-muted [&_svg]:size-4">{busy === m.id ? <Loader2 className="animate-spin" /> : m.icon}</span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-text">{m.label}</span>
                <span className="block text-xs text-text-muted">{m.hint}</span>
              </span>
            </button>
          ))}
        </Group>
      )}

      {pedirToken && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void saveToken(); }}>
          <Input autoFocus type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)}
            placeholder="ghp_... ou github_pat_..." className="h-8 flex-1 font-mono text-xs" aria-label="Token do GitHub" />
          {trocando && <button type="button" onClick={() => { setTrocando(false); setToken(''); }} className="h-8 rounded-full px-3 text-xs text-text-muted hover:bg-surface-hover hover:text-text">Cancelar</button>}
          <button type="submit" disabled={!token.trim() || !!busy} className="flex h-8 items-center gap-1.5 rounded-full bg-light px-3 text-xs font-semibold text-light-fg hover:bg-white disabled:opacity-35">
            {busy === 'token' && <Loader2 className="size-3.5 animate-spin" />} Conectar
          </button>
        </form>
      )}

      {(error || st.erro) && <p role="alert" className="selectable rounded-lg bg-danger/12 px-3 py-2 text-xs text-danger-text">{error ?? st.erro}</p>}
      <p className="px-1 text-xs text-text-dim">
        {pedirToken
          ? 'Crie em github.com/settings/tokens. Para o repositório da equipe basta ler e escrever conteúdo (Contents) nele.'
          : 'Vale para o Git do AgentOps: clonar o repositório da equipe, Carregar e Enviar. Os agentes não recebem o token; publicar continua pedindo aprovação.'}
      </p>
    </Section>
  );
}
