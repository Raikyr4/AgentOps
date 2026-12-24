import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Activity, ArrowDownToLine, Bot, CalendarClock, CircleArrowUp, CircleCheck, CircleDashed, CircleHelp, CircleX, FlaskConical, FolderOpen, FolderPlus, Folders, Gauge, GitBranch, Globe, ExternalLink, Star, GitCompareArrows, KeyRound, Loader2, MoreHorizontal, Plus, RefreshCw, Search, Server, Settings2, Sparkles, Store, Trash2, TriangleAlert, Upload, Users, Workflow as WorkflowIcon, X } from 'lucide-react';
import type { Agent, AgentFolderInfo, AppUpdateInfo, BrowserTab, Chat, ClientEnvironment, ClientsView, Config, LogsHomeData, MessageHit, Project, RepoStatus, Schedule, ScheduleRun, SonarOverview, SonarProjectSummary } from '../../../shared/api';
import { describeRule } from '../../../shared/schedule-rule';
import { cn } from '@/lib/utils';
import { Avatar, Tag } from './ui/avatar';
import { agentTitle, type FaceState } from './ui/face';
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from './ui/menu';
import { ENGINE_LABEL } from './EngineDot';
import { UsageRings } from './UsageRings';
import { GroupMenu, SessionList, useGroupBy } from './Sessions';
import { FolderGroups, type FolderActions } from './FolderGroups';
import { samePath } from '@/lib/folders';
import { RunIcon, when } from './ScheduleForm';
import { ago, DETECTOR_AVATAR, DetectorIcon, shortType, whereLabel } from './logs/common';
import { ErrorIcon } from './icons/IconPicker';
import { useBrowser } from '@/lib/browser';
import { hostOf, isBlank } from '../../../shared/browser';
import { tabTitle } from './browser/BrowserPane';
import { HubList } from './hub/HubList';

export type Tab = 'projetos' | 'agentes' | 'skills' | 'workflows' | 'agenda' | 'logs' | 'ambientes' | 'qualidade' | 'navegador';

export interface Selection {
  tab: Tab;
  projectId?: string;
  chatId?: string;
  /** Tela de nova sessão (com a pasta já escolhida, se veio de uma). */
  novo?: boolean;
  /** Arquivo do agente selecionado, ou 'novo'. */
  agentFile?: string;
  agentName?: string;
  /** Pasta do agente selecionado (o mesmo nome pode existir em duas pastas). */
  agentPasta?: string;
  /** Pasta sugerida para um agente, skill ou workflow novo (o + de um grupo). */
  pasta?: string;
  workflowFile?: string;
  /** SKILL.md da skill selecionada, ou 'novo'. */
  skillFile?: string;
  /** Agendamento selecionado, ou 'novo'. */
  scheduleId?: string;
  /** Logs: 'config' (Kibana) ou 's:<assinatura>'. */
  logKey?: string;
  /** Ambiente (id da tela de Clientes) que filtra a tabela da aba Ambientes. */
  ambiente?: string;
  /** Erros de um ambiente (nome nos logs), aberto a partir da tabela. */
  ambienteErros?: string;
  /** Qualidade: 'config' (SonarQube) ou a chave do projeto no Sonar. */
  sonarKey?: string;
  /** Subaba Hub das abas Agentes e Skills: 'inicio', 'meus', 'p:<produto>' ou 'a:<id>'. Sem valor: as pastas. */
  hubKey?: string;
}

export function chatSelection({ chatId, projetoId, alvo }: Pick<MessageHit, 'chatId' | 'projetoId' | 'alvo'>): Selection {
  return !projetoId && alvo.tipo === 'agente'
    ? { tab: 'agentes', agentName: alvo.nome, agentPasta: alvo.pasta, chatId }
    : { tab: 'projetos', projectId: projetoId, chatId };
}

interface Props {
  sel: Selection;
  onSelect: (s: Selection) => void;
  folders: AgentFolderInfo[];
  folderActions: FolderActions;
  /** Adicionar uma pasta à lista (escolher no disco ou clonar). */
  onAddFolder: () => void;
  /** Criar numa pasta o time pronto de análise de chamados (skills, agentes e workflows). */
  onSupportTeam?: () => void;
  config: Config | null;
  configError?: string;
  projects: Project[];
  chats: Record<string, Chat[]>;
  schedules: Schedule[];
  lastRuns: Record<string, ScheduleRun>;
  logs: LogsHomeData | null;
  clientes: ClientsView | null;
  sonar: SonarOverview | null;
  running: Set<string>;
  unread: Set<string>;
  failed: Set<string>;
  /** Rodapé da conversa: Carregar e Enviar da pasta do projeto aberto. */
  checking: boolean;
  loadError?: string;
  helpOpen: boolean;
  onHelp: () => void;
  onAccounts: () => void;
  onAddProject: () => void;
  onNewSession: (projetoId?: string) => void;
  onUpdateChat: (c: Chat, patch: { titulo?: string; fixado?: boolean }) => void;
  onDeleteChat: (c: Chat) => void;
  onRemoveProject: (p: Project) => void;
  onDeleteAgent: (a: Agent) => void;
  /** Abrir a conversa de um agente que está usando o navegador. */
  onOpenChat: (chatId: string) => void;
  /** Hub do time: publicar (agente ou skill, já escolhido se vier), servidor e nova pasta de produto. */
  onHubPublish: (tipo: 'agente' | 'skill', arquivo?: string) => void;
  onHubNewProduct: () => void;
  onHubServer: () => void;
}

const isMac = navigator.userAgent.includes('Mac');

const PANEL_TITLE: Record<Tab, string> = { projetos: 'Projetos', agentes: 'Agentes', skills: 'Skills', workflows: 'Workflows', agenda: 'Agenda', logs: 'Logs', ambientes: 'Ambientes', qualidade: 'Qualidade', navegador: 'Navegador' };

/**
 * Moldura do app: trilho de ícones sobre o fundo escuro e, ao lado, um
 * cartão arredondado que junta a lista da seção e o conteúdo (que entra como children).
 */
export function Sidebar({ children, ...p }: Props & { children: ReactNode }) {
  return (
    <>
      <Rail {...p} />
      <div className="relative flex min-w-0 flex-1">
        <div aria-hidden className="pointer-events-none absolute bottom-1 left-0 right-1 top-[37px] rounded-[14px] border border-border bg-canvas" />
        <div className={p.helpOpen ? 'hidden' : 'contents'}><ListPanel {...p} /></div>
        {children}
      </div>
    </>
  );
}

