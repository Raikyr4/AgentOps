import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { FileText, ImageIcon, Paperclip, X } from 'lucide-react';
import { isImage, MAX_ATTACH_BYTES } from '../../../shared/attachments';
import { Dialog } from './ui/dialog';

type DraftAttachment = { id: number; file: File };

export function useDraftAttachments(onError: (error?: string) => void, busy: boolean) {
  const [files, setFiles] = useState<DraftAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const nextId = useRef(0);
  const staged = useRef(new WeakMap<File, { chatId: string; path: string }>());

  function add(incoming: File[]) {
    if (busy || !incoming.length) return;
    const oversized = incoming.find((file) => file.size > MAX_ATTACH_BYTES);
    onError(oversized ? `“${oversized.name}” passa de ${MAX_ATTACH_BYTES / 1024 / 1024} MB.` : undefined);
    const valid = incoming.filter((file) => file.size <= MAX_ATTACH_BYTES)
      .map((file) => ({ id: nextId.current++, file }));
    setFiles((current) => [...current, ...valid]);
  }

  async function save(chatId: string): Promise<string[]> {
    const paths: string[] = [];
    for (const { file } of files) {
      let saved = staged.current.get(file);
      if (saved?.chatId !== chatId) {
        const source = window.agentops.pathForFile(file);
        const name = file.name === 'image.png' && !source
          ? `imagem-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}.png`
          : file.name;
        const attachment = source
          ? (await window.agentops.stageAttachments(chatId, [source]))[0]
          : await window.agentops.stageAttachmentData(chatId, name, await file.arrayBuffer());
        if (!attachment) throw new Error(`Não consegui anexar “${name}”.`);
        saved = { chatId, path: attachment.caminho };
        staged.current.set(file, saved);
      }
      paths.push(saved.path);
    }
    return paths;
  }

  return {
    files, add, save, dragging,
    clear: () => setFiles([]),
    remove: (id: number) => setFiles((current) => current.filter((item) => item.id !== id)),
    onPaste: (event: ClipboardEvent) => {
      if (!event.clipboardData.files.length) return;
      event.preventDefault();
      add([...event.clipboardData.files]);
    },
    dropHandlers: {
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
        if (!busy) setDragging(true);
      },
      onDragLeave: (event: DragEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        if (!event.dataTransfer.types.includes('Files') && !event.dataTransfer.files.length) return;
        event.preventDefault();
        setDragging(false);
        add([...event.dataTransfer.files]);
      },
    },
  };
}

export function AttachmentPicker({ disabled, onAdd }: { disabled: boolean; onAdd: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" multiple hidden onChange={(event) => {
        onAdd(Array.from(event.currentTarget.files ?? []));
        event.currentTarget.value = '';
      }} />
      <button type="button" title="Anexar arquivos" aria-label="Anexar arquivos" disabled={disabled}
        onClick={() => input.current?.click()}
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-white/[0.08] hover:text-text disabled:opacity-35">
        <Paperclip className="size-4" />
      </button>
    </>
  );
}

export function AttachmentDraftList({ files, disabled, onRemove }: {
  files: DraftAttachment[];
  disabled: boolean;
  onRemove: (id: number) => void;
}) {
  if (!files.length) return null;
  return (
    <ul aria-label="Anexos da mensagem" className="mb-2 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto px-1">
      {files.map(({ id, file }) => <li key={id}><DraftChip file={file} disabled={disabled} onRemove={() => onRemove(id)} /></li>)}
    </ul>
  );
}

function DraftChip({ file, disabled, onRemove }: { file: File; disabled: boolean; onRemove: () => void }) {
  const image = isImage(file.name) || file.type.startsWith('image/');
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const name = file.name || 'Imagem anexada';

  useEffect(() => {
    if (!image) return;
    const preview = URL.createObjectURL(file);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [file, image]);

  return (
    <div className="flex max-w-[260px] items-center gap-2 rounded-lg bg-surface py-1 pl-2 pr-1 text-xs text-text-secondary">
      {url && !failed ? (
        <Dialog open={open} onOpenChange={setOpen} title={name} className="w-[min(960px,calc(100vw-32px))]"
          trigger={<button type="button" aria-label={`Pré-visualizar ${name}`} title="Pré-visualizar imagem"
            className="shrink-0 overflow-hidden rounded-md bg-canvas focus-visible:outline-2 focus-visible:outline-text">
            <img src={url} alt="" className="size-10 object-cover" onError={() => setFailed(true)} />
          </button>}>
          <img src={url} alt={name} className="mx-auto max-h-[65vh] max-w-full object-contain" />
        </Dialog>
      ) : image ? <ImageIcon className="size-3.5 shrink-0" /> : <FileText className="size-3.5 shrink-0" />}
      <span className="truncate" title={name}>{name}</span>
      <button type="button" title="Remover anexo" aria-label={`Remover ${name}`} disabled={disabled} onClick={onRemove}
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-white/[0.1] hover:text-text disabled:opacity-35">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
