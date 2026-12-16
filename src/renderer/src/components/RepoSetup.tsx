import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, FolderOpen, Loader2 } from 'lucide-react';
import type { AgentFolderInfo, GithubRepo, GithubStatus } from '../../../shared/api';
import { errMsg } from '@/lib/utils';
import { Field, Input } from './ui/input';
import { Dialog } from './ui/dialog';
import { AgentOpsMark, AgentOpsWordmark } from './Sidebar';
import { GithubSection } from './GithubSection';

/**
 * Repositório da equipe: clona pela URL numa pasta local, que vira mais uma pasta de agentes.
 * Quem ainda não tem um pode criar do zero: o AgentOps monta agents/, skills/ e workflows/ com um README.
 */
export function RepoSetup({ onDone, onCancel, embutido }: { onDone: (r: AgentFolderInfo) => void; onCancel?: () => void; embutido?: boolean }) {
  const [url, setUrl] = useState('');
  const [pasta, setPasta] = useState('');
  const [pastaManual, setPastaManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [novo, setNovo] = useState(false);

  useEffect(() => {
    if (pastaManual) return;
    if (!url.trim()) {
      if (novo) void window.agentops.defaultRepoDir('agentops-config').then(setPasta);
      else setPasta('');
      return;
    }
    void window.agentops.defaultRepoDir(url).then(setPasta);
  }, [url, pastaManual, novo]);

  const podeIr = !!pasta.trim() && (novo || !!url.trim());

  const clone = async () => {
    if (!podeIr) return;
    setBusy(true);
    setError(undefined);
    try {
      onDone(novo
        ? await window.agentops.createRepo(pasta.trim(), url.trim() || undefined)
        : await window.agentops.cloneRepo(url.trim(), pasta.trim()));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const useExisting = async () => {
    const dir = await window.agentops.pickFolder('Pasta do repositório da equipe (já clonado)');
    if (!dir) return;
    setError(undefined);
    try {
      onDone(await window.agentops.useRepo(dir));
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <div className={embutido ? 'flex min-h-0 flex-1 flex-col overflow-y-auto' : 'flex h-full flex-col bg-canvas'}>
      {!embutido && <div className="drag h-[var(--titlebar)] shrink-0" />}
      <div className="flex flex-1 items-center justify-center p-8 pb-20">
        <div className="fade-up flex w-full max-w-[420px] flex-col items-center">
          {onCancel && (
            <button onClick={onCancel} className="mb-6 flex items-center gap-1.5 self-start text-sm text-text-muted hover:text-text">
              <ArrowLeft className="size-4" /> Voltar
            </button>
          )}
          <div className="flex select-none items-center gap-3" aria-label="AgentOps">
            <AgentOpsMark size={44} />
            <AgentOpsWordmark className="text-[34px]" />
          </div>
          <h1 className="mt-5 text-center text-[24px] font-semibold leading-8 tracking-tight">
            {novo ? 'Crie o repositório da equipe' : 'Conecte o repositório da equipe'}
          </h1>
          <p className="mt-2 text-center text-sm text-text-muted">
            {novo
              ? 'O AgentOps cria as pastas agents/, skills/ e workflows/ com um README. Crie antes um repositório vazio no GitHub para poder enviar e compartilhar.'
              : 'Para compartilhar agentes, skills e workflows entre projetos: o AgentOps clona o repositório aqui e ele entra na lista de pastas de agentes. Carregar traz as novidades. É opcional: cada projeto também pode ter os próprios agentes.'}
          </p>

          <div className="mt-8 flex w-full flex-col gap-4">
            <Field label={novo ? 'URL do repositório vazio (opcional)' : 'URL do repositório'}
              hint={novo ? 'Sem URL, fica só nesta máquina até você ligar um remoto.' : undefined}>
              <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="git@github.com:minha-equipe/agentops-config.git"
                onKeyDown={(e) => e.key === 'Enter' && void clone()} />
            </Field>
            <RepoPicker filtro={url} onPick={(u) => setUrl(u)} />
            <Field label={novo ? 'Criar em' : 'Clonar em'}>
              <div className="flex gap-2">
                <Input value={pasta} onChange={(e) => { setPasta(e.target.value); setPastaManual(true); }} placeholder="~/.agentops/repos/agentops-config" className="font-mono text-xs" />
                <button title="Escolher pasta" onClick={async () => {
                  const d = await window.agentops.pickFolder(novo ? 'Onde criar' : 'Onde clonar');
                  if (d) { setPasta(d); setPastaManual(true); }
                }} className="flex size-[38px] shrink-0 items-center justify-center rounded-md bg-surface text-text-muted hover:bg-surface-hover hover:text-text">
                  <FolderOpen className="size-4" />
                </button>
              </div>
            </Field>
            {error && (
              <div className="flex items-start gap-2 rounded-lg bg-danger/12 px-3 py-2 text-sm text-danger-text">
                <AlertCircle className="mt-px size-4 shrink-0" /><span className="selectable break-all">{error}</span>
              </div>
            )}
            <button onClick={clone} disabled={busy || !podeIr}
              className="mt-1 flex h-10 items-center justify-center gap-2 rounded-full bg-light text-sm font-semibold text-light-fg hover:bg-white disabled:opacity-35">
              {busy && <Loader2 className="size-4 animate-spin" />}{' '}
              {novo ? (busy ? 'Criando…' : 'Criar') : (busy ? 'Clonando…' : 'Clonar')}
            </button>
            {!novo && <button onClick={useExisting} className="text-sm text-text-muted hover:text-text">Já tenho clonado — usar uma pasta existente</button>}
            <button onClick={() => { setNovo(!novo); setError(undefined); }} className="text-sm text-text-muted hover:text-text">
              {novo ? 'Voltar — o time já tem um repositório' : 'A equipe ainda não tem repositório — criar do zero'}
            </button>
          </div>
          <p className="mt-10 text-center text-xs text-text-dim">Usa o Git e as credenciais desta máquina (ou o GitHub ligado aqui). Nada de contas ou tokens vai para o repositório.</p>
        </div>
      </div>
    </div>
  );
}

/**
 * Atalho do GitHub: ligar a conta (login da máquina ou token) e escolher o repositório da equipe
 * numa lista, em vez de digitar a URL.
 */
function RepoPicker({ filtro, onPick }: { filtro: string; onPick: (url: string) => void }) {
  const [st, setSt] = useState<GithubStatus>();
  const [repos, setRepos] = useState<GithubRepo[]>();
  const [ligar, setLigar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { void window.agentops.githubStatus(false).then(setSt).catch(() => {}); }, [ligar]);
  const conectado = !!st && st.modo !== 'nenhum' && !!st.usuario && !st.erro;

  const listar = async () => {
    setBusy(true);
    setError(undefined);
    try { setRepos(await window.agentops.githubRepos()); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  if (!st) return null;
  const q = filtro.trim().toLowerCase();
  const lista = (repos ?? []).filter((r) => !q || r.nome.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)).slice(0, 8);
  return (
    <div className="-mt-2 flex flex-col gap-1.5">
      {conectado ? (
        repos === undefined && (
          <button onClick={() => void listar()} disabled={busy} className="flex items-center gap-1.5 self-start text-xs text-accent-text hover:underline disabled:opacity-60">
            {busy && <Loader2 className="size-3 animate-spin" />} Escolher dos repositórios de @{st.usuario!.login}
          </button>
        )
      ) : (
        <button onClick={() => setLigar(true)} className="self-start text-xs text-text-muted hover:text-text">Repositório privado? Ligue sua conta do GitHub</button>
      )}
      {error && <p className="text-xs text-danger-text">{error}</p>}
      {repos && (
        <div className="overflow-hidden rounded-md border border-border bg-surface">
          {lista.map((r) => (
            <button key={r.nome} onClick={() => onPick(r.url)} className="flex w-full items-center gap-2 border-b border-border px-3 py-1.5 text-left last:border-b-0 hover:bg-surface-hover">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{r.nome}</span>
                {r.descricao && <span className="block truncate text-xs text-text-muted">{r.descricao}</span>}
              </span>
              {r.privado && <span className="shrink-0 rounded-full border border-border-strong px-1.5 text-[11px] text-text-muted">privado</span>}
            </button>
          ))}
          {!lista.length && <p className="px-3 py-2 text-xs text-text-muted">Nenhum repositório com “{filtro}”.</p>}
        </div>
      )}
      <Dialog open={ligar} onOpenChange={setLigar} title="GitHub" className="w-[min(520px,calc(100vw-32px))]">
        <GithubSection />
      </Dialog>
    </div>
  );
}
