import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle, ChevronDown, ChevronRight, FolderOpen, ListFilter, Loader2, MoreHorizontal, Pencil, Pin, PinOff, Plus, Trash2,
} from 'lucide-react';
import type { Chat, Config, Project } from '../../../shared/api';
import { cn } from '@/lib/utils';
import { Avatar } from './ui/avatar';
import type { FaceState } from './ui/face';
import { MenuContent, MenuItem, MenuLabel, MenuRoot, MenuSeparator, MenuTrigger } from './ui/menu';

// Lista de sessões no jeito da aba Code do Claude: cada sessão é uma conversa presa a uma pasta.
// Fixadas no topo; o resto agrupado por pasta ou por data. Linha compacta com o estado à esquerda.

export type GroupBy = 'pasta' | 'data';

const GROUP_KEY = 'agentops.sessoes.agrupar';
const CLOSED_KEY = 'agentops.sessoes.fechadas';

export function useGroupBy(): [GroupBy, (g: GroupBy) => void] {
  const [g, setG] = useState<GroupBy>(() => (localStorage.getItem(GROUP_KEY) === 'data' ? 'data' : 'pasta'));
  return [g, (v) => { localStorage.setItem(GROUP_KEY, v); setG(v); }];
}

export function GroupMenu({ value, onChange }: { value: GroupBy; onChange: (g: GroupBy) => void }) {
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button title="Agrupar sessões" className="flex size-8 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-surface hover:text-text data-[state=open]:bg-surface data-[state=open]:text-text">
          <ListFilter className="size-4" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[200px]">
        <MenuLabel>Agrupar por</MenuLabel>
        <MenuItem checked={value === 'pasta'} onSelect={() => onChange('pasta')}>Pasta</MenuItem>
        <MenuItem checked={value === 'data'} onSelect={() => onChange('data')}>Data</MenuItem>
      </MenuContent>
    </MenuRoot>
  );
}

interface SessionRowsProps {
  config: Config | null;
  query: string;
  activeChatId?: string;
  running: Set<string>;
  unread: Set<string>;
  failed: Set<string>;
  onOpen: (c: Chat) => void;
  onUpdate: (c: Chat, patch: { titulo?: string; fixado?: boolean }) => void;
  onDelete: (c: Chat) => void;
}

export interface AgentSessionListProps extends SessionRowsProps {
  agentChats: Chat[];
}

interface ProjectSessionListProps extends SessionRowsProps {
  agentChats?: never;
  projects: Project[];
  chats: Record<string, Chat[]>;
  groupBy: GroupBy;
  onNewSession: (projetoId?: string) => void;
  onRemoveProject: (p: Project) => void;
}

