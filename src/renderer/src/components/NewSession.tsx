import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, ChevronDown, Folder, FolderPlus, Loader2, Paperclip, Workflow as WorkflowIcon } from 'lucide-react';
import type { Agent, Chat, ChatTarget, Config, EngineName, Project } from '../../../shared/api';
import { withAttachments } from '../../../shared/attachments';
import { cn, errMsg } from '@/lib/utils';
import { findItem } from '@/lib/folders';
import { ChatIntro } from './ChatView';
import { Avatar } from './ui/avatar';
import { agentTitle } from './ui/face';
import { MenuContent, MenuItem, MenuLabel, MenuRoot, MenuSeparator, MenuTrigger } from './ui/menu';
import { ENGINE_LABEL } from './EngineDot';
import { AccountPicker, ModelPicker, TargetMenu } from './Pickers';
import { useNativeSkills, useSkillMenu } from './SkillMenu';
import { HeaderTab, ViewHeader } from './ViewHeader';
import { AttachmentDraftList, AttachmentPicker, useDraftAttachments } from './ComposerAttachments';

// Nova sessão, como na aba Code do Claude: primeiro a pasta e quem trabalha, depois o pedido.
// A sessão só passa a existir quando o primeiro pedido é enviado.

const LAST_TARGET = 'agentops.sessoes.ultimoAlvo';
const LAST_FOLDER = 'agentops.sessoes.ultimaPasta';

