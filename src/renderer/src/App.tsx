import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { AgentFolderInfo, Chat, Config, EnvironmentView, HubTipo, InventoryState, LoadResult, LogsFilter, LogsHomeData, ClientsView, Project, SonarOverview, RepoStatus, Schedule, ScheduleRun, SessionInfo } from '../../shared/api';
import { ScheduleForm } from './components/ScheduleForm';
import { Sidebar, chatSelection, type Selection } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { AgentForm } from './components/AgentForm';
import { AgentChatActions } from './components/AgentChatActions';
import { WorkflowEditor } from './components/WorkflowEditor';
import { RepoSetup } from './components/RepoSetup';
import { Login } from './components/Login';
import { NewSession } from './components/NewSession';
import { AccountsDialog } from './components/AccountsDialog';
import { HelpPage } from './components/HelpPage';
import { CommandPalette } from './components/CommandPalette';
import { FirstRun, FIRST_RUN_KEY } from './components/FirstRun';
import { LoadResultDialog, PushDialog } from './components/RepoDialogs';
import { AddFolderDialog, ChooseFolderDialog } from './components/FolderDialogs';
import { SupportTeamDialog } from './components/SupportTeamDialog';
import { findItem, FoldersProvider, folderLabel, samePath } from './lib/folders';
import { NavProvider, type NavApi } from './lib/nav';
import { EmptyState, PillButton } from './components/EmptyState';
import { errMsg } from './lib/utils';
import { PERIODO_PADRAO, windowHoursFor, type LogPeriod } from '../../shared/period';
import { loadModels } from './lib/models';
import { setAgentLooks } from './components/ui/face';
import { Bot, CalendarClock, Plus, Sparkles, Workflow as WorkflowIcon } from 'lucide-react';
import { SkillForm } from './components/SkillForm';
import { LogsHome, SignatureView } from './components/logs/LogsView';
import { LogsSettings } from './components/logs/LogsSettings';
import { EnvironmentDetail, EnvironmentsHome } from './components/logs/Environments';
import { SonarHome, SonarProjectScreen } from './components/sonar/SonarView';
import { SonarSettings } from './components/sonar/SonarSettings';
import { BrowserPane } from './components/browser/BrowserPane';
import { BrowserProvider } from './lib/browser';
import { HubProvider, hubTab } from './lib/hub';
import { tipoOfId } from '../../shared/hub';
import { HubScreen, type HubNav } from './components/hub/HubView';
import { HubNewProductDialog, HubPublishDialog, HubServerDialog } from './components/hub/HubDialogs';

const CHECK_EVERY_MS = 5 * 60_000;