export function SessionList(p: AgentSessionListProps | ProjectSessionListProps) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]') as string[]));
  const [editing, setEditing] = useState<string>();
  const q = p.query.trim().toLowerCase();
  // Busca também dentro das mensagens (no processo principal, com uma pausa curta ao digitar).
  const [hits, setHits] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (q.length < 2) { setHits(new Map()); return; }
    let vivo = true;
    const t = setTimeout(() => {
      void window.agentops.searchMessages(q).then((r) => { if (vivo) setHits(new Map(r.map((h) => [h.chatId, h.trecho]))); }).catch(() => {});
    }, 200);
    return () => { vivo = false; clearTimeout(t); };
  }, [q]);
  const byId = new Map(p.agentChats ? [] : p.projects.map((x) => [x.id, x] as const));
  const all = (p.agentChats ?? Object.values(p.chats).flat().filter((c) => c.projetoId && byId.has(c.projetoId)))
    .filter((c) => !q || c.titulo.toLowerCase().includes(q) || (c.projetoId && byId.get(c.projetoId)?.nome.toLowerCase().includes(q)) || hits.has(c.id))
    .sort((a, b) => b.atualizadoEm - a.atualizadoEm);

  const toggle = (key: string) => setClosed((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key); else n.add(key);
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...n]));
    return n;
  });

  const row = (c: Chat, showFolder: boolean) => (
    <SessionRow
      key={c.id}
      chat={c}
      config={p.config}
      folder={showFolder && c.projetoId ? byId.get(c.projetoId)?.nome : undefined}
      hit={q ? hits.get(c.id) : undefined}
      active={p.activeChatId === c.id}
      state={p.running.has(c.id) ? 'working' : p.failed.has(c.id) ? 'failed' : p.unread.has(c.id) ? 'notify' : 'idle'}
      editing={editing === c.id}
      onOpen={() => p.onOpen(c)}
      onRename={() => setEditing(c.id)}
      onRenamed={(titulo) => { setEditing(undefined); if (titulo !== undefined && titulo.trim() && titulo !== c.titulo) p.onUpdate(c, { titulo }); }}
      onPin={() => p.onUpdate(c, { fixado: !c.fixado })}
      onDelete={() => p.onDelete(c)}
    />
  );

  if (!p.agentChats && !p.projects.length) {
    return (
      <div className="px-2 py-3 text-sm leading-[19px] text-text-muted">
        Cada sessão trabalha numa pasta do seu computador.
        <button onClick={() => p.onNewSession()} className="mt-2 block text-accent-text hover:underline">Nova sessão</button>
      </div>
    );
  }

  const pinned = all.filter((c) => c.fixado);
  const rest = all.filter((c) => !c.fixado);

  return (
    <>
      {pinned.length > 0 && (
        <Group title="Fixadas" closed={closed.has('#fixadas') && !q} onToggle={() => toggle('#fixadas')}>
          {pinned.map((c) => row(c, true))}
        </Group>
      )}

      {p.agentChats ? rest.map((c) => row(c, false)) : p.groupBy === 'pasta'
        ? p.projects
          .map((proj) => ({ proj, list: rest.filter((c) => c.projetoId === proj.id) }))
          .filter(({ proj, list }) => !q || list.length || proj.nome.toLowerCase().includes(q))
          // Pasta com atividade mais recente primeiro, como a lista de sessões.
          .sort((a, b) => (b.list[0]?.atualizadoEm ?? b.proj.criadoEm) - (a.list[0]?.atualizadoEm ?? a.proj.criadoEm))
          .map(({ proj, list }) => (
            <Group
              key={proj.id}
              title={proj.nome}
              hint={proj.pasta}
              closed={closed.has(proj.id) && !q}
              onToggle={() => toggle(proj.id)}
              actions={(
                <>
                  <MenuRoot>
                    <MenuTrigger asChild>
                      <button title="Opções da pasta" className="flex size-6 items-center justify-center rounded-md text-text-muted opacity-0 hover:bg-surface-hover hover:text-text group-hover/g:opacity-100 data-[state=open]:opacity-100">
                        <MoreHorizontal className="size-4" />
                      </button>
                    </MenuTrigger>
                    <MenuContent align="end">
                      <MenuItem icon={<FolderOpen />} onSelect={() => void window.agentops.openPath(proj.pasta)}>Abrir pasta</MenuItem>
                      <MenuSeparator />
                      <MenuItem icon={<Trash2 />} danger onSelect={() => p.onRemoveProject(proj)}>Tirar do AgentOps</MenuItem>
                    </MenuContent>
                  </MenuRoot>
                  <button title={`Nova sessão em ${proj.nome}`} onClick={() => p.onNewSession(proj.id)}
                    className="flex size-6 items-center justify-center rounded-md text-text-muted opacity-0 hover:bg-surface-hover hover:text-text group-hover/g:opacity-100">
                    <Plus className="size-4" />
                  </button>
                </>
              )}
            >
              {list.map((c) => row(c, false))}
              {!list.length && !q && <p className="flex h-7 items-center pl-7 text-xs text-text-dim">Nenhuma sessão</p>}
            </Group>
          ))
        : byDate(rest).map(([title, list]) => (
          <Group key={title} title={title} closed={closed.has(`#${title}`) && !q} onToggle={() => toggle(`#${title}`)}>
            {list.map((c) => row(c, true))}
          </Group>
        ))}

      {q && !all.length && <p className="px-2 pt-3 text-xs text-text-dim">Nenhuma sessão com “{p.query}”</p>}
    </>
  );
}

