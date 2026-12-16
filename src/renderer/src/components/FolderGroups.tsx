import { useState, type ReactNode } from 'react';
import { ArrowDownToLine, FolderMinus, FolderOpen, Loader2, MoreHorizontal, Plus, RefreshCw, Upload } from 'lucide-react';
import type { AgentFolderInfo, RepoStatus } from '../../../shared/api';
import { samePath } from '@/lib/folders';
import { Group } from './Sessions';
import { MenuContent, MenuItem, MenuSeparator, MenuTrigger, MenuRoot } from './ui/menu';

const CLOSED_KEY = 'agentops.pastas.fechadas';

export interface FolderActions {
  /** Estado do Git de cada pasta (ausente = ainda não sabe; null = sem Git). */
  statuses: Record<string, RepoStatus | null>;
  /** Pasta que está carregando agora. */
  loading?: string;
  onNew: (pasta: string) => void;
  onLoad: (pasta: string) => void;
  onPush: (pasta: string) => void;
  onCheck: (pasta: string) => void;
  onRemove: (f: AgentFolderInfo) => void;
}

/**
 * Agentes, skills ou workflows agrupados pela pasta onde moram, como as sessões ficam agrupadas
 * pela pasta do projeto. O menu da pasta tem Carregar e Enviar quando ela é um repositório Git.
 */
export function FolderGroups<T extends { arquivo: string; origem?: string }>({ folders, items, query, empty, row, ...a }: FolderActions & {
  folders: AgentFolderInfo[];
  /** Já filtrados pela busca. */
  items: T[];
  query: string;
  /** "Nenhum agente", "Nenhuma skill"... */
  empty: string;
  row: (item: T) => ReactNode;
}) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]') as string[]));
  const toggle = (k: string) => {
    const n = new Set(closed);
    if (n.has(k)) n.delete(k); else n.add(k);
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...n]));
    setClosed(n);
  };

  const grupos = [...folders]
    .sort((x, y) => x.nome.localeCompare(y.nome))
    .map((f) => ({ f, list: items.filter((i) => samePath(i.origem, f.pasta)) }))
    // Na busca, só as pastas com resultado.
    .filter(({ list }) => !query || list.length);

  return (
    <>
      {grupos.map(({ f, list }) => {
        const s = a.statuses[f.pasta];
        const behind = s?.behind ?? 0;
        const mudou = (s?.dirty.length ?? 0) + (s?.ahead ?? 0);
        const busy = a.loading === f.pasta;
        const badge = (
          <>
            {busy && <Loader2 className="size-3 shrink-0 animate-spin" />}
            {!busy && behind > 0 && <span title={`${behind} commit(s) novos no remoto: use Carregar`} className="rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-white">{behind}</span>}
            {!busy && mudou > 0 && <span title="Alterações ainda não enviadas" className="size-1.5 shrink-0 rounded-full bg-warning" />}
            {!f.existe && <span className="text-[10px] font-medium text-danger-text">sumiu</span>}
          </>
        );
        return (
          <Group
            key={f.pasta}
            title={f.nome}
            hint={f.local === '.' ? f.pasta : `${f.pasta} (${f.local})`}
            badge={badge}
            closed={closed.has(f.pasta) && !query}
            onToggle={() => toggle(f.pasta)}
            actions={(
              <>
                <MenuRoot>
                  <MenuTrigger asChild>
                    <button title="Opções da pasta" className="flex size-6 items-center justify-center rounded-md text-text-muted opacity-0 hover:bg-surface-hover hover:text-text group-hover/g:opacity-100 data-[state=open]:opacity-100">
                      <MoreHorizontal className="size-4" />
                    </button>
                  </MenuTrigger>
                  <MenuContent align="end" className="w-[240px]">
                    {s && <MenuItem icon={<ArrowDownToLine />} hint={behind > 0 ? `${behind} novo(s)` : undefined} onSelect={() => a.onLoad(f.pasta)}>Carregar</MenuItem>}
                    {s && mudou > 0 && <MenuItem icon={<Upload />} hint={String(mudou)} onSelect={() => a.onPush(f.pasta)}>Enviar alterações</MenuItem>}
                    {s && <MenuItem icon={<RefreshCw />} onSelect={() => a.onCheck(f.pasta)}>Procurar atualização</MenuItem>}
                    {s && <MenuSeparator />}
                    <MenuItem icon={<FolderOpen />} onSelect={() => void window.agentops.openPath(f.pasta)}>Abrir pasta</MenuItem>
                    <MenuSeparator />
                    <MenuItem icon={<FolderMinus />} danger onSelect={() => a.onRemove(f)}>Tirar da lista</MenuItem>
                  </MenuContent>
                </MenuRoot>
                <button title={`Novo em ${f.nome}`} onClick={() => a.onNew(f.pasta)} disabled={!f.existe}
                  className="flex size-6 items-center justify-center rounded-md text-text-muted opacity-0 hover:bg-surface-hover hover:text-text disabled:hidden group-hover/g:opacity-100">
                  <Plus className="size-4" />
                </button>
              </>
            )}
          >
            {list.map(row)}
            {!list.length && <p className="flex h-7 items-center pl-7 text-xs text-text-dim">{f.existe ? empty : 'A pasta não existe mais'}</p>}
          </Group>
        );
      })}
    </>
  );
}