export function NewSession({ projects, chats, config, projectId, fixedAgent, onCreated, onProjectAdded, onProjectChange, headerActions }: {
  projects: Project[];
  chats: Record<string, Chat[]>;
  config: Config | null;
  /** Pasta já escolhida (veio do "+" de uma pasta ou de uma sessão aberta). */
  projectId?: string;
  fixedAgent?: Agent;
  headerActions?: ReactNode;
  onCreated: (c: Chat) => void;
  /** Pasta nova entrou: o app relê a lista de projetos. */
  onProjectAdded: () => Promise<void>;
  /** A pasta escolhida mudou (a barra lateral mostra o envio do repositório só com pasta escolhida). */
  onProjectChange?: (projetoId: string | undefined) => void;
}) {
  // Pastas mais usadas por último primeiro.
  const recent = [...projects].sort((a, b) => last(b) - last(a));
  function last(p: Project) { return chats[p.id]?.[0]?.atualizadoEm ?? p.criadoEm; }

  const [pasta, setPasta] = useState<string | undefined>(
    () => projectId ?? projects.find((p) => p.id === localStorage.getItem(LAST_FOLDER))?.id ?? recent[0]?.id,
  );
  useEffect(() => { if (projectId) setPasta(projectId); }, [projectId]);
  // Os projetos podem chegar depois da tela: cai na última pasta usada.
  useEffect(() => {
    if (pasta && projects.some((p) => p.id === pasta)) return;
    setPasta(projects.find((p) => p.id === localStorage.getItem(LAST_FOLDER))?.id ?? recent[0]?.id);
  }, [projects]); // eslint-disable-line react-hooks/exhaustive-deps
  const project = projects.find((p) => p.id === pasta);
  useEffect(() => { onProjectChange?.(project?.id); }, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [target, setAlvo] = useState<ChatTarget>(() => initialTarget(config));
  const alvo: ChatTarget = fixedAgent ? { tipo: 'agente', nome: fixedAgent.nome, pasta: fixedAgent.origem } : target;
  const [modelo, setModelo] = useState<{ modelo?: string; esforco?: string }>({});
  /** Conta fixa deste chat (vazio = automática). */
  const [conta, setConta] = useState<string>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const attachments = useDraftAttachments(setError, busy);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), [pasta]);

  // A configuração pode chegar depois: troca um alvo que não existe pelo padrão.
  useEffect(() => {
    if (!config || fixedAgent) return;
    // Sem escolha guardada, o padrão é o primeiro agente (a configuração chega depois da tela).
    if (!localStorage.getItem(LAST_TARGET)) { setAlvo(initialTarget(config)); return; }
    const ok = 'motor' in alvo
      || (alvo.tipo === 'agente' && config.agents.some((a) => a.nome === alvo.nome))
      || (alvo.tipo === 'workflow' && config.workflows.some((w) => w.nome === alvo.nome));
    if (!ok) setAlvo(initialTarget(config));
  }, [config, fixedAgent]); // eslint-disable-line react-hooks/exhaustive-deps

  const agent = fixedAgent ?? (alvo.tipo === 'agente' ? findItem(config?.agents, alvo.nome, alvo.pasta) : undefined);
  const workflow = alvo.tipo === 'workflow' ? findItem(config?.workflows, alvo.nome, alvo.pasta) : undefined;
  const motor: EngineName | undefined = 'motor' in alvo ? alvo.motor : agent?.motor;
  const nativas = useNativeSkills();
  // As skills do Claude da máquina só rodam no Claude: no Codex o menu mostra só as do AgentOps.
  const skillMenu = useSkillMenu(config, draft, setDraft, input, agent?.skills, motor === 'codex' ? undefined : nativas);
  const alvoNome = alvo.tipo === 'planejar' ? 'Planejar' : alvo.tipo === 'direto' ? ENGINE_LABEL[alvo.motor] : alvo.tipo === 'agente' ? agentTitle(alvo.nome) : alvo.nome;

  const pickFolder = async () => {
    const dir = await window.agentops.pickFolder('Pasta da sessão');
    if (!dir) return;
    try {
      const p = await window.agentops.addProject(dir);
      await onProjectAdded();
      setPasta(p.id);
      localStorage.setItem(LAST_FOLDER, p.id);
      return p;
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const changeTarget = (t: ChatTarget) => {
    setAlvo(t);
    setModelo({});
    setConta(undefined);
    localStorage.setItem(LAST_TARGET, JSON.stringify(t));
  };

  const start = async () => {
    const texto = draft.trim();
    if ((!texto && !attachments.files.length) || busy) return;
    setBusy(true);
    setError(undefined);
    let chat: Chat | undefined;
    try {
      if (fixedAgent) {
        if (!fixedAgent.origem) throw new Error('Este agente não está numa pasta de agentes.');
        chat = await window.agentops.createAgentChat(fixedAgent.origem, fixedAgent.nome, modelo.modelo, modelo.esforco);
        if (conta) chat = await window.agentops.updateChat(chat.id, { conta });
      } else {
        const proj = project ?? (await pickFolder());
        if (!proj) return;
        localStorage.setItem(LAST_FOLDER, proj.id);
        chat = await window.agentops.createChat(proj.id, alvo, modelo.modelo);
        if (modelo.esforco || conta) chat = await window.agentops.updateChat(chat.id, { ...(modelo.esforco ? { esforco: modelo.esforco } : {}), ...(conta ? { conta } : {}) });
      }
      const paths = await attachments.save(chat.id);
      await window.agentops.send(chat.id, withAttachments(texto || 'Veja os arquivos anexados.', paths));
    } catch (err) {
      if (chat) await window.agentops.deleteChat(chat.id).catch(() => {});
      setError(errMsg(err));
      return;
    } finally {
      setBusy(false);
    }
    onCreated(chat);
  };

  const accountPicker = motor && alvo.tipo !== 'workflow' && <AccountPicker motor={motor} value={conta} onChange={setConta} />;
  const modelPicker = motor && alvo.tipo !== 'workflow' && (
    <ModelPicker variant="pill" motor={motor} value={modelo}
      fallback={agent ? { modelo: agent.modelo, esforco: agent.esforco } : undefined}
      onChange={setModelo}
      onMotorChange={'motor' in alvo ? (m, v) => { changeTarget({ tipo: alvo.tipo, motor: m }); setModelo(v); } : undefined} />
  );
  const pickers = (
    <>{accountPicker}{modelPicker}</>
  );

  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        {fixedAgent && <>
          <HeaderTab title={alvoNome} icon={<Avatar name={fixedAgent.nome} size={18} />} />
          <div className="ml-auto flex shrink-0 items-center gap-0.5">{pickers}{headerActions}</div>
        </>}
      </ViewHeader>
      {fixedAgent && <div className="min-h-0 flex-1 overflow-y-auto px-3">
        <ChatIntro avatar={<Avatar name={fixedAgent.nome} size={88} live follow />} nome={alvoNome} alvo={alvo}
          desc={fixedAgent.instrucoes} skills={fixedAgent.skills} />
      </div>}
      <div className={cn('flex flex-col', fixedAgent ? 'shrink-0 px-1.5 pb-1.5' : 'min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 pb-[12vh]')}>
        <div className={cn('flex w-full flex-col', !fixedAgent && 'fade-up max-w-[680px]')}>
          {!fixedAgent && <h1 className="mb-6 text-center text-[26px] font-semibold leading-8 tracking-tight">O que vamos fazer?</h1>}

          {fixedAgent && error && <p role="alert" className="mb-2 px-2 text-sm text-danger-text">{error}</p>}
          <AttachmentDraftList files={attachments.files} disabled={busy} onRemove={attachments.remove} />
          <div className={cn('relative flex rounded-[24px] border border-white/[0.043] bg-surface transition-colors focus-within:border-text-dim focus-within:bg-surface-raised',
            fixedAgent ? 'items-end gap-2 px-2.5 py-2' : 'flex-col px-3 pb-2 pt-3')} {...attachments.dropHandlers}>
            {attachments.dragging && (
              <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center gap-2 rounded-[24px] border-2 border-dashed border-text-dim bg-canvas/85 text-sm text-text-secondary">
                <Paperclip className="size-4" /> Solte para anexar
              </div>
            )}
            {skillMenu.menu}
            {fixedAgent && <AttachmentPicker disabled={busy} onAdd={(files) => { attachments.add(files); input.current?.focus(); }} />}
            <textarea
              ref={input}
              rows={fixedAgent ? 1 : 3}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                skillMenu.onChange(e);
                const t = e.target;
                t.style.height = 'auto';
                t.style.height = `${Math.min(t.scrollHeight, 280)}px`;
              }}
              onPaste={attachments.onPaste}
              onKeyDown={(e) => {
                if (skillMenu.onKeyDown(e)) return;
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void start();
                }
              }}
              placeholder={fixedAgent ? `Mensagem para ${alvoNome}` : alvo.tipo === 'workflow' ? `Pedido para o workflow ${alvoNome}` : `Pedido para ${alvoNome}`}
              className={cn('max-h-[280px] resize-none bg-transparent px-1 text-md leading-5 text-text outline-none placeholder:text-text-muted',
                fixedAgent ? 'min-h-7 min-w-0 flex-1 py-1' : 'min-h-[60px]')}
            />
            <div className={cn('flex items-center gap-1', !fixedAgent && 'mt-2')}>
              {!fixedAgent && <TargetMenu config={config} value={alvo} onChange={changeTarget} side="bottom" pasta={project?.pasta}>
                <button title="Quem trabalha nesta sessão"
                  className="flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-white/[0.06] pl-1 pr-2.5 text-xs font-medium text-text-secondary hover:bg-white/[0.1] hover:text-text data-[state=open]:bg-white/[0.1]">
                  {alvo.tipo === 'workflow'
                    ? <span className="flex size-5 items-center justify-center"><WorkflowIcon className="size-3.5" /></span>
                    : <Avatar name={'motor' in alvo ? alvo.motor : alvo.nome} size={20} kind={'motor' in alvo ? 'engine' : 'agent'} />}
                  <span className="truncate">{alvoNome}</span>
                  {workflow && <span className="text-text-muted">· {workflow.passos.length} passos</span>}
                  <ChevronDown className="size-3.5 shrink-0 text-text-muted" />
                </button>
              </TargetMenu>}
              {!fixedAgent && <AttachmentPicker disabled={busy} onAdd={(files) => { attachments.add(files); input.current?.focus(); }} />}
              <div className="ml-auto flex items-center gap-1">
                {!fixedAgent && pickers}
                <button title={fixedAgent ? 'Enviar (Enter)' : 'Começar (Enter)'} disabled={(!draft.trim() && !attachments.files.length) || busy} onClick={() => void start()}
                  className={cn('flex shrink-0 items-center justify-center rounded-full bg-white text-canvas transition-opacity disabled:opacity-35', fixedAgent ? 'size-7' : 'size-8')}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" strokeWidth={2.4} />}
                </button>
              </div>
            </div>
          </div>

          {/* Pasta onde a sessão trabalha */}
          {!fixedAgent && <div className="mt-2.5 flex items-center gap-2 px-2">
            <MenuRoot>
              <MenuTrigger asChild>
                <button title={project?.pasta ?? 'Escolher a pasta'}
                  className="flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md px-2 text-xs font-medium text-text-secondary hover:bg-surface hover:text-text data-[state=open]:bg-surface">
                  <Folder className="size-3.5 shrink-0" />
                  <span className="truncate">{project ? project.nome : 'Escolher pasta'}</span>
                  {project && <span className="hidden truncate font-normal text-text-dim sm:inline">{shortPath(project.pasta)}</span>}
                  <ChevronDown className="size-3.5 shrink-0 text-text-muted" />
                </button>
              </MenuTrigger>
              <MenuContent align="start" className="w-[320px]">
                {recent.length > 0 && <MenuLabel>Pastas recentes</MenuLabel>}
                {recent.slice(0, 8).map((p) => (
                  <MenuItem key={p.id} icon={<Folder />} checked={p.id === pasta} hint={tail(shortPath(p.pasta), 30)}
                    onSelect={() => { setPasta(p.id); localStorage.setItem(LAST_FOLDER, p.id); }}>
                    {p.nome}
                  </MenuItem>
                ))}
                {recent.length > 0 && <MenuSeparator />}
                <MenuItem icon={<FolderPlus />} onSelect={() => void pickFolder()}>Escolher outra pasta…</MenuItem>
              </MenuContent>
            </MenuRoot>
          </div>}

          {!fixedAgent && error && <p className="mt-3 px-2 text-sm text-danger-text">{error}</p>}
        </div>
      </div>
    </div>
  );
}

function initialTarget(config: Config | null): ChatTarget {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_TARGET) ?? 'null') as ChatTarget | null;
    if (saved && ('motor' in saved || !config
      || (saved.tipo === 'agente' && config.agents.some((a) => a.nome === saved.nome))
      || (saved.tipo === 'workflow' && config.workflows.some((w) => w.nome === saved.nome)))) return saved;
  } catch { /* valor velho */ }
  const first = config?.agents[0];
  return first ? { tipo: 'agente', nome: first.nome, ...(first.origem ? { pasta: first.origem } : {}) } : { tipo: 'direto', motor: 'claude' };
}

/** C:\Users\voce\GitHub\AgentOps → ~\GitHub\AgentOps */
function shortPath(p: string): string {
  return p.replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~').replace(/^\/(Users|home)\/[^/]+/, '~');
}

function tail(s: string, n: number): string {
  return s.length > n ? `…${s.slice(-(n - 1))}` : s;
}