function Rail(p: Props) {
  const { sel, onSelect } = p;
  const navegador = useBrowser();
  const switchTab = (tab: Tab) => {
    if (tab === sel.tab) {
      if (p.helpOpen) p.onHelp();
      return;
    }
    onSelect({ tab });
  };
  // O foco do app vem primeiro (agentes, workflows, agenda); as conversas por projeto vêm depois.
  const items: { id: Tab; icon: ReactNode; count?: number; dot?: boolean }[] = [
    { id: 'agentes', icon: <Bot />, count: p.config?.agents.length },
    { id: 'skills', icon: <Sparkles />, count: p.config?.skills.length },
    { id: 'workflows', icon: <WorkflowIcon />, count: p.config?.workflows.length },
    { id: 'agenda', icon: <CalendarClock />, count: p.schedules.length },
    { id: 'projetos', icon: <Folders /> },
    { id: 'logs', icon: <Activity />, count: p.logs?.achados.filter((a) => a.status === 'novo').length },
    { id: 'ambientes', icon: <Server />, count: p.clientes?.ambientes.length },
    { id: 'qualidade', icon: <Gauge />, count: p.sonar?.projetos.length },
    { id: 'navegador', icon: <Globe />, count: navegador?.abas.length, dot: !!navegador?.agentes.length },
  ];
  return (
    <nav className={cn('flex w-[52px] shrink-0 flex-col items-center gap-1.5 pb-2', isMac ? 'pt-[42px]' : 'pt-0')}>
      {!isMac && <div className="drag -mb-1.5 flex h-[42px] w-full shrink-0 items-center justify-center pb-1"><AgentOpsMark size={20} /></div>}
      {items.map((it) => (
        <RailButton key={it.id} title={it.dot ? `${PANEL_TITLE[it.id]} · um agente está usando` : PANEL_TITLE[it.id]} active={!p.helpOpen && sel.tab === it.id} onClick={() => switchTab(it.id)}>
          {it.icon}
          {it.dot && <span aria-hidden className="pulse absolute right-1.5 top-1.5 size-2 rounded-full bg-accent-text ring-2 ring-frame" />}
        </RailButton>
      ))}
      <div className="mt-auto flex flex-col items-center gap-1.5">
        <UsageRings onOpen={p.onAccounts} />
        <div className="my-1 h-px w-5 bg-border-strong" />
        <RailButton title="Ajuda" active={p.helpOpen} onClick={p.onHelp}><CircleHelp /></RailButton>
        <RailButton title="Contas do Claude Code e do Codex" onClick={p.onAccounts}><KeyRound /></RailButton>
      </div>
    </nav>
  );
}

function RailButton({ children, title, active, onClick }: { children: ReactNode; title: string; active?: boolean; onClick: () => void }) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={cn(
        'relative flex size-9 items-center justify-center rounded-xl transition-colors [&_svg]:size-[18px]',
        active ? 'bg-surface-hover text-text' : 'text-text-muted hover:bg-white/[0.04] hover:text-text',
      )}
    >
      {children}
    </button>
  );
}

