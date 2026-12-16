import { useState } from 'react';
import { History, Plus, Settings } from 'lucide-react';
import { SessionList, type AgentSessionListProps } from './Sessions';
import { Dialog } from './ui/dialog';
import { Input } from './ui/input';

const ACTION = 'no-drag flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-text-secondary hover:bg-surface-hover hover:text-text';

export function AgentChatActions({ agentName, onNewChat, onConfigure, ...sessions }: Omit<AgentSessionListProps, 'query'> & {
  agentName: string;
  onNewChat?: () => void;
  onConfigure?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const changeOpen = (value: boolean) => {
    setOpen(value);
    if (!value) setQuery('');
  };

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Dialog open={open} onOpenChange={changeOpen} title="Histórico de conversas" description={agentName}
        trigger={<button type="button" title="Histórico de conversas" className={`${ACTION} px-2`}>
          <History className="size-4" /> Histórico
        </button>}>
        <div className="mb-3 flex items-center gap-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar conversas" aria-label="Buscar conversas" className="h-8 min-w-0 flex-1" />
          {onNewChat && <button type="button" className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-light px-2.5 text-xs font-semibold text-light-fg hover:bg-white"
            onClick={() => { changeOpen(false); onNewChat(); }}>
            <Plus className="size-4" /> Nova conversa
          </button>}
        </div>
        {sessions.agentChats.length ? <SessionList {...sessions} query={query} onOpen={(chat) => {
          changeOpen(false);
          sessions.onOpen(chat);
        }} /> : <p className="py-3 text-sm text-text-muted">Nenhuma conversa com este agente ainda.</p>}
      </Dialog>
      {onConfigure && <button type="button" title="Configurar agente" aria-label="Configurar agente" className={`${ACTION} w-7`} onClick={onConfigure}>
        <Settings className="size-4" />
      </button>}
    </div>
  );
}