export function App() {
  const [session, setSession] = useState<SessionInfo>();
  const [config, setConfig] = useState<Config | null>(null);
  const [configError, setConfigError] = useState<string>();
  // Pastas de agentes e o estado do Git de cada uma (null = a pasta não é um repositório).
  const [folders, setFolders] = useState<AgentFolderInfo[]>([]);
  const [statuses, setStatuses] = useState<Record<string, RepoStatus | null>>({});
  const [checking, setChecking] = useState(false);
  const [loadingFolder, setLoadingFolder] = useState<string>();
  const [loadResult, setLoadResult] = useState<LoadResult | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [pushFolder, setPushFolder] = useState<string>();
  const [addFolderOpen, setAddFolderOpen] = useState(false);
  const [repoSetupOpen, setRepoSetupOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  // Hub do time (subaba de Agentes e de Skills): publicar, servidor e pasta de produto nova; `hubSinal` faz o hub reler.
  const [hubPublish, setHubPublish] = useState<{ tipo: HubTipo; arquivo?: string; produto?: string } | null>(null);
  const [hubNewProductOpen, setHubNewProductOpen] = useState(false);
  const [hubServerOpen, setHubServerOpen] = useState(false);
  const [hubSinal, setHubSinal] = useState(0);

  const [projects, setProjects] = useState<Project[]>([]);
  const [chats, setChats] = useState<Record<string, Chat[]>>({});
  const [agentChats, setAgentChats] = useState<Chat[]>([]);
  const [schedules, setSchedules] = useState<{ lista: Schedule[]; ultimas: Record<string, ScheduleRun> }>({ lista: [], ultimas: {} });
  const [logs, setLogs] = useState<LogsHomeData | null>(null);
  const [logsError, setLogsError] = useState<string>();
  const [envs, setEnvs] = useState<EnvironmentView[]>([]);
  const [envsLoading, setEnvsLoading] = useState(true);
  const [inventario, setInventario] = useState<InventoryState | null>(null);
  const [logHoras, setLogHoras] = useState(24);
  const [logFiltro, setLogFiltro] = useState<LogsFilter>({});
  // Período do painel de Logs: fica no estado da tela (vale enquanto o app está aberto) e abre na semana atual.
  const [logPeriodo, setLogPeriodo] = useState<LogPeriod>(PERIODO_PADRAO);
  const [clientes, setClientes] = useState<ClientsView | null>(null);
  const [sonar, setSonar] = useState<SonarOverview | null>(null);
  const [sonarErro, setSonarErro] = useState<string>();
  const [clientesErro, setClientesErro] = useState<string>();
  const pedidoLogs = useRef(0);
  const [running, setRunning] = useState<Set<string>>(new Set());
  // Rosto na lista: terminou sem você ver (avisando) ou a última resposta foi erro (falhou).
  const [unread, setUnread] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Set<string>>(new Set());
  // Abre em Agentes: criar agentes e workflows é o foco; as conversas ficam na aba Projetos.
  const [sel, setSel] = useState<Selection>({ tab: 'agentes' });
  // Janela da tela de um erro: a que cobre o período do painel, até alguém trocar ali (a de Ambientes é outra).
  const [erroHoras, setErroHoras] = useState<number>();
  useEffect(() => setErroHoras(undefined), [sel.logKey, logPeriodo]);
  const visibleChatId = sel.agentFile ? undefined : sel.chatId;
  const selChatRef = useRef(visibleChatId);
  selChatRef.current = visibleChatId;
  useEffect(() => {
    if (visibleChatId) setUnread((s) => without(s, visibleChatId));
  }, [visibleChatId]);

  // Ctrl+N (Cmd+N no Mac): nova sessão na pasta da sessão aberta.
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setHelpOpen(false);
        const current = selRef.current;
        setSel(current.tab === 'agentes' && current.agentName && !current.agentFile
          ? { tab: 'agentes', agentName: current.agentName, agentPasta: current.agentPasta, novo: true }
          : { tab: 'projetos', projectId: current.tab === 'projetos' ? current.projectId : undefined, novo: true });
      }
      // Ctrl+K (Cmd+K): paleta de comandos.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Clique numa notificação do sistema: abre a conversa que terminou.
  useEffect(() => window.agentops.onOpenChat((ev) => {
    setHelpOpen(false);
    setSel(chatSelection(ev));
  }), []);

  const [paletteOpen, setPaletteOpen] = useState(false);
  // Primeiro uso: confere se claude e codex estão instalados e logados.
  const [firstRunOpen, setFirstRunOpen] = useState(() => !localStorage.getItem(FIRST_RUN_KEY));
  const [helpOpen, setHelpOpen] = useState(false);

  // Histórico das telas, como num navegador: cada mudança de tela, de filtro ou de período dos logs vira
  // uma entrada; voltar e avançar só andam na pilha (a entrada atual é igual ao topo, então não empilha de novo).
  const hist = useRef<{ pilha: Local[]; i: number }>({ pilha: [], i: -1 });
  const [, setHistVer] = useState(0);
  useEffect(() => {
    const atual: Local = { sel, filtro: logFiltro, periodo: logPeriodo, ajuda: helpOpen };
    const h = hist.current;
    const topo = h.pilha[h.i];
    if (topo && sameLocal(topo, atual)) return;
    h.pilha = [...h.pilha.slice(0, h.i + 1), atual].slice(-HIST_MAX);
    h.i = h.pilha.length - 1;
    setHistVer((v) => v + 1);
  }, [sel, logFiltro, logPeriodo, helpOpen]);
  const irPara = useCallback((i: number) => {
    const h = hist.current;
    const alvo = h.pilha[i];
    if (!alvo) return;
    h.i = i;
    setSel(alvo.sel);
    setLogFiltro(alvo.filtro);
    setLogPeriodo(alvo.periodo);
    setHelpOpen(alvo.ajuda);
    setHistVer((v) => v + 1);
  }, []);
  const voltar = useCallback(() => irPara(hist.current.i - 1), [irPara]);
  const avancar = useCallback(() => irPara(hist.current.i + 1), [irPara]);
  // Recarregar: relê os dados do App e monta a tela de novo (formulários em edição ficam como estão).
  const [recarga, setRecarga] = useState(0);
  const [recarregando, setRecarregando] = useState(false);
  const recarregarRef = useRef<() => Promise<void>>(async () => {});
  // Alt+Seta e os botões laterais do mouse andam no histórico; F5 recarrega a tela (o Ctrl+R do Electron recarrega a janela inteira).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        if (e.key === 'ArrowLeft') voltar(); else avancar();
      }
      if (e.key === 'F5' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        void recarregarRef.current();
      }
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        if (e.button === 3) voltar(); else avancar();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouse);
    };
  }, [voltar, avancar]);


  const reloadConfig = useCallback(async () => {
    try {
      const c = await window.agentops.config();
      setAgentLooks(c.agents);
      setConfig(c);
      setConfigError(undefined);
    } catch (err) {
      setConfigError(errMsg(err));
    }
  }, []);

  const reloadFolders = useCallback(async () => {
    setFolders(await window.agentops.agentFolders());
  }, []);

  const checkStatus = useCallback(async (pasta: string, fetch: boolean) => {
    setChecking(true);
    try {
      const s = await window.agentops.repoStatus(pasta, fetch);
      setStatuses((m) => ({ ...m, [pasta]: s }));
    } catch {
      // Sem Git (ou a pasta sumiu): sem Carregar e Enviar.
      setStatuses((m) => ({ ...m, [pasta]: null }));
    } finally {
      setChecking(false);
    }
  }, []);

  const reloadChats = useCallback(async (projetoId?: string) => {
    if (!projetoId) {
      setAgentChats(await window.agentops.agentChats());
      return;
    }
    const list = await window.agentops.chats(projetoId);
    setChats((c) => ({ ...c, [projetoId]: list }));
  }, []);
  // Projetos e as conversas de todos (a barra lateral mostra tudo agrupado).
  const reloadProjects = useCallback(async () => {
    const list = await window.agentops.projects();
    setProjects(list);
    await Promise.all(list.map((p) => reloadChats(p.id)));
  }, [reloadChats]);

  // Início
  useEffect(() => {
    void (async () => {
      // Lista guardada primeiro (rápido); depois pergunta de novo aos CLIs.
      void loadModels().then(() => loadModels(true));
      setSession(await window.agentops.session());
      await reloadFolders();
      void reloadConfig();
      void reloadChats();
      await reloadProjects();
      setRunning(new Set(await window.agentops.running()));
    })();
  }, [reloadProjects, reloadFolders, reloadConfig, reloadChats]);

  // Agenda: a lista e as conversas que um disparo abriu (aparecem no projeto sem recarregar).
  useEffect(() => {
    const load = () => void window.agentops.schedules().then(setSchedules).catch(() => {});
    load();
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = window.agentops.onSchedulesChanged(() => {
      clearTimeout(t);
      t = setTimeout(() => { load(); void reloadProjects(); }, 300);
    });
    return () => { off(); clearTimeout(t); };
  }, [reloadProjects]);

  // Logs do Kibana: cada aba lê só o que mostra (as consultas rodam no processo principal e custam
  // centenas de ms com muitos erros), relidas a cada coleta ou análise enquanto a aba está aberta.
  const abaLogs = sel.tab === 'logs' ? 'logs' : sel.tab === 'ambientes' ? 'ambientes' : null;
  const reloadLogs = useCallback(async (horas: number, filtro: LogsFilter, aba: 'logs' | 'ambientes', periodo: LogPeriod) => {
    const pedido = ++pedidoLogs.current;
    try {
      if (aba === 'logs') {
        // Agregações e a primeira página da lista saem prontas do processo principal (nada de filtrar aqui).
        const [painel, pagina, inv] = await Promise.all([
          window.agentops.logsPanel(periodo, filtro),
          window.agentops.logsSignaturePage(periodo, filtro, 'frequencia', 1, 50),
          window.agentops.logInventory(),
        ]);
        if (pedido !== pedidoLogs.current) return; // filtro mudou no meio: vale a resposta mais nova
        setLogs({ ...painel, assinaturas: pagina.itens });
        setInventario(inv);
      } else {
        const [e, inv, cl] = await Promise.all([
          window.agentops.logEnvironments(horas), window.agentops.logInventory(),
          window.agentops.logClients(horas).then((v) => ({ v }), (err) => ({ err: errMsg(err) })),
        ]);
        if (pedido !== pedidoLogs.current) return;
        if ('v' in cl) { setClientes(cl.v); setClientesErro(undefined); } else setClientesErro(cl.err);
        setEnvs(e);
        setInventario(inv);
      }
      setLogsError(undefined);
    } catch (err) {
      setLogsError(errMsg(err));
    } finally {
      if (aba === 'ambientes') setEnvsLoading(false);
    }
  }, []);
  useEffect(() => {
    if (!abaLogs) return;
    void reloadLogs(logHoras, logFiltro, abaLogs, logPeriodo);
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = window.agentops.onLogsChanged(() => {
      clearTimeout(t);
      t = setTimeout(() => void reloadLogs(logHoras, logFiltro, abaLogs, logPeriodo), 400);
    });
    return () => { off(); clearTimeout(t); };
  }, [reloadLogs, logHoras, logFiltro, abaLogs, logPeriodo]);
  // Andamento da coleta: só atualiza a linha de progresso (não relê os painéis).
  useEffect(() => window.agentops.onLogsProgress((p) => {
    setLogs((cur) => (cur ? { ...cur, estado: { ...cur.estado, coletando: p.coletando, ...(p.progresso ? { progresso: p.progresso } : {}) } } : cur));
  }), []);
  useEffect(() => window.agentops.onOpenLogs(() => { setHelpOpen(false); setSel({ tab: 'logs' }); }), []);

  // Qualidade (SonarQube): lê a cópia local; relê quando a sincronização termina ou a configuração muda.
  const abaSonar = sel.tab === 'qualidade';
  const reloadSonar = useCallback(async () => {
    try {
      setSonar(await window.agentops.sonarOverview());
      setSonarErro(undefined);
    } catch (err) {
      setSonarErro(errMsg(err));
    }
  }, []);
  useEffect(() => {
    if (!abaSonar) return;
    void reloadSonar();
    return window.agentops.onSonarChanged(() => void reloadSonar());
  }, [abaSonar, reloadSonar]);
  useEffect(() => window.agentops.onSonarProgress((estado) => setSonar((cur) => (cur ? { ...cur, estado } : cur))), []);

  // Ambientes: lidos direto do Kibana (não esperam a coleta). Relê ao abrir a aba se tiver mais de 1 h.
  const atualizarInventario = useCallback(() => {
    window.agentops.refreshInventory(24).then(setInventario)
      .catch((err) => setInventario((cur) => ({ ...(cur ?? { ambientes: 0, servidores: 0, clientes: 0, avisos: [] }), atualizando: false, erro: errMsg(err) })));
  }, []);
  const naAbaAmbientes = sel.tab === 'ambientes';
  useEffect(() => {
    if (!naAbaAmbientes) return;
    void Promise.all([window.agentops.logInventory(), window.agentops.logsConfig()]).then(([inv, { config }]) => {
      setInventario(inv);
      const velho = !inv.em || inv.desatualizado || Date.now() - Date.parse(inv.em) > 60 * 60e3;
      const configurado = !!config.url && config.fontes.some((f) => f.ativo);
      if (velho && !inv.atualizando && configurado) atualizarInventario();
    }).catch(() => {});
  }, [naAbaAmbientes, atualizarInventario]); // eslint-disable-line react-hooks/exhaustive-deps

  // Git das pastas de agentes (o rodapé da conversa usa a do projeto): confere se há atualização de tempos em tempos.
  const pastasGit = folders.filter((f) => f.existe).map((f) => f.pasta);
  const pastasKey = pastasGit.join('|');
  useEffect(() => {
    if (!pastasKey) return;
    const lista = pastasKey.split('|');
    const all = (fetch: boolean) => lista.forEach((p) => void checkStatus(p, fetch));
    all(true);
    const t = setInterval(() => all(true), CHECK_EVERY_MS);
    const onFocus = () => all(false);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [pastasKey, checkStatus]);

  // Eventos de execução: o que está rodando e a lista de chats (título e ordem mudam).
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const agentChatsRef = useRef(agentChats);
  agentChatsRef.current = agentChats;
  useEffect(() => window.agentops.onRunEvent((ev) => {
    if (ev.tipo === 'inicio') {
      setRunning((s) => new Set(s).add(ev.chatId));
      setFailed((s) => without(s, ev.chatId));
      setUnread((s) => without(s, ev.chatId));
    }
    if (ev.tipo === 'mensagem' && ev.mensagem.papel === 'error') setFailed((s) => new Set(s).add(ev.chatId));
    if (ev.tipo === 'fim' && ev.chatId !== selChatRef.current) setUnread((s) => new Set(s).add(ev.chatId));
    if (ev.tipo === 'fim') {
      setRunning((s) => {
        const n = new Set(s);
        n.delete(ev.chatId);
        return n;
      });
    }
    if (ev.tipo === 'mensagem') {
      const projetoId = Object.entries(chatsRef.current).find(([, l]) => l.some((c) => c.id === ev.chatId))?.[0];
      if (projetoId || agentChatsRef.current.some((c) => c.id === ev.chatId)) void reloadChats(projetoId);
    }
  }), [reloadChats]);

  const onLoad = async (pasta: string) => {
    setLoadingFolder(pasta);
    setLoadError(undefined);
    try {
      const r = await window.agentops.loadUpdates(pasta);
      setLoadResult(r);
      await reloadConfig();
    } catch (err) {
      setLoadError(errMsg(err));
      setLoadResult(null);
    } finally {
      setLoadingFolder(undefined);
      void checkStatus(pasta, false);
    }
  };

  // Gravar numa pasta de projeto a põe na lista: relê as pastas e o Git delas.
  const afterConfigChange = async () => {
    await Promise.all([reloadConfig(), reloadFolders()]);
    pastasGit.forEach((p) => void checkStatus(p, false));
  };

  const removeFolder = async (f: AgentFolderInfo) => {
    if (!confirm(`Tirar "${f.nome}" da lista de pastas de agentes?\n\nOs arquivos continuam em ${f.pasta}. As conversas dos agentes dessa pasta ficam guardadas e voltam se você adicionar a pasta de novo.`)) return;
    try {
      await window.agentops.removeAgentFolder(f.pasta);
      await Promise.all([reloadFolders(), reloadConfig(), reloadChats()]);
      setSel((cur) => (cur.tab === 'agentes' || cur.tab === 'skills' || cur.tab === 'workflows') ? { tab: cur.tab } : cur);
    } catch (err) { alert(errMsg(err)); }
  };

  const folderAdded = async () => {
    await Promise.all([reloadFolders(), reloadConfig(), reloadChats()]);
  };

  const addProject = async () => {
    const pasta = await window.agentops.pickFolder('Pasta do projeto');
    if (!pasta) return;
    try {
      const p = await window.agentops.addProject(pasta);
      await reloadProjects();
      await reloadChats(p.id);
      setSel({ tab: 'projetos', projectId: p.id });
    } catch (err) {
      alert(errMsg(err));
    }
  };

  if (!session) return <div className="h-full bg-canvas" />;
  if (!session.login) return <Login session={session} onDone={setSession} />;

  const project = projects.find((p) => p.id === sel.projectId);
  const chat = (sel.projectId ? chats[sel.projectId] : agentChats)?.find((c) => c.id === sel.chatId);

  const select = (next: Selection) => {
    setHelpOpen(false);
    if (next.tab === 'agentes' && next.agentName && !next.chatId && !next.agentFile && !next.novo) {
      if (sel.agentName === next.agentName && samePath(sel.agentPasta, next.agentPasta)) {
        if (sel.agentFile) setSel({ ...sel, agentFile: undefined });
        return;
      }
      const latest = agentChats.find((c) => isAgentChat(c, next.agentName!, next.agentPasta));
      setSel(latest ? { ...next, chatId: latest.id } : { ...next, novo: true });
      return;
    }
    setSel(next);
  };

  // Telas que só mostram dados são montadas de novo ao recarregar; as que têm texto digitado (formulários,
  // conversa, nova sessão) só relêem as listas, para não perder o que a pessoa escreveu.
  const noHub = (sel.tab === 'agentes' || sel.tab === 'skills') && !!sel.hubKey;
  const hubTipo: HubTipo = sel.tab === 'skills' ? 'skill' : 'agente';
  const remonta = (sel.tab === 'logs' && sel.logKey !== 'config') || sel.tab === 'ambientes' || (sel.tab === 'qualidade' && sel.sonarKey !== 'config') || noHub;
  const recarregar = async () => {
    if (recarregando) return;
    setRecarregando(true);
    const inicio = Date.now();
    try {
      if (sel.tab === 'logs' || sel.tab === 'ambientes') await reloadLogs(logHoras, logFiltro, sel.tab, logPeriodo);
      else if (sel.tab === 'qualidade') await reloadSonar();
      else if (sel.tab === 'agenda') setSchedules(await window.agentops.schedules());
      else if (sel.tab === 'navegador') await window.agentops.browserGo(undefined, 'recarregar');
      else if (noHub) { setHubSinal((n) => n + 1); await reloadConfig(); }
      else await Promise.all([reloadConfig(), reloadFolders(), reloadProjects(), reloadChats()]);
      if (remonta) setRecarga((n) => n + 1);
    } catch (err) {
      alert(errMsg(err));
    } finally {
      // O giro fica pelo menos um instante, para dar para ver que recarregou.
      setTimeout(() => setRecarregando(false), Math.max(0, 350 - (Date.now() - inicio)));
    }
  };
  recarregarRef.current = recarregar;
  const nav: NavApi = {
    podeVoltar: hist.current.i > 0,
    podeAvancar: hist.current.i < hist.current.pilha.length - 1,
    voltar, avancar, recarregando,
    recarregar: () => void recarregar(),
  };

  const updateChat = async (c: Chat, patch: { titulo?: string; fixado?: boolean }) => {
    try {
      await window.agentops.updateChat(c.id, patch);
      await reloadChats(c.projetoId);
    } catch (err) { alert(errMsg(err)); }
  };

  const deleteChat = async (c: Chat) => {
    if (!confirm(`Apagar a conversa "${c.titulo}"? As mensagens somem deste computador.`)) return;
    try {
      await window.agentops.deleteChat(c.id);
      await reloadChats(c.projetoId);
      setSel((current) => current.chatId === c.id ? { ...current, chatId: undefined, novo: true } : current);
    } catch (err) { alert(errMsg(err)); }
  };

  // Conversa de um agente que está usando o navegador (projeto ou aba Agentes).
  const openChatById = (chatId: string) => {
    const c = [...Object.values(chats).flat(), ...agentChats].find((x) => x.id === chatId);
    if (!c) return;
    setHelpOpen(false);
    setSel(chatSelection({ ...c, chatId: c.id }));
  };

  // Abre a skill instalada do hub no editor: relê a configuração (acabou de chegar) e acha pela pasta.
  const openHubSkill = async (nome: string, pasta: string) => {
    const c = await window.agentops.config().catch(() => null);
    const mesmas = (c ?? config)?.skills.filter((k) => k.nome === nome) ?? [];
    const k = mesmas.find((x) => samePath(x.origem, pasta)) ?? mesmas[0];
    if (k) setSel({ tab: 'skills', skillFile: k.arquivo });
    else alert(`A skill "${nome}" não apareceu nas pastas. Confira se a pasta continua na lista de pastas de agentes.`);
  };
  const hubNav: HubNav = {
    // Um item ('a:') abre no hub do tipo dele; o resto fica no hub aberto, a menos que venha o tipo.
    go: (hubKey, tipo) => setSel({ tab: hubTab(tipo ?? (hubKey.startsWith('a:') ? tipoOfId(hubKey.slice(2)) : hubTipo)), hubKey }),
    publish: (o) => setHubPublish({ tipo: hubTipo, ...o }),
    newProduct: () => setHubNewProductOpen(true),
    server: () => setHubServerOpen(true),
    installed: afterConfigChange,
    openItem: (tipo, nome, pasta) => {
      if (tipo === 'skill') void openHubSkill(nome, pasta);
      else select({ tab: 'agentes', agentName: nome, agentPasta: pasta });
    },
  };

  let content;
  if (sel.tab === 'navegador') {
    content = <BrowserPane modo="aba" onOpenChat={openChatById} />;
  } else if (noHub) {
    content = <HubScreen key={hubTipo} tipo={hubTipo} hubKey={sel.hubKey!} config={config} nav={hubNav} />;
  } else if (sel.tab === 'projetos') {
    if (project && chat && !sel.novo) {
      content = (
        <ChatView
          key={chat.id}
          project={project}
          chat={chat}
          config={config}
          running={running.has(chat.id)}
          onChatChange={() => void reloadChats(project.id)}
          onConfigChange={afterConfigChange}
          onNewChat={() => setSel({ tab: 'projetos', projectId: project.id, novo: true })}
          onNewPhase={async (texto) => {
            const novo = await window.agentops.createChat(project.id, chat.alvo, chat.modelo);
            sessionStorage.setItem(`agentops:rascunho:${novo.id}`, texto);
            await reloadChats(project.id);
            setSel({ tab: 'projetos', projectId: project.id, chatId: novo.id });
          }}
        />
      );
    } else {
      content = (
        <NewSession
          projects={projects}
          chats={chats}
          config={config}
          projectId={sel.projectId}
          onProjectAdded={reloadProjects}
          onProjectChange={(id) => setSel((c) => (c.tab === 'projetos' && c.novo && c.projectId !== id ? { ...c, projectId: id } : c))}
          onCreated={async (c) => {
            await reloadProjects();
            setSel({ tab: 'projetos', projectId: c.projetoId, chatId: c.id });
          }}
        />
      );
    }
  } else if (repoSetupOpen && (sel.tab === 'agentes' || sel.tab === 'skills' || sel.tab === 'workflows')) {
    // Clonar ou criar o repositório da equipe: vira mais uma pasta de agentes.
    content = <RepoSetup embutido onCancel={() => setRepoSetupOpen(false)} onDone={async () => { setRepoSetupOpen(false); await folderAdded(); }} />;
  } else if (sel.tab === 'agentes') {
    const agent = sel.agentFile ? config?.agents.find((a) => a.arquivo === sel.agentFile) : sel.agentName ? findItem(config?.agents, sel.agentName, sel.agentPasta) : undefined;
    const agentPasta = agent?.origem ?? sel.agentPasta;
    const actions = sel.agentName && <AgentChatActions key={`${sel.agentName}@${agentPasta ?? ''}`} agentName={agent?.titulo ?? sel.agentName}
      agentChats={agentChats.filter((c) => isAgentChat(c, sel.agentName!, agentPasta))}
      config={config} activeChatId={sel.chatId} running={running} unread={unread} failed={failed}
      onOpen={(c) => setSel(chatSelection({ ...c, chatId: c.id }))} onUpdate={updateChat} onDelete={deleteChat}
      onNewChat={agent ? () => setSel({ tab: 'agentes', agentName: agent.nome, agentPasta: agent.origem, novo: true }) : undefined}
      onConfigure={agent ? () => setSel({ ...sel, agentFile: agent.arquivo }) : undefined} />;
    if (sel.agentFile) {
      content = <AgentForm key={sel.agentFile} agent={sel.agentFile === 'novo' ? undefined : agent} config={config} pastaInicial={sel.pasta}
        onBack={sel.agentName ? () => setSel({ ...sel, agentFile: undefined }) : undefined}
        onSaved={async (arquivo, nome, pasta) => {
          await Promise.all([afterConfigChange(), reloadChats()]);
          setSel((current) => current === sel ? { tab: 'agentes', agentFile: arquivo, agentName: nome, agentPasta: pasta } : current);
        }}
        onDeleted={async () => {
          await afterConfigChange();
          setSel({ tab: 'agentes' });
        }} />;
    } else if (chat && !sel.novo) {
      content = <ChatView key={chat.id} chat={chat} config={config} running={running.has(chat.id)}
        onChatChange={() => void reloadChats()} onConfigChange={afterConfigChange}
        headerActions={actions} />;
    } else if (agent) {
      content = <NewSession key={agent.nome} fixedAgent={agent} projects={projects} chats={chats} config={config}
        onProjectAdded={reloadProjects} headerActions={actions}
        onCreated={async (c) => {
          await reloadChats();
          setSel((current) => current === sel ? chatSelection({ ...c, chatId: c.id }) : current);
        }} />;
    } else content = (
      <EmptyState icon={<Bot />} title="Agentes" text="Cada agente tem instruções, skills, um motor (Claude Code ou Codex) e um modelo. Mora numa pasta que você escolhe ao criar (a de um projeto ou a de um repositório da equipe), em .agentops/agents/<nome>.md, e trabalha nessa pasta.">
        <PillButton onClick={() => setSel({ tab: 'agentes', agentFile: 'novo' })}><Plus /> Novo agente</PillButton>
        {!folders.length && <PillButton onClick={() => setAddFolderOpen(true)}>Adicionar pasta</PillButton>}
      </EmptyState>
    );
  } else if (sel.tab === 'skills') {
    const skill = config?.skills.find((k) => k.arquivo === sel.skillFile);
    content = sel.skillFile ? (
      <SkillForm
        key={sel.skillFile}
        skill={skill}
        config={config}
        pastaInicial={sel.pasta}
        onSaved={async (arquivo) => {
          await afterConfigChange();
          setSel({ tab: 'skills', skillFile: arquivo });
        }}
        onDeleted={async () => {
          await afterConfigChange();
          setSel({ tab: 'skills' });
        }}
      />
    ) : (
      <EmptyState icon={<Sparkles />} title="Skills" text="Conhecimento e procedimentos que os agentes usam. Ficam em .agentops/skills/<nome>/SKILL.md na pasta escolhida ao criar. Um agente usa primeiro as skills da própria pasta.">
        <PillButton onClick={() => setSel({ tab: 'skills', skillFile: 'novo' })}><Plus /> Nova skill</PillButton>
      </EmptyState>
    );
  } else if (sel.tab === 'agenda') {
    const s = schedules.lista.find((x) => x.id === sel.scheduleId);
    content = sel.scheduleId && (s || sel.scheduleId === 'novo') ? (
      <ScheduleForm
        key={sel.scheduleId}
        schedule={s}
        config={config}
        projects={projects}
        onSaved={async (novo) => {
          setSchedules(await window.agentops.schedules());
          setSel({ tab: 'agenda', scheduleId: novo.id });
        }}
        onDeleted={async () => {
          setSchedules(await window.agentops.schedules());
          setSel({ tab: 'agenda' });
        }}
        onOpenChat={async (chatId, projetoId) => {
          await reloadChats(projetoId);
          setSel({ tab: 'projetos', projectId: projetoId, chatId });
        }}
      />
    ) : (
      <EmptyState icon={<CalendarClock />} title="Agenda" text="Um agente ou workflow que roda sozinho num projeto, nos horários que você escolher: caçar bugs nos logs toda manhã, revisar um fluxo toda sexta. Roda com o AgentOps aberto; cada execução vira uma conversa no projeto.">
        <PillButton onClick={() => setSel({ tab: 'agenda', scheduleId: 'novo' })}><Plus /> Novo agendamento</PillButton>
      </EmptyState>
    );
  } else if (sel.tab === 'logs') {
    const openChat = async (chatId: string, projetoId: string) => {
      await reloadChats(projetoId);
      setSel({ tab: 'projetos', projectId: projetoId, chatId });
    };
    content = sel.logKey === 'config' ? (
      <LogsSettings onSaved={() => void reloadLogs(logHoras, logFiltro, 'logs', logPeriodo)} />
    ) : sel.logKey?.startsWith('s:') ? (
      <SignatureView
        key={sel.logKey}
        id={sel.logKey.slice(2)}
        horas={erroHoras ?? windowHoursFor(logPeriodo)}
        onHoras={setErroHoras}
        config={config}
        projects={projects}
        onOpenChat={(chatId, projetoId) => void openChat(chatId, projetoId)}
        onOpenEnvironment={(ambiente) => setSel({ tab: 'ambientes', ...(ambiente ? { ambienteErros: ambiente } : {}) })}
      />
    ) : (
      <LogsHome
        data={logs}
        erro={logsError}
        onRetry={() => void reloadLogs(logHoras, logFiltro, 'logs', logPeriodo)}
        periodo={logPeriodo}
        onPeriodo={setLogPeriodo}
        filtro={logFiltro}
        onFiltro={setLogFiltro}
        onOpen={(key) => setSel({ tab: 'logs', logKey: key })}
        onConfig={() => setSel({ tab: 'logs', logKey: 'config' })}
        onOpenEnvironment={(ambiente) => setSel({ tab: 'ambientes', ...(ambiente ? { ambienteErros: ambiente } : {}) })}
        onTeam={() => setTeamOpen(true)}
      />
    );
  } else if (sel.tab === 'qualidade') {
    const openChat = async (chatId: string, projetoId: string) => {
      await reloadChats(projetoId);
      setSel({ tab: 'projetos', projectId: projetoId, chatId });
    };
    content = sel.sonarKey === 'config' ? (
      <SonarSettings onSaved={() => void reloadSonar()} />
    ) : sel.sonarKey ? (
      <SonarProjectScreen key={sel.sonarKey} chave={sel.sonarKey} ocupado={!!sonar?.estado.sincronizando} config={config} projects={projects}
        onOpenChat={(chatId, projetoId) => void openChat(chatId, projetoId)} onConfig={() => setSel({ tab: 'qualidade', sonarKey: 'config' })} />
    ) : (
      <SonarHome data={sonar} erro={sonarErro} onOpen={(chave) => setSel({ tab: 'qualidade', sonarKey: chave })} onConfig={() => setSel({ tab: 'qualidade', sonarKey: 'config' })} />
    );
  } else if (sel.tab === 'ambientes') {
    const env = sel.ambienteErros ? envs.find((e) => e.ambiente === sel.ambienteErros) : undefined;
    const voltar = () => setSel({ tab: 'ambientes', ...(sel.ambiente ? { ambiente: sel.ambiente } : {}) });
    content = env ? (
      <EnvironmentDetail key={env.ambiente} env={env} horas={logHoras} onHoras={setLogHoras} onBack={voltar} onOpenSignature={(id) => setSel({ tab: 'logs', logKey: `s:${id}` })} />
    ) : (
      <EnvironmentsHome envs={envs} horas={logHoras} onHoras={setLogHoras} carregando={envsLoading}
        onOpen={(nomeLog) => setSel({ tab: 'ambientes', ...(sel.ambiente ? { ambiente: sel.ambiente } : {}), ambienteErros: nomeLog })}
        inventario={inventario} onAtualizar={atualizarInventario}
        clientes={clientes} clientesErro={clientesErro} ambiente={sel.ambiente} onAmbiente={(id) => setSel({ tab: 'ambientes', ...(id ? { ambiente: id } : {}) })} />
    );
  } else {
    const wf = config?.workflows.find((w) => w.arquivo === sel.workflowFile);
    content = sel.workflowFile ? (
      <WorkflowEditor
        key={sel.workflowFile}
        workflow={wf}
        config={config}
        pastaInicial={sel.pasta}
        onSaved={async (arquivo) => {
          await afterConfigChange();
          setSel({ tab: 'workflows', workflowFile: arquivo });
        }}
        onDeleted={async () => {
          await afterConfigChange();
          setSel({ tab: 'workflows' });
        }}
      />
    ) : (
      <EmptyState icon={<WorkflowIcon />} title="Workflows" text="Uma sequência de agentes. Cada passo recebe o pedido original e a saída do passo anterior.">
        <PillButton onClick={() => setSel({ tab: 'workflows', workflowFile: 'novo' })}><Plus /> Novo workflow</PillButton>
      </EmptyState>
    );
  }

  return (
    <FoldersProvider value={{ folders, projects, reload: reloadFolders }}>
    <BrowserProvider>
    <NavProvider value={nav}>
    <HubProvider active={noHub || !!hubPublish} sinal={hubSinal}>
    <div className="flex h-full bg-frame">
      <Sidebar
        sel={sel}
        onSelect={select}
        folders={folders}
        folderActions={{
          statuses,
          loading: loadingFolder,
          onNew: (pasta) => setSel(sel.tab === 'skills' ? { tab: 'skills', skillFile: 'novo', pasta } : sel.tab === 'workflows' ? { tab: 'workflows', workflowFile: 'novo', pasta } : { tab: 'agentes', agentFile: 'novo', pasta }),
          onLoad: (pasta) => void onLoad(pasta),
          onPush: setPushFolder,
          onCheck: (pasta) => void checkStatus(pasta, true),
          onRemove: (f) => void removeFolder(f),
        }}
        onAddFolder={() => setAddFolderOpen(true)}
        onSupportTeam={() => setSupportOpen(true)}
        onHubPublish={(tipo, arquivo) => setHubPublish({ tipo, arquivo })}
        onHubNewProduct={() => setHubNewProductOpen(true)}
        onHubServer={() => setHubServerOpen(true)}
        config={config}
        configError={configError}
        projects={projects}
        chats={chats}
        schedules={schedules.lista}
        lastRuns={schedules.ultimas}
        logs={logs}
        clientes={clientes}
        sonar={sonar}
        running={running}
        unread={unread}
        failed={failed}
        checking={checking}
        loadError={loadError}
        helpOpen={helpOpen}
        onHelp={() => setHelpOpen((open) => !open)}
        onAccounts={() => setAccountsOpen(true)}
        onAddProject={addProject}
        onNewSession={(projetoId) => setSel({ tab: 'projetos', projectId: projetoId, novo: true })}
        onUpdateChat={updateChat}
        onDeleteChat={deleteChat}
        onOpenChat={openChatById}
        onDeleteAgent={async (a) => {
          const usedBy = config?.workflows.filter((w) => samePath(w.origem, a.origem) && w.passos.some((x) => x.agente === a.nome)).map((w) => w.nome) ?? [];
          const aviso = usedBy.length ? `

Os workflows ${usedBy.join(', ')} usam este agente.` : '';
          if (!confirm(`Apagar o agente "${a.titulo ?? a.nome}" (${folderLabel(folders, projects, a.origem)} / ${a.local ?? a.arquivo})?${aviso}`)) return;
          try {
            await window.agentops.deleteConfigFile(a.arquivo);
          } catch (err) {
            alert(errMsg(err));
            return;
          }
          await afterConfigChange();
          setSel((cur) => cur.tab === 'agentes' && ((cur.agentName === a.nome && samePath(cur.agentPasta, a.origem)) || cur.agentFile === a.arquivo) ? { tab: 'agentes' } : cur);
        }}
        onRemoveProject={async (p) => {
          if (!confirm(`Tirar o projeto "${p.nome}" do AgentOps? A pasta continua no disco; as conversas dele somem.`)) return;
          await window.agentops.deleteProject(p.id);
          await reloadProjects();
          setSel({ tab: 'projetos', novo: true });
        }}
      >
        <main className="relative z-[1] flex min-w-0 flex-1 flex-col pb-[5px] pr-[5px]">
          <div className={helpOpen ? 'hidden' : 'contents'}><Fragment key={remonta ? recarga : 'fixo'}>{content}</Fragment></div>
          {helpOpen && <HelpPage onBack={() => setHelpOpen(false)} />}
        </main>
      </Sidebar>

      <AccountsDialog open={accountsOpen} onOpenChange={setAccountsOpen} sessionLogin={session.login}
        onSignOut={async () => { setAccountsOpen(false); setSession(await window.agentops.signOut()); }} />
      <FirstRun open={firstRunOpen && !accountsOpen} onOpenChange={setFirstRunOpen} onAccounts={() => setAccountsOpen(true)} />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} projects={projects} chats={chats} agentChats={agentChats} config={config} onSelect={select} />
      <LoadResultDialog result={loadResult} onClose={() => setLoadResult(null)} />
      <PushDialog
        open={!!pushFolder}
        onOpenChange={(o) => { if (!o) setPushFolder(undefined); }}
        pasta={pushFolder}
        nome={folderLabel(folders, projects, pushFolder)}
        status={pushFolder ? statuses[pushFolder] ?? null : null}
        onDone={() => { if (pushFolder) void checkStatus(pushFolder, false); }}
      />
      <AddFolderDialog open={addFolderOpen} onOpenChange={setAddFolderOpen} onAdded={() => void folderAdded()}
        onRepo={() => { setRepoSetupOpen(true); if (sel.tab !== 'agentes' && sel.tab !== 'skills' && sel.tab !== 'workflows') setSel({ tab: 'agentes' }); }} />
      <ChooseFolderDialog open={teamOpen} onOpenChange={setTeamOpen} what="o time" confirm="Montar o time"
        title="Montar o time de caça a bugs"
        description="Cria, só se faltarem na pasta, os agentes cacador-de-bugs e revisor-preventivo e o workflow caca-bugs. Sem commit: revise na aba Agentes e envie quando quiser compartilhar."
        onConfirm={async (pasta) => {
          const criados = await window.agentops.createBugTeam('claude', pasta);
          await afterConfigChange();
          alert(criados.length
            ? `Criado em ${folderLabel(folders, projects, pasta)} (sem commit):\n${criados.join('\n')}`
            : 'O time já existe nessa pasta: cacador-de-bugs, revisor-preventivo e o workflow caca-bugs.');
        }} />
      <SupportTeamDialog open={supportOpen} onOpenChange={setSupportOpen} onDone={afterConfigChange} />
      <HubPublishDialog open={!!hubPublish} onOpenChange={(o) => { if (!o) setHubPublish(null); }} config={config} inicial={hubPublish ?? undefined}
        onPublished={(id) => { setHubPublish(null); setHubSinal((n) => n + 1); setHelpOpen(false); setSel({ tab: hubTab(tipoOfId(id)), hubKey: `a:${id}` }); setRecarga((n) => n + 1); }} />
      <HubServerDialog open={hubServerOpen} onOpenChange={setHubServerOpen}
        onSaved={() => { setHubSinal((n) => n + 1); if (noHub) setSel({ tab: hubTab(hubTipo), hubKey: 'inicio' }); setRecarga((n) => n + 1); }} />
      <HubNewProductDialog open={hubNewProductOpen} onOpenChange={setHubNewProductOpen}
        onCreated={(id) => { setHubSinal((n) => n + 1); setSel({ tab: hubTab(noHub ? hubTipo : 'agente'), hubKey: `p:${id}` }); }} />
    </div>
    </HubProvider>
    </NavProvider>
    </BrowserProvider>
    </FoldersProvider>
  );
}

/** Uma entrada do histórico de navegação. */
interface Local {
  sel: Selection;
  filtro: LogsFilter;
  periodo: LogPeriod;
  ajuda: boolean;
}
const HIST_MAX = 100;
const sameLocal = (a: Local, b: Local) => a.ajuda === b.ajuda && JSON.stringify([a.sel, a.filtro, a.periodo]) === JSON.stringify([b.sel, b.filtro, b.periodo]);

/** Conversa de um agente: pelo nome e pela pasta (o mesmo nome pode existir em duas pastas). */
function isAgentChat(c: Chat, nome: string, pasta?: string): boolean {
  return c.alvo.tipo === 'agente' && c.alvo.nome === nome && (!pasta || samePath(c.repoAgente, pasta));
}

function without(s: Set<string>, id: string): Set<string> {
  if (!s.has(id)) return s;
  const n = new Set(s);
  n.delete(id);
  return n;
}