function ListPanel(p: Props) {
  const { sel, onSelect } = p;
  const [query, setQuery] = useState('');
  const [groupBy, setGroupBy] = useGroupBy();
  const q = query.trim().toLowerCase();
  // Voltar à subaba Hub reabre onde a pessoa estava (um lugar para Agentes, outro para Skills).
  const [ultimoHub, setUltimoHub] = useState<Partial<Record<'agentes' | 'skills', string>>>({});
  useEffect(() => {
    if ((sel.tab === 'agentes' || sel.tab === 'skills') && sel.hubKey) setUltimoHub((m) => ({ ...m, [sel.tab]: sel.hubKey }));
  }, [sel.tab, sel.hubKey]);
  // Envio e "Carregar" só na conversa, quando a pasta do projeto tem agentes (.agentops/) e é um repositório Git.
  const projeto = sel.tab === 'projetos' ? p.projects.find((x) => x.id === sel.projectId) : undefined;
  const pastaDoProjeto = projeto ? p.folders.find((f) => samePath(f.pasta, projeto.pasta)) : undefined;
  const projetoAberto = pastaDoProjeto && p.folderActions.statuses[pastaDoProjeto.pasta] ? pastaDoProjeto : undefined;
  const grupo = { folders: p.folders, query: q, ...p.folderActions };
  const match = (...xs: (string | undefined)[]) => !q || xs.some((x) => x?.toLowerCase().includes(q));
  const sessionProps = {
    projects: p.projects, chats: p.chats, config: p.config, query, groupBy,
    activeChatId: sel.novo ? undefined : sel.chatId,
    running: p.running, unread: p.unread, failed: p.failed,
    onNewSession: p.onNewSession, onUpdate: p.onUpdateChat, onDelete: p.onDeleteChat, onRemoveProject: p.onRemoveProject,
  };

  const noHub = (sel.tab === 'agentes' || sel.tab === 'skills') && !!sel.hubKey;
  const hubTipo = sel.tab === 'skills' ? 'skill' : 'agente';
  const onPlus = () => {
    if (sel.tab === 'projetos') p.onNewSession(sel.projectId);
    else if (noHub) p.onHubPublish(hubTipo);
    else if (sel.tab === 'agentes') onSelect({ tab: 'agentes', agentFile: 'novo' });
    else if (sel.tab === 'skills') onSelect({ tab: 'skills', skillFile: 'novo' });
    else if (sel.tab === 'agenda') onSelect({ tab: 'agenda', scheduleId: 'novo' });
    else if (sel.tab === 'logs' || sel.tab === 'ambientes') onSelect({ tab: 'logs', logKey: 'config' });
    else if (sel.tab === 'qualidade') onSelect({ tab: 'qualidade', sonarKey: 'config' });
    else if (sel.tab === 'navegador') void window.agentops.browserNewTab();
    else onSelect({ tab: 'workflows', workflowFile: 'novo' });
  };

  return (
    <aside className="relative z-[1] flex w-[280px] shrink-0 flex-col pb-[5px]">
      {/* Divisória entre a lista e o conteúdo, só dentro do cartão */}
      <span aria-hidden className="absolute bottom-[5px] right-0 top-[38px] w-px bg-border" />
      {/* Faixa de cima, fora do cartão: título da seção (também arrasta a janela) */}
      <div className={cn('drag flex h-[var(--titlebar)] shrink-0 items-center gap-2 pr-3 pt-0.5', isMac ? 'pl-[34px]' : 'pl-3')}>
        <span className="text-[13px] font-semibold leading-[18px] text-text-secondary">{PANEL_TITLE[sel.tab]}</span>
      </div>

      {/* Busca + novo */}
      <div className="flex h-[53px] shrink-0 items-center gap-1 px-2">
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-surface pl-3 pr-1.5 focus-within:ring-1 focus-within:ring-border-strong">
          <Search className="size-4 shrink-0 text-text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="Buscar"
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-text-muted"
          />
          {query && (
            <button onClick={() => setQuery('')} className="flex size-5 items-center justify-center rounded-full text-text-muted hover:text-text"><X className="size-3.5" /></button>
          )}
        </div>
        {sel.tab === 'projetos' && <GroupMenu value={groupBy} onChange={setGroupBy} />}
        <button
          onClick={onPlus}
          title={sel.tab === 'projetos' ? 'Nova sessão (Ctrl+N)' : noHub ? 'Publicar no hub' : sel.tab === 'agentes' ? 'Novo agente' : sel.tab === 'skills' ? 'Nova skill' : sel.tab === 'agenda' ? 'Novo agendamento' : sel.tab === 'logs' || sel.tab === 'ambientes' ? 'Configurar Kibana' : sel.tab === 'qualidade' ? 'Configurar SonarQube' : sel.tab === 'navegador' ? 'Nova aba (Ctrl+T)' : 'Novo workflow'}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-light text-light-fg transition-colors hover:bg-white"
        >
          {sel.tab === 'logs' || sel.tab === 'ambientes' || sel.tab === 'qualidade' ? <Settings2 className="size-[17px]" /> : noHub ? <Upload className="size-[16px]" strokeWidth={2.2} /> : <Plus className="size-[18px]" strokeWidth={2.2} />}
        </button>
      </div>
      {(sel.tab === 'agentes' || sel.tab === 'skills') && (
        <HubSubtabs hub={noHub} onSelect={(hub) => {
          const tab = sel.tab as 'agentes' | 'skills';
          onSelect(hub ? { tab, hubKey: ultimoHub[tab] || 'inicio' } : { tab });
        }} />
      )}

      {/* Lista */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3 pt-2">
        {sel.tab === 'projetos' && (
          <SessionList {...sessionProps} onOpen={(c) => onSelect(chatSelection({ ...c, chatId: c.id }))} />
        )}

        {noHub && <HubList tipo={hubTipo} sel={sel} onSelect={onSelect} match={match} onNewProduct={p.onHubNewProduct} onServer={p.onHubServer} />}

        {((sel.tab === 'agentes' || sel.tab === 'skills') && !noHub || sel.tab === 'workflows') && !p.folders.length && (
          <NoFolders onAdd={p.onAddFolder} onNew={() => onPlus()} what={sel.tab} />
        )}

        {sel.tab === 'agentes' && !noHub && (
          <>
            <ConfigNotice error={p.configError} config={p.config} />
            <FolderGroups {...grupo} empty="Nenhum agente" items={p.config?.agents.filter((a) => match(a.nome, a.titulo, a.instrucoes)) ?? []} row={(a) => (
              <ListRow
                key={a.arquivo}
                active={sel.agentFile === a.arquivo || (!sel.agentFile && sel.agentName === a.nome && (!sel.agentPasta || samePath(sel.agentPasta, a.origem)))}
                onClick={() => onSelect({ tab: 'agentes', agentName: a.nome, agentPasta: a.origem })}
                avatar={<Avatar name={a.nome} size={46} />}
                title={a.titulo ?? a.nome}
                tag={ENGINE_LABEL[a.motor]}
                menu={<>
                  <MenuItem icon={<Settings2 />} onSelect={() => onSelect({ tab: 'agentes', agentName: a.nome, agentPasta: a.origem, agentFile: a.arquivo })}>Configurar</MenuItem>
                  <MenuItem icon={<Upload />} onSelect={() => p.onHubPublish('agente', a.arquivo)}>Publicar no hub</MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={<Trash2 />} danger onSelect={() => p.onDeleteAgent(a)}>Apagar agente</MenuItem>
                </>}
                preview={a.instrucoes.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '') || 'Sem instruções'}
              />
            )} />
          </>
        )}

        {sel.tab === 'skills' && !noHub && (
          <>
            <ConfigNotice error={p.configError} config={p.config} />
            <FolderGroups {...grupo} empty="Nenhuma skill" items={p.config?.skills.filter((k) => match(k.nome, k.descricao, k.grupo)) ?? []} row={(k) => (
              <ListRow
                key={k.arquivo}
                active={sel.skillFile === k.arquivo}
                onClick={() => onSelect({ tab: 'skills', skillFile: k.arquivo })}
                avatar={<SkillAvatar />}
                title={k.nome}
                tag={k.grupo ?? k.plugin}
                menu={<MenuItem icon={<Upload />} onSelect={() => p.onHubPublish('skill', k.arquivo)}>Publicar no hub</MenuItem>}
                preview={k.descricao || k.conteudo.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '') || 'Sem conteúdo'}
              />
            )} />
          </>
        )}

        {sel.tab === 'workflows' && (
          <>
            <ConfigNotice error={p.configError} config={p.config} />
            <FolderGroups {...grupo} empty="Nenhum workflow" items={p.config?.workflows.filter((w) => match(w.nome, ...w.passos.map((x) => x.agente))) ?? []} row={(w) => (
              <ListRow
                key={w.arquivo}
                active={sel.workflowFile === w.arquivo}
                onClick={() => onSelect({ tab: 'workflows', workflowFile: w.arquivo })}
                avatar={<StepsAvatar names={w.passos.map((x) => x.agente)} />}
                title={w.nome}
                tag={`${w.passos.length} ${w.passos.length === 1 ? 'passo' : 'passos'}`}
                preview={w.descricao || w.passos.map((x) => agentTitle(x.agente)).join(' → ') || 'Sem passos'}
              />
            )} />
          </>
        )}
        {((sel.tab === 'agentes' || sel.tab === 'skills') && !noHub || sel.tab === 'workflows') && p.folders.length > 0 && !q && (
          <>
            <button onClick={p.onAddFolder} className="mt-1 flex h-7 w-full items-center gap-1.5 rounded-md pl-2 text-xs text-text-dim hover:text-text">
              <FolderPlus className="size-3.5" /> Adicionar pasta
            </button>
            {p.onSupportTeam && sel.tab !== 'skills' && (
              <button onClick={p.onSupportTeam} title="Skills, agentes e workflows prontos para analisar chamados (Zendesk, logs, código e SQL)"
                className="flex h-7 w-full items-center gap-1.5 rounded-md pl-2 text-xs text-text-dim hover:text-text">
                <Users className="size-3.5" /> Montar o time de suporte
              </button>
            )}
          </>
        )}
        {sel.tab === 'agenda' && (
          <>
            {!p.schedules.length && <Empty>Nenhum agendamento. Use o + para fazer um agente rodar sozinho em horários escolhidos.</Empty>}
            {p.schedules.filter((s) => match(s.nome, s.mensagem, 'nome' in s.alvo ? s.alvo.nome : undefined)).map((s) => {
              const ultima = p.lastRuns[s.id];
              return (
                <ListRow
                  key={s.id}
                  active={sel.scheduleId === s.id}
                  onClick={() => onSelect({ tab: 'agenda', scheduleId: s.id })}
                  avatar={<ScheduleAvatar s={s} last={ultima} />}
                  busy={ultima?.status === 'rodando'}
                  title={s.nome}
                  tag={s.ativo ? undefined : 'desligado'}
                  time={s.ativo ? when(s.proximaEm) : undefined}
                  preview={describeRule(s.regra)}
                />
              );
            })}
          </>
        )}
        {sel.tab === 'logs' && <LogsList {...p} match={match} />}
        {sel.tab === 'ambientes' && <EnvironmentsList view={p.clientes} sel={sel} onSelect={onSelect} match={match} />}
        {sel.tab === 'qualidade' && <QualityList data={p.sonar} sel={sel} onSelect={onSelect} match={match} />}
        {sel.tab === 'navegador' && <BrowserList onOpenChat={p.onOpenChat} match={match} />}
        {q && sel.tab !== 'projetos' && <p className="px-2 pt-3 text-xs text-text-dim">Filtrando por “{query}”</p>}
      </div>

      {projetoAberto ? <RepoFooter {...p} pasta={projetoAberto.pasta} nome={projetoAberto.nome} /> : <AppUpdateNotice running={p.running.size} framed />}
    </aside>
  );
}

