import { useEffect, useState } from 'react';
import { FolderGit2, FolderOpen, Loader2 } from 'lucide-react';
import type { AgentFolderInfo } from '../../../shared/api';
import { errMsg } from '@/lib/utils';
import { defaultFolder, useFolders } from '@/lib/folders';
import { Dialog } from './ui/dialog';
import { FolderSelect } from './FolderSelect';

/** Adicionar uma pasta de agentes: uma pasta do computador, ou clonar/criar o repositório da equipe. */
export function AddFolderDialog({ open, onOpenChange, onAdded, onRepo }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdded: (f: AgentFolderInfo) => void;
  /** Abre a tela de clonar ou criar um repositório. */
  onRepo: () => void;
}) {
  const [error, setError] = useState<string>();
  useEffect(() => { if (open) setError(undefined); }, [open]);

  const escolher = async () => {
    const pasta = await window.agentops.pickFolder('Pasta com agentes (ou onde criar)');
    if (!pasta) return;
    try {
      onAdded(await window.agentops.addAgentFolder(pasta));
      onOpenChange(false);
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const opcao = 'flex w-full items-start gap-3 rounded-lg border border-border-strong px-3 py-2.5 text-left hover:bg-surface-hover';
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Adicionar pasta"
      description="Os agentes, skills e workflows de uma pasta ficam em .agentops/ dentro dela. Um repositório antigo com agents/ na raiz também é lido.">
      <div className="flex flex-col gap-2">
        <button onClick={() => void escolher()} className={opcao}>
          <FolderOpen className="mt-0.5 size-4 shrink-0 text-text-muted" />
          <span><span className="block text-sm font-medium text-text">Usar uma pasta deste computador</span>
            <span className="block text-xs text-text-muted">Um projeto ou um repositório já clonado.</span></span>
        </button>
        <button onClick={() => { onOpenChange(false); onRepo(); }} className={opcao}>
          <FolderGit2 className="mt-0.5 size-4 shrink-0 text-text-muted" />
          <span><span className="block text-sm font-medium text-text">Clonar ou criar o repositório da equipe</span>
            <span className="block text-xs text-text-muted">Para compartilhar agentes entre projetos: um git pull e todos ficam com a mesma versão.</span></span>
        </button>
        {error && <p className="selectable rounded-lg bg-danger/12 px-3 py-2 text-xs text-danger-text">{error}</p>}
      </div>
    </Dialog>
  );
}

/** Escolher a pasta onde gravar algo (ex.: o time de caça a bugs). */
export function ChooseFolderDialog({ open, onOpenChange, title, description, confirm, what, onConfirm }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  confirm: string;
  what: string;
  onConfirm: (pasta: string) => Promise<void>;
}) {
  const { folders, projects } = useFolders();
  const [pasta, setPasta] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!open) return;
    setError(undefined);
    setPasta((p) => p ?? defaultFolder(folders, projects));
  }, [open, folders, projects]);

  const ir = async () => {
    if (!pasta) return;
    setBusy(true);
    setError(undefined);
    try {
      await onConfirm(pasta);
      onOpenChange(false);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}>
      <div className="flex flex-col gap-3">
        <FolderSelect what={what} value={pasta} onChange={setPasta} onError={setError} />
        {error && <p className="selectable whitespace-pre-wrap rounded-lg bg-danger/12 px-3 py-2 text-xs text-danger-text">{error}</p>}
        <div className="flex justify-end gap-1.5">
          <button onClick={() => onOpenChange(false)} className="h-8 rounded-full px-3 text-sm text-text-muted hover:bg-surface-hover hover:text-text">Cancelar</button>
          <button onClick={() => void ir()} disabled={!pasta || busy}
            className="flex h-8 items-center gap-1.5 rounded-full bg-light px-3.5 text-sm font-medium text-light-fg hover:bg-white disabled:opacity-40">
            {busy && <Loader2 className="size-3.5 animate-spin" />}{confirm}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
