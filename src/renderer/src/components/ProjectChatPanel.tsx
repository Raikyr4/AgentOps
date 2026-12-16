import { useEffect, useMemo, useState } from 'react';
import { Bot, FileDiff, FolderOpen, GitBranch, Laptop } from 'lucide-react';
import type { EngineName, FileChange, LiveState, Message, Project, SubagentActivity } from '../../../shared/api';
import { cn } from '@/lib/utils';
import { ENGINE_LABEL, EngineIcon } from './EngineDot';
import { Avatar } from './ui/avatar';
import { agentTitle } from './ui/face';

type Status = NonNullable<SubagentActivity['status']> | 'waiting' | 'unconfirmed';
type Participant = { nome: string; motor?: EngineName; tarefa?: string; subagente?: boolean; status: Status };

const STATUS: Record<Status, { label: string; color: string }> = {
  running: { label: 'Em execução', color: 'bg-success' },
  completed: { label: 'Concluído', color: 'bg-text-muted' },
  failed: { label: 'Falhou', color: 'bg-danger' },
  stopped: { label: 'Interrompido', color: 'bg-warning' },
  waiting: { label: 'Aguardando resposta', color: 'bg-warning' },
  unconfirmed: { label: 'Sem status final', color: 'bg-text-dim' },
};

function participantHistory(messages: Message[], pausedMessageId?: string) {
  const participants = new Map<string, Participant>();
  const files = new Map<string, FileChange>();
  for (const m of messages) {
    if (m.autor && (m.papel === 'assistant' || m.papel === 'error')) {
      const status = m.id === pausedMessageId ? 'waiting' : m.papel === 'error' ? 'failed' : m.interrompido ? 'stopped' : 'completed';
      participants.set(`autor:${m.autor}:${m.autor === 'Planejar' ? m.motor ?? '' : ''}`, { nome: m.autor, motor: m.motor, status });
    }
    for (const activity of m.subagentes ?? []) {
      updateSubagent(participants, activity, activity.status === 'running' ? m.interrompido ? 'stopped' : 'unconfirmed' : activity.status);
    }
    // Em conversas anteriores ao painel, o Claude já gravava a chamada no histórico de ações.
    if (!m.subagentes) m.ferramentas?.forEach((tool, index) => {
      if (tool.name === 'Agent' || tool.name === 'Task') participants.set(`legado:${m.id}:${index}`, {
        nome: 'Subagente Claude', motor: 'claude', subagente: true, status: 'unconfirmed',
      });
    });
    for (const file of m.arquivos ?? []) files.set(file.caminho, file);
  }
  return { participants, files: [...files.values()] };
}

function updateSubagent(participants: Map<string, Participant>, activity: SubagentActivity, status?: Status) {
  const key = `${activity.motor}:${activity.id}`;
  const previous = participants.get(key);
  if (!previous && !activity.nome && activity.motor === 'claude') return;
  participants.set(key, {
    nome: activity.nome ?? previous?.nome ?? 'Subagente Codex',
    tarefa: activity.tarefa ?? previous?.tarefa,
    motor: activity.motor,
    subagente: true,
    status: status ?? previous?.status ?? 'unconfirmed',
  });
}