/** Subabas das abas Agentes e Skills: as pastas desta máquina ou o hub do time. */
function HubSubtabs({ hub, onSelect }: { hub: boolean; onSelect: (hub: boolean) => void }) {
  const opcoes: [boolean, string, ReactNode][] = [[false, 'Minhas pastas', <Folders key="p" />], [true, 'Hub do time', <Store key="h" />]];
  return (
    <div className="mx-2 mb-1 flex h-8 shrink-0 items-center rounded-full bg-surface p-0.5" role="tablist">
      {opcoes.map(([v, rotulo, icon]) => (
        <button key={rotulo} role="tab" aria-selected={hub === v} onClick={() => hub !== v && onSelect(v)}
          className={cn('flex h-7 flex-1 items-center justify-center gap-1.5 rounded-full text-xs font-medium transition-colors [&_svg]:size-3.5',
            hub === v ? 'bg-surface-hover text-text shadow-sm' : 'text-text-muted hover:text-text')}>
          {icon}{rotulo}
        </button>
      ))}
    </div>
  );
}

export function ListRow({ active, onClick, avatar, busy, title, tag, tagClassName, time, preview, menu }: {
  active?: boolean; onClick: () => void; avatar: ReactNode; busy?: boolean; title: string; tag?: string; tagClassName?: string; time?: string; preview?: string; menu?: ReactNode;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick()}
      className={cn('group relative flex h-[62px] items-center gap-2 rounded-md p-2 transition-colors', active ? 'bg-surface' : 'hover:bg-white/[0.03]')}
    >
      <span className="relative shrink-0">
        {avatar}
        {busy && (
          <span className="absolute -bottom-0.5 -right-0.5 flex size-[18px] items-center justify-center rounded-full bg-canvas">
            <Loader2 className="size-3.5 animate-spin text-accent-text" />
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex h-5 min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-[5px]">
            <strong className="truncate text-md font-medium leading-5">{title}</strong>
            {tag && <Tag className={cn('max-w-[96px] truncate', tagClassName)}>{tag}</Tag>}
          </span>
          {time && <span className={cn('ml-auto shrink-0 text-xs font-medium text-text-faint', menu && 'group-hover:invisible')}>{time}</span>}
        </span>
        <span className="truncate text-sm font-medium text-text-muted">{preview}</span>
      </span>
      {menu && (
        <MenuRoot>
          <MenuTrigger asChild>
            <button onClick={(e) => e.stopPropagation()} title="Opções"
              className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-md text-text-muted opacity-0 hover:bg-surface-hover hover:text-text group-hover:opacity-100 data-[state=open]:opacity-100">
              <MoreHorizontal className="size-4" />
            </button>
          </MenuTrigger>
          <MenuContent align="end">{menu}</MenuContent>
        </MenuRoot>
      )}
    </div>
  );
}

function LogsList(p: Props & { match: (...xs: (string | undefined)[]) => boolean }) {
  const { sel, onSelect, logs, match } = p;
  const abertos = logs?.achados.filter((a) => a.assinatura && (a.status === 'novo' || a.status === 'visto' || a.status === 'triado')) ?? [];
  const comAchado = new Set(abertos.map((a) => a.assinatura));
  const outros = logs?.assinaturas.filter((s) => !comAchado.has(s.id)).slice(0, 40) ?? [];
  // contador com a cor mais forte quanto mais o erro aparece (uma cor só, escala logarítmica)
  const maxN = Math.max(1, ...outros.map((s) => s.n));
  const intensidade = (n: number) => Math.log1p(n) / Math.log1p(maxN);
  const estado = logs?.estado;
  return (
    <>
      <ListRow
        active={!sel.logKey}
        onClick={() => onSelect({ tab: 'logs' })}
        avatar={<span className="flex size-[46px] items-center justify-center rounded-full bg-surface text-text-muted [&_svg]:size-5"><Activity /></span>}
        busy={estado?.coletando}
        title="Painel"
        time={estado?.ultima?.fim ? ago(estado.ultima.fim) : undefined}
        preview={!estado ? 'Carregando...' : !estado.configurado ? 'Conecte o Kibana' : estado.coletando ? (estado.progresso ?? 'Coletando...') : `${logs!.kpis.ocorrencias.toLocaleString('pt-BR')} erros · ${logs!.kpis.assinaturas} tipos · ${logs!.periodo.rotulo}`}
      />
      {abertos.length > 0 && <ListHeading>Achados</ListHeading>}
      {abertos.filter((a) => match(a.titulo)).map((a) => {
        const s = logs!.assinaturas.find((x) => x.id === a.assinatura);
        return (
          <ListRow
            key={a.chave}
            active={sel.logKey === `s:${a.assinatura}`}
            onClick={() => onSelect({ tab: 'logs', logKey: `s:${a.assinatura}` })}
            avatar={<span className={cn('flex size-[46px] items-center justify-center rounded-full [&_svg]:size-5', DETECTOR_AVATAR[a.detector])}><DetectorIcon detector={a.detector} /></span>}
            title={s ? shortType(s.tipo) : a.titulo.replace(/^[^:]+:\s*/, '')}
            tag={a.status === 'novo' ? 'novo' : undefined}
            time={s ? ago(s.ultimaHora) : ago(a.atualizadoEm)}
            preview={s ? whereLabel(s.frames, s.mensagem) : a.titulo}
          />
        );
      })}
      {outros.length > 0 && <ListHeading>Erros</ListHeading>}
      {outros.filter((s) => match(s.tipo, s.mensagem, s.frames[0]?.metodo)).map((s) => (
        <ListRow
          key={s.id}
          active={sel.logKey === `s:${s.id}`}
          onClick={() => onSelect({ tab: 'logs', logKey: `s:${s.id}` })}
          avatar={(() => {
            const k = intensidade(s.n);
            return (
              <span className="relative flex size-[46px] items-center justify-center rounded-full"
                style={{ background: `color-mix(in srgb, var(--accent) ${Math.round(8 + k * 30)}%, var(--surface))` }}>
                <ErrorIcon assinatura={s.id} tipo={s.tipo} categoria={s.categoria} severidade={s.severidade ?? 'media'} className="size-5" />
                <span className="absolute -bottom-0.5 -right-1 rounded-full border border-sidebar bg-surface px-1 text-[10px] font-semibold leading-4 tabular-nums text-text">
                  {s.n > 999 ? `${Math.round(s.n / 100) / 10}k` : s.n}
                </span>
              </span>
            );
          })()}
          title={shortType(s.tipo)}
          time={ago(s.ultimaHora)}
          preview={whereLabel(s.frames, s.mensagem)}
        />
      ))}
    </>
  );
}

export function ListHeading({ children }: { children: ReactNode }) {
  return <p className="px-2 pb-1 pt-3 text-xs font-medium text-text-dim">{children}</p>;
}

/** Ambientes da tela de Clientes, agrupados pelo tipo do cadastro: clicar filtra a tabela. */
function EnvironmentsList({ view, sel, onSelect, match }: {
  view: ClientsView | null; sel: Selection; onSelect: (s: Selection) => void; match: (...xs: (string | undefined)[]) => boolean;
}) {
  if (!view) return <div className="flex justify-center py-8"><Loader2 className="size-4 animate-spin text-text-muted" /></div>;
  if (!view.ambientes.length) return <Empty>Nenhum ambiente ainda. Clique em "Ler do Kibana" ou importe um cadastro.</Empty>;
  const lista = view.ambientes.filter((a) => match(a.id, a.nome, a.rotulo, a.tipo, a.versoes[0]?.versao, ...a.nomes, ...a.servidores.map((x) => x.host)));
  const grupos = new Map<string, ClientEnvironment[]>();
  const ordem = view.tipos.length ? [...view.tipos, 'Sem cadastro'] : ['Produção', 'Homologação'];
  for (const a of lista) {
    const g = view.tipos.length ? a.tipo ?? 'Sem cadastro' : a.homologacao ? 'Homologação' : 'Produção';
    grupos.set(g, [...(grupos.get(g) ?? []), a]);
  }
  const todos = !sel.ambiente && !sel.ambienteErros;
  return (
    <>
      <ListRow
        active={todos}
        onClick={() => onSelect({ tab: 'ambientes' })}
        avatar={<span className="flex size-[46px] shrink-0 items-center justify-center rounded-full text-accent-text" style={tinta('--accent', 16)}><Users className="size-5" /></span>}
        title="Todos os clientes"
        preview={`${view.clientes.length.toLocaleString('pt-BR')} clientes · ${view.ambientes.length} ambientes`}
      />
      {[...grupos].sort((a, b) => ordem.indexOf(a[0]) - ordem.indexOf(b[0])).map(([grupo, itens]) => (
        <div key={grupo}>
          <ListHeading>{grupo} · {itens.length}</ListHeading>
          {itens.map((a) => (
            <ListRow
              key={a.id}
              active={sel.ambiente === a.id || (!!sel.ambienteErros && a.nomes.includes(sel.ambienteErros))}
              onClick={() => onSelect({ tab: 'ambientes', ambiente: a.id })}
              avatar={<EnvAvatar env={a} />}
              title={a.rotulo}
              tag={a.versoes[0]?.versao}
              tagClassName={cn('font-mono', view.linhas.length > 1 && a.versoes[0]?.linha === view.linhas[0] && 'bg-accent/15 text-accent-text')}
              time={a.ultima ? ago(a.ultima) : undefined}
              preview={[`${a.clientes} cliente(s)`, `${a.erros.toLocaleString('pt-BR')} erros`,
                a.status === 'divergente' ? 'deploy dividido' : a.status === 'sem-atividade' ? 'sem atividade' : a.status === 'sem-log' ? 'sem logs' : ''].filter(Boolean).join(' · ')}
            />
          ))}
        </div>
      ))}
    </>
  );
}

/** Fundo do avatar: a cor do token misturada à superfície, com um anel do mesmo tom. */
function tinta(token: string, pct: number): CSSProperties {
  return {
    background: `color-mix(in srgb, var(${token}) ${pct}%, var(--surface))`,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, var(${token}) ${pct + 14}%, transparent)`,
  };
}

/** Avatar do ambiente pela situação: em dia (verde), deploy dividido (laranja), homologação (roxo), sem logs (cinza). */
function EnvAvatar({ env }: { env: ClientEnvironment }) {
  const apagado = env.status === 'sem-log' || env.status === 'sem-atividade';
  const [token, tom] = apagado ? [undefined, 'text-text-muted']
    : env.status === 'divergente' ? ['--warning', 'text-warning']
    : env.homologacao ? ['--accent', 'text-accent-text']
    : ['--success', 'text-success'];
  return (
    <span style={token ? tinta(token, 15) : undefined}
      className={cn('relative flex size-[46px] shrink-0 items-center justify-center rounded-full text-sm font-semibold uppercase', tom,
        apagado && 'bg-surface opacity-50')}>
      {env.homologacao ? <FlaskConical className="size-5" /> : env.id.replace(/[^a-z0-9]/gi, '').slice(0, 3) || '?'}
      {env.status === 'divergente' && (
        <span title="Servidores em versões diferentes" className="absolute -bottom-0.5 -right-0.5 flex size-[18px] items-center justify-center rounded-full bg-canvas">
          <GitCompareArrows className="size-3.5 text-warning" />
        </span>
      )}
    </span>
  );
}

/** Projetos do SonarQube: o avatar diz o quality gate; a etiqueta, a cobertura. */
function QualityList({ data, sel, onSelect, match }: {
  data: SonarOverview | null; sel: Selection; onSelect: (s: Selection) => void; match: (...xs: (string | undefined)[]) => boolean;
}) {
  if (!data) return <div className="flex justify-center py-8"><Loader2 className="size-4 animate-spin text-text-muted" /></div>;
  if (!data.configurado) return <Empty>Conecte o SonarQube no botão de engrenagem acima.</Empty>;
  if (!data.projetos.length) return <Empty>Nenhum projeto do SonarQube escolhido ainda.</Empty>;
  const lista = data.projetos.filter((x) => match(x.nome, x.chave, x.pasta));
  return (
    <>
      <ListRow
        active={!sel.sonarKey}
        onClick={() => onSelect({ tab: 'qualidade' })}
        avatar={<span className="flex size-[46px] shrink-0 items-center justify-center rounded-full text-accent-text" style={tinta('--accent', 16)}><Gauge className="size-5" /></span>}
        title="Visão geral"
        preview={`${data.projetos.length} projeto(s) · ${data.projetos.filter((x) => x.gate === 'ERROR').length} reprovado(s)`}
      />
      <ListHeading>Projetos · {lista.length}</ListHeading>
      {lista.map((x) => {
        const m = x.medidas;
        const gate = x.erro ? 'falha' : x.gate;
        return (
          <ListRow
            key={x.chave}
            active={sel.sonarKey === x.chave}
            onClick={() => onSelect({ tab: 'qualidade', sonarKey: x.chave })}
            avatar={<GateAvatar gate={gate} />}
            title={x.nome}
            tag={m.coverage !== undefined ? `${Math.round(m.coverage)}%` : undefined}
            tagClassName={cn('tabular-nums', m.coverage !== undefined && (m.coverage >= 80 ? 'bg-success/15 text-success' : m.coverage >= 50 ? 'bg-warning/12 text-warning' : 'bg-danger/15 text-danger-text'))}
            time={x.analise ? ago(x.analise) : undefined}
            preview={x.erro ? 'falhou ao sincronizar' : !x.analise ? 'sem análise' : [`${(m.bugs ?? 0) + (m.vulnerabilities ?? 0)} bugs/vuln.`, x.risco ? `${x.risco} em risco` : '', x.hotspots ? `${x.hotspots} hotspots` : ''].filter(Boolean).join(' · ')}
          />
        );
      })}
    </>
  );
}

/** Navegador: agentes usando agora, abas abertas e favoritos. */
function BrowserList({ onOpenChat, match }: { onOpenChat: (chatId: string) => void; match: (...xs: (string | undefined)[]) => boolean }) {
  const estado = useBrowser();
  if (!estado) return <div className="flex justify-center py-8"><Loader2 className="size-4 animate-spin text-text-muted" /></div>;
  const abas = estado.abas.filter((t) => match(t.titulo, t.url));
  const favoritos = estado.favoritos.filter((f) => match(f.titulo, f.url));
  const ativa = estado.abas.find((t) => t.id === estado.ativa);
  // Favorito: na aba em branco, senão numa aba nova (não troca a página que está aberta).
  const abrir = (url: string) => void (ativa && isBlank(ativa.url) ? window.agentops.browserNavigate(ativa.id, url) : window.agentops.browserNewTab(url));
  const usandoAba = new Map(estado.agentes.filter((a) => a.abaId !== undefined).map((a) => [a.abaId!, a.agente]));
  return (
    <>
      {estado.agentes.length > 0 && <ListHeading>Usando agora</ListHeading>}
      {estado.agentes.map((a) => (
        <ListRow
          key={a.id}
          onClick={() => { if (a.abaId !== undefined) void window.agentops.browserSelectTab(a.abaId); onOpenChat(a.chatId); }}
          avatar={<Avatar name={a.agente} size={46} live />}
          title={agentTitle(a.agente)}
          tag={a.leitura ? 'só leitura' : undefined}
          preview={a.acao ? [a.acao, a.detalhe].filter(Boolean).join(' · ') : 'pode usar o navegador neste turno'}
          menu={<MenuItem icon={<X />} danger onSelect={() => void window.agentops.browserRevoke(a.id)}>Parar o agente no navegador</MenuItem>}
        />
      ))}
      <ListHeading>Abas · {abas.length}</ListHeading>
      {!estado.abas.length && <Empty>Nenhuma aba aberta. Use o + para abrir um site e entrar com a sua conta.</Empty>}
      {abas.map((t) => (
        <ListRow
          key={t.id}
          active={t.id === estado.ativa}
          onClick={() => void window.agentops.browserSelectTab(t.id)}
          avatar={<TabAvatar tab={t} />}
          busy={t.carregando}
          title={tabTitle(t)}
          tag={usandoAba.has(t.id) ? agentTitle(usandoAba.get(t.id)!) : t.agente ? agentTitle(t.agente) : undefined}
          tagClassName={usandoAba.has(t.id) ? 'bg-accent/20 text-accent-text' : undefined}
          preview={t.erro ? 'não abriu' : isBlank(t.url) ? 'Nova aba' : hostOf(t.url)}
          menu={<>
            {!isBlank(t.url) && !estado.favoritos.some((f) => f.url === t.url) && (
              <MenuItem icon={<Star />} onSelect={() => void window.agentops.browserAddFavorite(t.url, t.titulo || hostOf(t.url))}>Adicionar aos favoritos</MenuItem>
            )}
            {!isBlank(t.url) && <MenuItem icon={<ExternalLink />} onSelect={() => void window.agentops.browserOpenExternal(t.id)}>Abrir no navegador do sistema</MenuItem>}
            <MenuSeparator />
            <MenuItem icon={<X />} onSelect={() => void window.agentops.browserCloseTab(t.id)}>Fechar aba</MenuItem>
          </>}
        />
      ))}
      {favoritos.length > 0 && <ListHeading>Favoritos</ListHeading>}
      {favoritos.map((f) => (
        <ListRow
          key={f.url}
          onClick={() => abrir(f.url)}
          avatar={<span className="flex size-[46px] shrink-0 items-center justify-center rounded-full bg-surface text-base font-semibold uppercase text-text-secondary">{hostOf(f.url).slice(0, 1)}</span>}
          title={f.titulo}
          preview={hostOf(f.url)}
          menu={<MenuItem icon={<Trash2 />} danger onSelect={() => void window.agentops.browserRemoveFavorite(f.url)}>Tirar dos favoritos</MenuItem>}
        />
      ))}
    </>
  );
}

function TabAvatar({ tab }: { tab: BrowserTab }) {
  const [falhou, setFalhou] = useState(false);
  useEffect(() => setFalhou(false), [tab.favicon]);
  return (
    <span className="flex size-[46px] shrink-0 items-center justify-center rounded-full bg-surface text-text-muted">
      {tab.favicon && !falhou ? <img src={tab.favicon} alt="" onError={() => setFalhou(true)} className="size-5 rounded object-contain" /> : <Globe className="size-5" />}
    </span>
  );
}

function GateAvatar({ gate }: { gate: SonarProjectSummary['gate'] | 'falha' }) {
  const [token, tom, Icon] = gate === 'OK' ? ['--success', 'text-success', CircleCheck] as const
    : gate === 'ERROR' ? ['--danger', 'text-danger-text', CircleX] as const
    : gate === 'WARN' || gate === 'falha' ? ['--warning', 'text-warning', TriangleAlert] as const
    : [undefined, 'text-text-muted', CircleDashed] as const;
  return (
    <span style={token ? tinta(token, 15) : undefined} className={cn('flex size-[46px] shrink-0 items-center justify-center rounded-full', tom, !token && 'bg-surface')}>
      <Icon className="size-5" />
    </span>
  );
}

function ScheduleAvatar({ s, last }: { s: Schedule; last?: ScheduleRun }) {
  return (
    <span className={cn('relative flex size-[46px] shrink-0', !s.ativo && 'opacity-45')}>
      {'nome' in s.alvo ? <Avatar name={s.alvo.nome} size={46} /> : (
        <span className="flex size-[46px] items-center justify-center rounded-full bg-surface text-text-muted [&_svg]:size-5"><CalendarClock /></span>
      )}
      {last && last.status !== 'rodando' && (
        <span title={`Última: ${last.status}`} className="absolute -bottom-0.5 -right-0.5 flex size-[18px] items-center justify-center rounded-full bg-canvas [&_svg]:size-3.5">
          <RunIcon status={last.status} />
        </span>
      )}
    </span>
  );
}

function SkillAvatar() {
  return (
    <span className="flex size-[46px] shrink-0 items-center justify-center rounded-full bg-surface text-text-muted [&_svg]:size-5">
      <Sparkles />
    </span>
  );
}

function StepsAvatar({ names, state = 'idle' }: { names: string[]; state?: FaceState }) {
  const n = names.slice(0, 4);
  if (n.length < 2) return <Avatar name={names[0] ?? 'workflow'} size={46} state={state} />;
  // Grupo: até quatro rostos de 25 px, encavalados num quadrado de 46.
  const pos = [[2, 2], [19, 2], [2, 19], [19, 19]];
  return (
    <span className="relative block size-[46px] shrink-0">
      {n.map((x, i) => (
        <span key={i} className="absolute" style={{ left: pos[i]![0], top: pos[i]![1], zIndex: n.length - i }}>
          {/* O estado vai no primeiro rosto. */}
          <Avatar name={x} size={25} state={i === 0 ? state : 'idle'} />
        </span>
      ))}
    </span>
  );
}

/** Sem nenhuma pasta ainda: criar o primeiro item (numa pasta de projeto) ou trazer o repositório da equipe. */
function NoFolders({ what, onNew, onAdd }: { what: Tab; onNew: () => void; onAdd: () => void }) {
  const nome = what === 'skills' ? 'a primeira skill' : what === 'workflows' ? 'o primeiro workflow' : 'o primeiro agente';
  return (
    <div className="flex flex-col gap-2 px-2 pt-1 text-xs text-text-muted">
      <p>Cada agente, skill e workflow mora numa pasta: a de um projeto ou a de um repositório da equipe. Ao criar, você escolhe qual.</p>
      <div className="flex flex-wrap gap-1.5">
        <button onClick={onNew} className="flex h-7 items-center gap-1 rounded-full bg-surface px-2.5 text-text hover:bg-surface-hover"><Plus className="size-3.5" /> Criar {nome}</button>
        <button onClick={onAdd} className="flex h-7 items-center gap-1 rounded-full px-2.5 text-text-muted hover:bg-surface-hover hover:text-text"><FolderPlus className="size-3.5" /> Adicionar pasta</button>
      </div>
    </div>
  );
}

/** Rodapé da conversa num projeto com Git: Carregar e Enviar os agentes, skills e workflows da pasta. */
function RepoFooter(p: Props & { pasta: string; nome: string }) {
  const a = p.folderActions;
  const s = a.statuses[p.pasta];
  const behind = s?.behind ?? 0;
  const dirty = s?.dirty.length ?? 0;
  const ahead = s?.ahead ?? 0;
  const nome = p.nome;
  const loading = a.loading === p.pasta;

  return (
    <div className="flex flex-col gap-2 border-t border-border p-2">
      <AppUpdateNotice running={p.running.size} />
      {(dirty > 0 || ahead > 0) && (
        <button onClick={() => a.onPush(p.pasta)}
          className="flex h-8 items-center gap-2 rounded-md bg-warning/10 px-2.5 text-left text-xs font-medium text-warning hover:bg-warning/15">
          <Upload className="size-3.5 shrink-0" />
          <span className="truncate">{dirty > 0 ? `${dirty} ${dirty === 1 ? 'alteração local' : 'alterações locais'}` : `${ahead} commit(s) não enviados`}</span>
          <span className="ml-auto">Enviar</span>
        </button>
      )}
      {s?.fetchError && <p className="line-clamp-2 px-1 text-xs text-danger-text" title={s.fetchError}>Sem acesso ao remoto: {s.fetchError}</p>}
      {p.loadError && <p className="selectable line-clamp-3 px-1 text-xs text-danger-text" title={p.loadError}>{p.loadError}</p>}

      <div className="flex items-center gap-1.5">
        <button
          onClick={() => a.onLoad(p.pasta)}
          disabled={loading}
          className={cn(
            'relative flex h-9 flex-1 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-60',
            behind > 0 ? 'bg-light text-light-fg hover:bg-white' : 'bg-surface text-text hover:bg-surface-hover',
          )}
        >
          {loading ? <Loader2 className="size-4 animate-spin" /> : <ArrowDownToLine className="size-4" />}
          Carregar
          {behind > 0 && <span className="rounded-full bg-accent px-1.5 text-xs font-semibold leading-[18px] text-white">{behind}</span>}
        </button>
        <MenuRoot>
          <MenuTrigger asChild>
            <button title={`${nome}${s?.branch ? ` · ${s.branch}` : ''}`} className="flex h-9 items-center gap-1 rounded-lg bg-surface px-2.5 text-text-muted hover:bg-surface-hover hover:text-text data-[state=open]:text-text">
              {p.checking ? <Loader2 className="size-4 animate-spin" /> : <GitBranch className="size-4" />}
            </button>
          </MenuTrigger>
          <MenuContent align="end" side="top" className="w-[260px]">
            <div className="px-2 pb-2 pt-1">
              <div className="truncate text-sm font-medium">{nome}</div>
              <div className="selectable truncate text-xs text-text-muted" title={p.pasta}>{s?.branch ? `${s.branch} · ` : ''}{p.pasta}</div>
              <div className="mt-1 text-xs text-text-muted">
                {behind > 0 ? `${behind} commit(s) novos no remoto` : 'Em dia com o remoto'}
              </div>
              <div className="mt-1 text-xs text-text-dim">Enviar leva só os agentes, skills e workflows (.agentops/) desta pasta.</div>
            </div>
            <MenuSeparator />
            <MenuItem icon={<RefreshCw />} onSelect={() => a.onCheck(p.pasta)}>Procurar atualização</MenuItem>
            <MenuItem icon={<FolderOpen />} onSelect={() => void window.agentops.openPath(p.pasta)}>Abrir pasta</MenuItem>
            <MenuItem icon={<KeyRound />} onSelect={p.onAccounts}>Contas</MenuItem>
          </MenuContent>
        </MenuRoot>
      </div>
    </div>
  );
}


/** Aviso de versão nova. `framed`: sozinho no rodapé, com a borda de cima. */
function AppUpdateNotice({ running, framed }: { running: number; framed?: boolean }) {
  const [info, setInfo] = useState<AppUpdateInfo>({ estado: 'nada' });
  useEffect(() => {
    void window.agentops.appUpdate().then(setInfo).catch(() => {});
    return window.agentops.onAppUpdate(setInfo);
  }, []);
  if (info.estado !== 'pronta') return null;
  const reiniciar = () => {
    if (running > 0 && !confirm(`${running} conversa(s) em andamento vão parar. Reiniciar para atualizar mesmo assim?`)) return;
    void window.agentops.installUpdate();
  };
  const button = (
    <button onClick={reiniciar} title="A versão nova também é instalada quando você fecha o AgentOps."
      className="flex h-8 items-center gap-2 rounded-md bg-accent/15 px-2.5 text-left text-xs font-medium text-accent-text hover:bg-accent/25">
      <CircleArrowUp className="size-3.5 shrink-0" />
      <span className="truncate">AgentOps {info.versao} pronto</span>
      <span className="ml-auto">Reiniciar</span>
    </button>
  );
  return framed ? <div className="border-t border-border p-2">{button}</div> : button;
}

function ConfigNotice({ error, config }: { error?: string; config: Config | null }) {
  if (error) return <Empty tone="danger">{error}</Empty>;
  if (!config?.problemas.length) return null;
  return (
    <div className="mx-1 mb-2 rounded-md bg-warning/10 p-2.5 text-xs text-warning">
      <div className="mb-1 font-medium">{config.problemas.length} problema(s) no repositório</div>
      <ul className="space-y-0.5 opacity-85">
        {config.problemas.slice(0, 6).map((x, i) => <li key={i} className="truncate" title={`${x.arquivo}: ${x.mensagem}`}>{x.arquivo}: {x.mensagem}</li>)}
      </ul>
    </div>
  );
}

export function Empty({ children, tone }: { children: ReactNode; tone?: 'danger' }) {
  return <div className={cn('px-2 py-3 text-sm leading-[19px]', tone === 'danger' ? 'text-danger-text' : 'text-text-muted')}>{children}</div>;
}

/** Roxo da marca. */
export const AGENTOPS_ROXO = '#8855fd';

/**
 * Marca do AgentOps: o A desenhado como fluxo, com um nó que distribui o trabalho para dois agentes e a travessa como o passo.
 * Mesmo desenho de `resources/logo.svg`. `size` é a altura; a cor padrão é o roxo da marca.
 */
export function AgentOpsMark({ size = 20, className, color = AGENTOPS_ROXO }: { size?: number; className?: string; color?: string }) {
  return (
    <svg viewBox="3 2 94 95" width={size * (94 / 95)} height={size} className={className} aria-hidden>
      <path d="M43.81 27.56L22.19 71.44M56.19 27.56L77.81 71.44M27.33 61H72.67" fill="none" stroke={color} strokeWidth={size < 28 ? 13 : 11} strokeLinecap="round" />
      <path fill={color} fillRule="evenodd"
        d={size < 28
          ? 'M36 15a14 14 0 1 0 28 0a14 14 0 1 0 -28 0ZM2 84a14 14 0 1 0 28 0a14 14 0 1 0 -28 0ZM70 84a14 14 0 1 0 28 0a14 14 0 1 0 -28 0Z'
          : 'M37 15a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM45 15a5 5 0 1 0 10 0a5 5 0 1 0 -10 0ZM3 84a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM11 84a5 5 0 1 0 10 0a5 5 0 1 0 -10 0ZM71 84a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM79 84a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z'} />
    </svg>
  );
}

/** Nome da marca: "Agent" na cor do texto e "Ops" no roxo. */
export function AgentOpsWordmark({ className }: { className?: string }) {
  return <span className={cn('font-semibold leading-none tracking-tight text-text', className)}>Agent<span className="text-accent-text">Ops</span></span>;
}