export function Group({ title, hint, badge, closed, onToggle, actions, children }: {
  title: string; hint?: string; badge?: ReactNode; closed: boolean; onToggle: () => void; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <section className="mb-2">
      <div className="group/g flex h-7 items-center gap-0.5 pr-1">
        <button onClick={onToggle} title={hint} className="flex h-full min-w-0 flex-1 items-center gap-1 pl-2 text-left text-text-muted hover:text-text">
          {closed ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
          <span className="truncate text-xs font-semibold">{title}</span>
          {badge}
        </button>
        {actions}
      </div>
      {!closed && children}
    </section>
  );
}

function SessionRow({ chat, config, folder, hit, active, state, editing, onOpen, onRename, onRenamed, onPin, onDelete }: {
  chat: Chat; config: Config | null; folder?: string; hit?: string; active: boolean; state: FaceState; editing: boolean;
  onOpen: () => void; onRename: () => void; onRenamed: (titulo?: string) => void; onPin: () => void; onDelete: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={editing ? undefined : (e) => {
        if (e.currentTarget.contains(e.target as Node)) onOpen();
      }}
      onKeyDown={(e) => {
        if (!editing && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onOpen();
        }
      }}
      title={hit ? `Na conversa: ${hit}` : undefined}
      className={cn('group relative flex h-8 items-center gap-2 rounded-md pl-2 pr-1.5 transition-colors', active ? 'bg-surface' : 'hover:bg-white/[0.03]')}
    >
      <StatusIcon chat={chat} config={config} state={state} />
      {editing ? (
        <input
          ref={input}
          defaultValue={chat.titulo}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => onRenamed(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onRenamed(e.currentTarget.value);
            if (e.key === 'Escape') onRenamed(undefined);
          }}
          className="h-6 min-w-0 flex-1 rounded-sm bg-canvas px-1.5 text-[13px] outline-none ring-1 ring-border-strong"
        />
      ) : (
        <span className={cn('min-w-0 flex-1 truncate text-[13px] leading-[18px]', active || state !== 'idle' ? 'text-text' : 'text-text-secondary')}>
          {chat.titulo}
        </span>
      )}
      {!editing && (
        <span className={cn('flex shrink-0 items-center gap-1.5 text-xs text-text-dim', !chat.repoAgente && 'group-hover:hidden group-has-[[data-state=open]]:hidden')}>
          {chat.aguardando && <span className="text-warning">Aguardando você</span>}
          {folder && <span className="max-w-[80px] truncate">{folder}</span>}
          <span>{ago(chat.atualizadoEm)}</span>
        </span>
      )}
      {!editing && (
        <MenuRoot>
          <MenuTrigger asChild>
            <button onClick={(e) => e.stopPropagation()} title={`Opções de ${chat.titulo}`}
              className={cn('size-6 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text', chat.repoAgente ? 'flex' : 'hidden group-hover:flex group-focus-within:flex data-[state=open]:flex')}>
              <MoreHorizontal className="size-4" />
            </button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem icon={chat.fixado ? <PinOff /> : <Pin />} onSelect={onPin}>{chat.fixado ? 'Desafixar' : 'Fixar'}</MenuItem>
            <MenuItem icon={<Pencil />} onSelect={onRename}>Renomear</MenuItem>
            <MenuSeparator />
            <MenuItem icon={<Trash2 />} danger onSelect={onDelete}>Apagar sessão</MenuItem>
          </MenuContent>
        </MenuRoot>
      )}
    </div>
  );
}

/** Estado à esquerda: o rosto do agente (que já mostra trabalhando, avisando, falhou) ou o ícone do motor. */
function StatusIcon({ chat, config, state }: { chat: Chat; config: Config | null; state: FaceState }) {
  const alvo = chat.alvo;
  if ('motor' in alvo) {
    if (state === 'working') return <Loader2 className="size-4 shrink-0 animate-spin text-accent-text" />;
    if (state === 'failed') return <AlertCircle className="size-4 shrink-0 text-danger-text" />;
    return (
      <span className="relative flex size-5 shrink-0 items-center justify-center">
        <Avatar name={alvo.motor} size={18} kind="engine" />
        {state === 'notify' && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full border-2 border-canvas bg-accent" />}
      </span>
    );
  }
  const name = alvo.tipo === 'workflow' ? config?.workflows.find((w) => w.nome === alvo.nome)?.passos[0]?.agente ?? alvo.nome : alvo.nome;
  return <span className="flex size-5 shrink-0 items-center justify-center"><Avatar name={name} size={20} state={state} /></span>;
}

/** "agora", "5 min", "3 h", "2 d", "12/03". */
export function ago(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} d`;
  return new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function byDate(list: Chat[]): [string, Chat[]][] {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const day = 86_400_000;
  const buckets: [string, (t: number) => boolean][] = [
    ['Hoje', (t) => t >= today],
    ['Ontem', (t) => t >= today - day],
    ['Últimos 7 dias', (t) => t >= today - 7 * day],
    ['Últimos 30 dias', (t) => t >= today - 30 * day],
    ['Mais antigas', () => true],
  ];
  const out: [string, Chat[]][] = buckets.map(([n]) => [n, []]);
  for (const c of list) out[buckets.findIndex(([, f]) => f(c.atualizadoEm))]![1].push(c);
  return out.filter(([, l]) => l.length);
}