export function ProjectChatPanel({ chatId, project, messages, live, motor, modelo, pausedMessageId, motorOf }: {
  chatId: string;
  project: Project;
  messages: Message[];
  live: LiveState | null;
  motor?: EngineName;
  modelo?: string;
  pausedMessageId?: string;
  motorOf: (name: string) => EngineName | undefined;
}) {
  const [branch, setBranch] = useState<string>();
  const [folderError, setFolderError] = useState(false);
  const lastMessage = messages.at(-1)?.id;
  useEffect(() => {
    let current = true;
    void window.agentops.projectBranch(project.id).then((value) => { if (current) setBranch(value); }).catch(() => {});
    return () => { current = false; };
  }, [project.id, lastMessage]);

  const history = useMemo(() => participantHistory(messages, pausedMessageId), [messages, pausedMessageId]);
  const participants = new Map(history.participants);
  if (live) {
    participants.set(`autor:${live.autor}:${live.autor === 'Planejar' ? live.motor ?? '' : ''}`, { nome: live.autor, motor: live.motor, status: 'running' });
    for (const activity of live.subagentes) if (activity) updateSubagent(participants, activity, activity.status);
  }
  const ordered = [...participants.entries()].reverse().sort(([, a], [, b]) =>
    Number(b.status === 'running' || b.status === 'waiting') - Number(a.status === 'running' || a.status === 'waiting'));
  const activeEngine = live?.motor ?? motor;
  const activeModel = live ? live.modelo : modelo;

  return (
    <aside id="project-chat-panel" aria-label="Detalhes da conversa"
      className="w-[clamp(210px,23vw,310px)] shrink-0 overflow-y-auto border-l border-border bg-frame/55 px-3.5 pb-4 text-sm">
      <section className="border-b border-border py-3.5">
        <h2 className="mb-2 font-semibold text-text">Ambiente</h2>
        <div className="space-y-1 text-text-secondary">
          <div className="flex min-h-7 items-center gap-2">
            <Laptop className="size-4 shrink-0 text-text-muted" /> Este computador
          </div>
          <button type="button" title={project.pasta}
            onClick={() => { setFolderError(false); void window.agentops.openTarget(chatId, '.').catch(() => setFolderError(true)); }}
            className="flex w-full min-w-0 items-start gap-2 rounded-md py-1 text-left hover:bg-surface-hover hover:text-text">
            <FolderOpen className="mt-0.5 size-4 shrink-0 text-text-muted" />
            <span className="min-w-0">
              <span className="block truncate">{project.nome}</span>
              <span className="block truncate text-xs text-text-muted">{project.pasta}</span>
            </span>
          </button>
          {folderError && <p role="alert" className="text-xs text-danger-text">Não foi possível abrir a pasta.</p>}
          {branch && <div className="flex min-h-7 items-center gap-2" title={branch}>
            <GitBranch className="size-4 shrink-0 text-text-muted" /><span className="truncate">{branch}</span>
          </div>}
          {activeEngine && <div className="flex min-h-7 items-center gap-2" title={[ENGINE_LABEL[activeEngine], activeModel].filter(Boolean).join(' · ')}>
            <EngineIcon motor={activeEngine} className="size-4" />
            <span className="truncate">{ENGINE_LABEL[activeEngine]}{activeModel && <span className="text-text-muted"> · {activeModel}</span>}</span>
          </div>}
        </div>
      </section>

      <section className="py-3.5">
        <h2 className="mb-2 font-semibold text-text">Agentes</h2>
        {ordered.length ? <ul className="space-y-1">
          {ordered.map(([key, p]) => {
            const engine = p.motor ?? motorOf(p.nome);
            const direct = !p.subagente && (p.nome === 'codex' || p.nome === 'claude') ? p.nome : undefined;
            const name = direct ? ENGINE_LABEL[direct] : p.subagente ? p.nome : agentTitle(p.nome);
            const status = STATUS[p.status];
            const subtitle = [engine && name !== ENGINE_LABEL[engine] && ENGINE_LABEL[engine], p.tarefa].filter(Boolean).join(' · ');
            return <li key={key} className="flex items-start gap-2 rounded-md bg-surface/65 px-2 py-2">
              {p.subagente ? <Bot aria-label="Subagente" className="mt-0.5 size-4 shrink-0 text-text-muted" />
                : direct ? <EngineIcon motor={direct} className="mt-0.5 size-4" /> : <Avatar name={p.nome} size={18} />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-text" title={name}>{name}</div>
                {subtitle && <p className="truncate text-xs text-text-muted" title={subtitle}>{subtitle}</p>}
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-text-secondary">
                  <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', status.color)} />
                  {status.label}
                </span>
              </div>
            </li>;
          })}
        </ul> : <p className="text-xs text-text-muted">Nenhum agente executado nesta conversa.</p>}
      </section>

      {!!history.files.length && <details className="border-t border-border pt-3.5">
        <summary className="cursor-pointer font-semibold text-text">Alterações <span className="text-text-muted">({history.files.length})</span></summary>
        <ul className="mt-2 space-y-1.5">
          {history.files.map((file) => <li key={file.caminho} className="flex items-center gap-2 text-xs text-text-secondary" title={file.caminho}>
            <FileDiff className="size-3.5 shrink-0 text-text-muted" /><span className="truncate">{file.caminho}</span>
          </li>)}
        </ul>
      </details>}
    </aside>
  );
}
