import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dialog as D } from 'radix-ui';
import { Bot, FolderOpen, MessageSquare, Plus, Search, Sparkles, Workflow as WorkflowIcon } from 'lucide-react';
import type { Chat, Config, MessageHit, Project } from '../../../shared/api';
import { cn } from '@/lib/utils';
import { chatSelection, type Selection } from './Sidebar';

interface Item {
  id: string;
  grupo: string;
  icon: ReactNode;
  titulo: string;
  sub?: string;
  go: Selection;
}

const MAX_POR_GRUPO = 8;

/**
 * Paleta de comandos (Ctrl+K): pula para uma conversa (pelo título ou pelo texto das mensagens),
 * um projeto (nova sessão nele), um agente, uma skill ou um workflow.
 */
export function CommandPalette({ open, onOpenChange, projects, chats, agentChats, config, onSelect }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projects: Project[];
  chats: Record<string, Chat[]>;
  agentChats: Chat[];
  config: Config | null;
  onSelect: (s: Selection) => void;
}) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<MessageHit[]>([]);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  useEffect(() => {
    if (open) { setQuery(''); setActive(0); setHits([]); }
  }, [open]);

  useEffect(() => {
    if (q.length < 2) { setHits([]); return; }
    let vivo = true;
    const t = setTimeout(() => {
      void window.agentops.searchMessages(q).then((r) => { if (vivo) setHits(r); }).catch(() => {});
    }, 150);
    return () => { vivo = false; clearTimeout(t); };
  }, [q]);

  const items = useMemo(() => {
    const has = (...xs: (string | undefined)[]) => !q || xs.some((x) => x?.toLowerCase().includes(q));
    const projeto = new Map(projects.map((p) => [p.id, p]));
    const todos = [...Object.values(chats).flat().filter((c) => c.projetoId && projeto.has(c.projetoId)), ...agentChats]
      .sort((a, b) => b.atualizadoEm - a.atualizadoEm);
    const chatLabel = (c: Chat) => c.projetoId ? projeto.get(c.projetoId)?.nome : c.alvo.tipo === 'agente' ? c.alvo.nome : undefined;
    const out: Item[] = [];
    const add = (xs: Item[]) => out.push(...xs.slice(0, q ? MAX_POR_GRUPO : 5));

    if (!q) add([{ id: 'novo', grupo: 'Ações', icon: <Plus />, titulo: 'Nova sessão', sub: 'Ctrl+N', go: { tab: 'projetos', novo: true } }]);
    const porTitulo = todos.filter((c) => has(c.titulo, chatLabel(c)));
    const vistos = new Set(porTitulo.map((c) => c.id));
    add([
      ...porTitulo.map((c) => ({ id: `c:${c.id}`, grupo: 'Conversas', icon: <MessageSquare />, titulo: c.titulo, sub: chatLabel(c), go: chatSelection({ ...c, chatId: c.id }) })),
      ...hits.filter((h) => !vistos.has(h.chatId) && (!h.projetoId || projeto.has(h.projetoId))).map((h) => ({
        id: `m:${h.chatId}`, grupo: 'Conversas', icon: <MessageSquare />, titulo: h.titulo, sub: h.trecho, go: chatSelection(h),
      })),
    ]);
    add(projects.filter((p) => has(p.nome, p.pasta)).map((p) => ({ id: `p:${p.id}`, grupo: 'Projetos', icon: <FolderOpen />, titulo: p.nome, sub: `Nova sessão · ${p.pasta}`, go: { tab: 'projetos', projectId: p.id, novo: true } })));
    add((config?.agents ?? []).filter((a) => has(a.nome, a.titulo, a.instrucoes)).map((a) => ({ id: `a:${a.arquivo}`, grupo: 'Agentes', icon: <Bot />, titulo: a.titulo ?? a.nome, sub: 'Abrir chat', go: { tab: 'agentes', agentName: a.nome, agentPasta: a.origem } })));
    add((config?.skills ?? []).filter((k) => has(k.nome, k.descricao)).map((k) => ({ id: `k:${k.arquivo}`, grupo: 'Skills', icon: <Sparkles />, titulo: k.nome, sub: k.descricao, go: { tab: 'skills', skillFile: k.arquivo } as Selection })));
    add((config?.workflows ?? []).filter((w) => has(w.nome, w.descricao, ...w.passos.map((p) => p.agente))).map((w) => ({
      id: `w:${w.arquivo}`, grupo: 'Workflows', icon: <WorkflowIcon />, titulo: w.nome, sub: w.passos.map((p) => p.agente).join(' → '), go: { tab: 'workflows', workflowFile: w.arquivo },
    })));
    return out;
  }, [q, hits, projects, chats, agentChats, config]);

  useEffect(() => { setActive((a) => Math.min(a, Math.max(0, items.length - 1))); }, [items.length]);
  useEffect(() => {
    list.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (it?: Item) => {
    if (!it) return;
    onOpenChange(false);
    onSelect(it.go);
  };

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <D.Content className="pop fixed left-1/2 top-[14vh] z-50 flex max-h-[min(520px,70vh)] w-[min(600px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border-strong bg-canvas shadow-2xl shadow-black/60 outline-none">
          <D.Title className="sr-only">Paleta de comandos</D.Title>
          <D.Description className="sr-only">Busque conversas, projetos, agentes, skills e workflows.</D.Description>
          <div className="flex items-center gap-2 border-b border-border px-4">
            <Search className="size-4 shrink-0 text-text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => { setQuery(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                else if (e.key === 'Enter') { e.preventDefault(); choose(items[active]); }
              }}
              placeholder="Buscar conversa, mensagem, projeto, agente…"
              className="h-12 flex-1 bg-transparent text-md text-text outline-none placeholder:text-text-muted"
            />
            <kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-text-dim">Esc</kbd>
          </div>
          <div ref={list} className="min-h-0 overflow-y-auto p-1.5">
            {!items.length && <p className="px-3 py-6 text-center text-sm text-text-muted">Nada com “{query}”.</p>}
            {items.map((it, i) => (
              <div key={it.id}>
                {(i === 0 || items[i - 1]!.grupo !== it.grupo) && <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-text-dim">{it.grupo}</div>}
                <button
                  data-idx={i}
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(it)}
                  className={cn('flex w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-text-muted', i === active && 'bg-surface')}
                >
                  {it.icon}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-text">{it.titulo}</span>
                    {it.sub && <span className="block truncate text-xs text-text-muted">{it.sub}</span>}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
