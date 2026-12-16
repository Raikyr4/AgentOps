import { useRef, useState } from 'react';
import { AlertCircle, Loader2, LockKeyhole } from 'lucide-react';
import type { SessionInfo } from '../../../shared/api';
import { errMsg } from '@/lib/utils';
import { Field, Input } from './ui/input';
import { AgentOpsMark, AgentOpsWordmark } from './Sidebar';

/**
 * Tela Entrar: o usuário desta máquina. No Windows, usuário e senha da rede (os mesmos do Windows),
 * conferidos pelo próprio Windows; a senha não é guardada. Com "Lembrar", abre direto até clicar em Sair.
 * Nenhum repositório é pedido aqui: cada agente escolhe a própria pasta ao ser criado.
 */
export function Login({ session, onDone }: { session: SessionInfo; onDone: (s: SessionInfo) => void }) {
  const [usuario, setUsuario] = useState(session.padrao);
  const [senha, setSenha] = useState('');
  const [lembrar, setLembrar] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const senhaRef = useRef<HTMLInputElement>(null);

  const entrar = async () => {
    if (busy) return;
    if (!usuario.trim() || (session.senha && !senha)) {
      setError(session.senha ? 'Informe usuário e senha.' : 'Informe o usuário.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      onDone(await window.agentops.signIn(usuario.trim(), senha, lembrar));
    } catch (err) {
      setError(`Não foi possível entrar: ${errMsg(err)}`);
      setSenha('');
      senhaRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-canvas">
      <div className="drag h-[var(--titlebar)] shrink-0" />
      <div className="flex flex-1 items-center justify-center p-8 pb-20">
        <form className="fade-up flex w-full max-w-[400px] flex-col items-center" onSubmit={(e) => { e.preventDefault(); void entrar(); }}>
          <div className="flex select-none items-center gap-3" aria-label="AgentOps">
            <AgentOpsMark size={44} />
            <AgentOpsWordmark className="text-[34px]" />
          </div>
          <h1 className="mt-5 text-center text-[24px] font-semibold leading-8 tracking-tight">Entrar</h1>
          <p className="mt-2 text-center text-sm text-text-muted">
            {session.senha
              ? 'Use o seu usuário e senha da rede, os mesmos do Windows. A senha é conferida pelo Windows e não é guardada.'
              : 'Você entra com o usuário da sessão deste computador.'}
          </p>

          <div className="mt-8 flex w-full flex-col gap-4">
            <Field label="Usuário" hint={session.senha ? 'DOMINIO\\usuario ou usuario@empresa.com' : undefined}>
              <Input value={usuario} onChange={(e) => setUsuario(e.target.value)} readOnly={!session.senha} autoComplete="username"
                autoFocus={!session.senha || !session.padrao} className="font-mono text-sm" />
            </Field>
            {session.senha && (
              <Field label="Senha">
                <Input ref={senhaRef} type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password"
                  autoFocus={!!session.padrao} />
              </Field>
            )}
            <label className="flex cursor-pointer items-center gap-2 text-sm text-text-secondary">
              <input type="checkbox" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} className="size-4 accent-[var(--accent)]" />
              Lembrar neste computador
            </label>
            {error && (
              <div role="alert" className="flex items-start gap-2 rounded-lg bg-danger/12 px-3 py-2 text-sm text-danger-text">
                <AlertCircle className="mt-px size-4 shrink-0" /><span className="selectable">{error}</span>
              </div>
            )}
            <button type="submit" disabled={busy}
              className="mt-1 flex h-10 items-center justify-center gap-2 rounded-full bg-light text-sm font-semibold text-light-fg hover:bg-white disabled:opacity-50">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <LockKeyhole className="size-4" />}
              {busy ? (session.senha ? 'Conferindo no Windows...' : 'Entrando...') : 'Entrar'}
            </button>
          </div>
          <p className="mt-10 text-center text-xs text-text-dim">
            Com Lembrar, o AgentOps abre direto enquanto este usuário do sistema for o mesmo, até você clicar em Sair (em Contas).
            Nenhuma senha fica guardada.
          </p>
        </form>
      </div>
    </div>
  );
}
