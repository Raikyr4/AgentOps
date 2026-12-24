// Processo principal do AgentOps: janela, dados locais e ponte (IPC) para a interface.

import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, join, relative } from 'node:path';
import { configPaths, readConfig, saveAgent, saveSkill, saveWorkflow, deleteFile, deleteSkill } from '../core/config.ts';
import { AGENTOPS_DIR, folderName, folderRoot, locate, normalizeFolder, readLibraries, samePath, scopedConfig, type AgentFolder } from '../core/library.ts';
import { Store } from '../core/db.ts';
import { cloneRepo, git, initRepo, isRepo, loadUpdates, remoteUrl, repoStatus } from '../core/git.ts';
import { Runner } from '../core/runner.ts';
import { prepareSkillBridge } from '../core/skill-bridge.ts';
import type { ProposalTarget } from '../core/planner.ts';
import { changesSince, fileDiff, snapshot } from '../core/changes.ts';
import { findTarget, isRiskyFile, parseTarget, stageBytes, stageFile, type Staged } from '../core/stage.ts';
import { appUpdate, installUpdate, startUpdater } from './updater.ts';
import { createSecrets } from './secrets.ts';
import { sonarModule } from './sonar.ts';
import { githubHandlers } from './github.ts';
import { scheduleModule } from './schedules.ts';
import { logsModule } from './logs.ts';
import { iconsModule } from './icons.ts';
import { browserModule } from './browser.ts';
import { agentToolsModule } from '../core/agent-tools.ts';
import { createSupportTeam, readSupportProfile, supportTeamPlan } from '../core/support-team.ts';
import { cleanProfile } from '../shared/support-profile.ts';
import { pythonStatus } from './python.ts';
import { caseSummaries } from '../core/cases.ts';
import { sessionHandlers } from './session.ts';
import { hubModule } from './hub.ts';
import type { Scheduler } from '../core/schedule.ts';
import {
  accountStatus, addAccount, appHome, listModels, loadAccounts, createUsageGate, readUsage, removeAccount, renameAccount, resolveAccountDir, runTurn, setDefaultAccount, startLogin,
} from '../engine/index.ts';
import type { LoginRun } from '../engine/login.ts';
import { chooseAccount, LIMITE_TROCA } from '../engine/switch.ts';
import { isPermissionLevel, type EngineEvent, type PermissionLevel } from '../engine/types.ts';
import { DEFAULT_APPROVAL_COMMANDS, parseApprovalCommands } from '../engine/approvals.ts';
import { parseReadFolders } from '../engine/host-permissions.ts';
import { findOnPath, isWin, killTree, spawnable } from '../engine/platform.ts';
import type { AccountInfo, AgentFolderInfo, AutoSwitchConfig, CliVersionInfo, ConfigRepo, UsageInfo, EngineName, ModelInfo, RunEvent } from '../shared/api.ts';

// Um app aberto pelo Finder/menu não herda o PATH do terminal: acrescenta onde os CLIs costumam ficar.
function widenPath(): void {
  const home = homedir();
  const extra = [
    join(home, '.local', 'bin'),
    ...(isWin
      ? [process.env.APPDATA && join(process.env.APPDATA, 'npm'), 'C:\\Program Files\\nodejs']
      : ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global', 'bin')]),
  ].filter((d): d is string => !!d && existsSync(d));
  const key = isWin && process.env.Path !== undefined ? 'Path' : 'PATH';
  const have = (process.env[key] ?? '').split(delimiter).filter(Boolean);
  process.env[key] = [...have, ...extra.filter((d) => !have.includes(d))].join(delimiter);
}
widenPath();

const DB_FILE = 'agentops.db';

let win: BrowserWindow | null = null;
let store: Store;
let runner: Runner;

// Pastas de agentes: cada agente, skill e workflow mora numa pasta escolhida ao criar (a de um
// projeto ou a de um repositório da equipe). Antes havia um repositório só (`configRepo`).
const REPO_KEY = 'configRepo';
const FOLDERS_KEY = 'pastasAgentes';
const folders = (): AgentFolder[] => store.getSetting<AgentFolder[]>(FOLDERS_KEY) ?? [];
const folderPaths = (): string[] => folders().map((f) => f.pasta);
const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
function addFolder(pasta: string, url?: string): AgentFolder {
  const p = normalizeFolder(pasta);
  if (!isDir(p)) throw new Error('A pasta não existe.');
  const lista = folders();
  const existente = lista.find((f) => samePath(f.pasta, p));
  if (existente) {
    if (url && !existente.url) store.setSetting(FOLDERS_KEY, lista.map((f) => (f === existente ? { ...f, url } : f)));
    return { ...existente, ...(url && !existente.url ? { url } : {}) };
  }
  const nova: AgentFolder = { pasta: p, ...(url ? { url } : {}) };
  store.setSetting(FOLDERS_KEY, [...lista, nova]);
  return nova;
}
/** Pasta já cadastrada (a interface não escolhe onde gravar fora da lista). */
function registered(pasta: string): string {
  const f = folders().find((x) => samePath(x.pasta, pasta));
  if (!f) throw new Error('Essa pasta não está na lista de pastas de agentes.');
  if (!existsSync(f.pasta)) throw new Error(`A pasta não existe mais: ${f.pasta}`);
  return f.pasta;
}
/** Pasta onde gravar um item novo: uma da lista ou a de um projeto (que entra na lista). */
function writableFolder(pasta: string): string {
  const f = folders().find((x) => samePath(x.pasta, pasta));
  if (f) return registered(f.pasta);
  const projeto = store.listProjects().find((p) => samePath(p.pasta, pasta));
  if (projeto) return addFolder(projeto.pasta).pasta;
  throw new Error('Escolha a pasta de um projeto ou uma pasta de agentes.');
}
/** Pasta da lista ou de um projeto, sem cadastrar (Carregar e Enviar no rodapé da conversa). */
function knownFolder(pasta: string): string {
  const f = folders().find((x) => samePath(x.pasta, pasta))?.pasta ?? store.listProjects().find((p) => samePath(p.pasta, pasta))?.pasta;
  if (!f) throw new Error('Pasta desconhecida.');
  if (!existsSync(f)) throw new Error(`A pasta não existe mais: ${f}`);
  return f;
}
/**
 * Pasta de projeto (agentes em .agentops/ dentro de um repositório de código): devolve o caminho do
 * .agentops relativo à raiz do repositório, para Carregar e Enviar não tocarem no código.
 */
async function projectGuard(dir: string): Promise<string | undefined> {
  const root = folderRoot(dir);
  if (samePath(root, dir)) return undefined;
  const topo = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
  return relative(topo, root).split(/[\\/]/).join('/');
}
/** Arquivos do `git status --porcelain` (relativos à raiz do repositório). */
const porcelainFiles = (out: string) => out.split('\n').map((l) => l.trimEnd()).filter(Boolean)
  .map((l) => l.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, ''));
const outside = (files: string[], prefixo: string) => files.filter((f) => f !== prefixo && !f.startsWith(`${prefixo}/`));
/** Onde ficam agentes, skills e workflows dentro da pasta (para contar só essas alterações). */
function configDirs(dir: string): string[] {
  const root = folderRoot(dir);
  return samePath(root, dir) ? ['agents', 'skills', 'workflows', 'plugins', 'casos'] : [relative(dir, root).split(/[\\/]/).join('/')];
}
/** Arquivo de agente, skill ou workflow: a pasta cadastrada que o contém e o caminho relativo. */
function located(arquivo: string): { pasta: string; root: string; rel: string } {
  const l = locate(folderPaths(), String(arquivo));
  if (!l) throw new Error('Arquivo fora das pastas de agentes.');
  return l;
}
/** Agentes, skills e workflows de todas as pastas. */
const allConfig = () => readLibraries(folderPaths());
const folderInfo = (f: AgentFolder): AgentFolderInfo => {
  const projeto = store.listProjects().find((p) => samePath(p.pasta, f.pasta));
  const root = folderRoot(f.pasta);
  return { ...f, nome: projeto?.nome ?? folderName(f.pasta), local: relative(f.pasta, root).split(/[\\/]/).join('/') || '.', existe: existsSync(f.pasta), projetoId: projeto?.id };
};
/**
 * Uma vez só: o repositório único de antes (`configRepo`) vira a primeira pasta de agentes, e as
 * conversas de agente que eram dele passam a apontar para a pasta.
 */
function migrateConfigRepo(): void {
  if (store.getSetting<AgentFolder[]>(FOLDERS_KEY) !== undefined) return;
  const antigo = store.getSetting<ConfigRepo>(REPO_KEY);
  const lista: AgentFolder[] = [];
  if (antigo?.pasta) {
    const pasta = normalizeFolder(antigo.pasta);
    lista.push({ pasta, ...(antigo.url ? { url: antigo.url } : {}) });
    store.moveAgentChats(antigo.url || antigo.pasta, pasta);
  }
  store.setSetting(FOLDERS_KEY, lista);
}
/** Pasta de projeto com .agentops/ entra na lista de pastas de agentes (sem perguntar). */
function discoverFolder(pasta: string): void {
  if (folders().some((f) => samePath(f.pasta, pasta))) return;
  if (isDir(join(pasta, AGENTOPS_DIR))) addFolder(pasta);
}
/** Onde o Planejar grava um workflow novo: a pasta do projeto da conversa (que entra na lista). */
function proposalTarget(chatId: string): ProposalTarget {
  const chat = store.getChat(chatId);
  const projeto = chat?.projetoId ? store.getProject(chat.projetoId) : undefined;
  const pasta = projeto ? addFolder(projeto.pasta).pasta : chat?.repoAgente ? registered(chat.repoAgente) : undefined;
  if (!pasta) throw new Error('Esta conversa não tem pasta para gravar o workflow.');
  return { config: scopedConfig(allConfig(), pasta), root: folderRoot(pasta), pasta };
}

// Anexos do chat: cópias dos arquivos, para o agente ler sem mexer no projeto.
const attachmentsRoot = () => join(appHome(), 'anexos');

/** Pasta onde o agente do chat trabalha (a do projeto, ou a própria do chat de agente). */
function chatCwd(chatId: string): string | undefined {
  const chat = store.getChat(chatId);
  if (!chat) return undefined;
  if (chat.repoAgente) {
    const antiga = join(app.getPath('userData'), 'agent-chats', chat.id);
    return existsSync(antiga) ? antiga : chat.repoAgente;
  }
  return chat.projetoId ? store.getProject(chat.projetoId)?.pasta : undefined;
}

let scheduler: Scheduler | undefined;
let logsMod: ReturnType<typeof logsModule> | undefined;
let sonarMod: ReturnType<typeof sonarModule> | undefined;
let browserMod: ReturnType<typeof browserModule> | undefined;
let toolsMod: ReturnType<typeof agentToolsModule> | undefined;

function emit(ev: RunEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send('run-event', ev);
  trackForNotification(ev);
  scheduler?.onEvent(ev);
}

// Notificação do sistema quando uma execução longa termina com a janela em segundo plano.
const NOTIFY_AFTER_MS = 30_000;
const runStarted = new Map<string, number>();
const runFailed = new Set<string>();
function trackForNotification(ev: RunEvent): void {
  if (ev.tipo === 'inicio' && !runStarted.has(ev.chatId)) runStarted.set(ev.chatId, Date.now());
  if (ev.tipo === 'mensagem' && ev.mensagem.papel === 'error') runFailed.add(ev.chatId);
  // Pergunta no fim do turno (bloco `pergunta`) ou no meio dele (cartão "O agente perguntou").
  const pergunta = ev.tipo === 'mensagem' ? ev.mensagem.pergunta?.pergunta
    : ev.tipo === 'approval' && ev.pedido?.tipo === 'pergunta' ? ev.pedido.perguntas?.[0]?.question ?? 'O agente fez uma pergunta.' : undefined;
  const aprovar = ev.tipo === 'approval' && !!ev.pedido && ev.pedido.tipo !== 'pergunta';
  if (ev.tipo !== 'fim' && !pergunta && !aprovar) return;
  const inicio = runStarted.get(ev.chatId);
  const falhou = runFailed.has(ev.chatId);
  if (ev.tipo !== 'approval') { // cartão no meio do turno: o aviso de "terminou" ainda vem no fim
    runStarted.delete(ev.chatId);
    runFailed.delete(ev.chatId);
  }
  if ((!pergunta && !aprovar && (!inicio || Date.now() - inicio < NOTIFY_AFTER_MS || store.getPause(ev.chatId))) || !Notification.isSupported()) return;
  if (!pergunta && !aprovar && win && !win.isDestroyed() && win.isFocused()) return;
  const chat = store.getChat(ev.chatId);
  if (!chat) return;
  const quem = chat.alvo.tipo === 'workflow' ? `Workflow ${chat.alvo.nome}` : chat.alvo.tipo === 'agente' ? chat.alvo.nome : chat.alvo.motor;
  const n = new Notification({
    title: aprovar ? `${quem} aguarda aprovação` : pergunta ? `${quem} precisa de você` : falhou ? `${quem}: terminou com erro` : `${quem} terminou`,
    body: pergunta ?? chat.titulo,
    icon: join(import.meta.dirname, '../../resources/icon.png'),
  });
  n.on('click', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    const current = store.getChat(chat.id);
    if (current && (!current.repoAgente || folders().some((f) => samePath(f.pasta, current.repoAgente)))) {
      win.webContents.send('open-chat', { chatId: current.id, projetoId: current.projetoId, alvo: current.alvo });
    }
  });
  n.show();
}

// Catálogo de modelos: guardado nos ajustes para abrir rápido; a interface pede a versão nova ao abrir.
const modelCache = new Map<string, Promise<ModelInfo[]>>();
function modelsFor(motor: EngineName, dir: string | undefined, atualizar: boolean): Promise<ModelInfo[]> {
  const key = `modelos:${motor}:${dir ?? ''}`;
  const cached = modelCache.get(key);
  if (cached && !atualizar) return cached;
  const saved = atualizar ? undefined : store.getSetting<ModelInfo[]>(key);
  const p = saved?.length
    ? Promise.resolve(saved)
    : listModels(motor, dir).then((list) => {
      if (list.length) store.setSetting(key, list);
      return list;
    });
  modelCache.set(key, p);
  return p;
}

// Limites de uso: o ritmo das leituras e a última boa ficam no usage-gate. A última boa de cada conta
// fica nos ajustes (só porcentagens e datas), para o anel não abrir vazio se a primeira leitura falhar.
const USO_KEY = 'usoLido';
const usageGate = createUsageGate(Date.now, { onChange: (boas) => { try { store?.setSetting(USO_KEY, boas); } catch { /* banco fechando */ } } });
const usageKey = (motor: EngineName, dir: string | undefined) => `${motor}:${(dir ?? '').replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()}`;

/** Turno com o uso que o CLI informa no meio dele: atualiza a leitura da conta e avisa a tela. */
async function* withLimits(motor: EngineName, dir: string | undefined, turn: AsyncIterable<EngineEvent>): AsyncGenerator<EngineEvent> {
  for await (const ev of turn) {
    if (ev.type === 'limits') {
      if (usageGate.patch(usageKey(motor, dir), motor, ev.janelas)) sendToUi('usage-changed', null);
      continue;
    }
    yield ev;
  }
}
const emailCache = new Map<string, string>();
/** E-mail da conta pelo status do CLI; só guarda quando achou (conta logada depois também aparece). */
async function emailOf(motor: EngineName, dir: string | undefined): Promise<string | undefined> {
  const key = `${motor}:${dir ?? ''}`;
  const hit = emailCache.get(key);
  if (hit) return hit;
  const email = await accountStatus(motor, dir).then((s) => s.email).catch(() => undefined);
  if (email) emailCache.set(key, email);
  return email;
}
function usageFor(motor: EngineName, dir: string | undefined, atualizar: boolean): Promise<UsageInfo> {
  return usageGate.get(usageKey(motor, dir), () => readUsage(motor, dir), atualizar);
}

// Teto de permissão dos agentes nesta máquina (nunca vai para o Git). Padrão: editar.
const PERM_KEY = 'permissaoMaxima';
const APPROVAL_COMMANDS_KEY = 'comandosComAprovacao';
// Pastas que os agentes leem sem o cartão Aprovar leitura (Contas > Leitura liberada; só desta máquina).
const READ_FOLDERS_KEY = 'leituraLiberada';
/** Modelos das ferramentas da equipe (scripts e guias), copiados para a pasta de agentes pelo assistente do time de suporte. */
const SUPPORT_TOOLS_PATH = join(import.meta.dirname, '../../resources/support-tools');

const approvalCommands = () => store.getSetting<string[]>(APPROVAL_COMMANDS_KEY) ?? [...DEFAULT_APPROVAL_COMMANDS];
const readFolders = (): string[] => {
  const v = store.getSetting<unknown>(READ_FOLDERS_KEY);
  try { return parseReadFolders(Array.isArray(v) ? v : []); } catch { return []; }
};
const permissionCeiling = (): PermissionLevel => {
  const v = store.getSetting<string>(PERM_KEY);
  return isPermissionLevel(v) ? v : 'editar';
};

// Troca automática de conta perto do limite: configurável na tela de Contas (dados locais).
const SWITCH_KEY = 'trocaConta';
const autoSwitch = (): AutoSwitchConfig => ({ ativo: true, limite: LIMITE_TROCA, ...store.getSetting<Partial<AutoSwitchConfig>>(SWITCH_KEY) });

/** Uso para decidir a troca: espera no máximo 8 s (sem leitura, fica na conta padrão). */
function usageQuick(motor: EngineName, dir: string | undefined): Promise<UsageInfo | undefined> {
  return Promise.race([
    usageFor(motor, dir, false),
    new Promise<undefined>((r) => setTimeout(() => r(undefined), 8_000)),
  ]);
}

async function turnAccount(motor: EngineName, preferir?: string, escolhida?: string): Promise<{ dir?: string; aviso?: string }> {
  const data = await loadAccounts();
  // Conta escolhida no chat: vale sem troca automática (se ela sumiu, volta ao automático).
  if (escolhida && data[motor]?.accounts[escolhida]) return { dir: resolveAccountDir(data, motor, escolhida) };
  const cfg = autoSwitch();
  if (!cfg.ativo) return { dir: resolveAccountDir(data, motor) };
  const c = await chooseAccount(data, motor, (dir) => usageQuick(motor, dir), { preferir, limite: cfg.limite });
  return { dir: c.dir, aviso: c.aviso };
}

// Contas: nome vazio é o login padrão da máquina (~/.claude, ~/.codex), sem pasta própria.
const MACHINE_HOME: Record<EngineName, string> = { claude: join(homedir(), '.claude'), codex: join(homedir(), '.codex') };

async function accountDir(motor: EngineName, nome: string): Promise<string | undefined> {
  if (!nome) return undefined;
  return resolveAccountDir(await loadAccounts(), motor, nome);
}

// Logins em andamento (um por conta), para colar código e cancelar.
const logins = new Map<string, LoginRun>();

function sendToUi(canal: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(canal, payload);
}

/** Roda um comando curto e devolve a saída (versão do CLI, npm view...). */
function capture(bin: string, args: string[], timeoutMs = 20_000): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let target;
    try { target = spawnable(bin, args); } catch { resolve({ code: -1, out: '' }); return; }
    const child = spawn(target.file, target.args, { env: { ...process.env, ...target.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { if (child.pid) killTree(child.pid); }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (c: string) => { out += c; });
    child.stderr.setEncoding('utf8').on('data', (c: string) => { out += c; });
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, out }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

const NPM_PACKAGE: Record<EngineName, string> = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' };
const semver = (s: string) => s.match(/\d+\.\d+\.\d+/)?.[0];
const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
};

/** Última versão publicada no npm (registro público, só o nome do pacote vai na URL). */
async function latestVersion(pkg: string): Promise<string | undefined> {
  try {
    const r = await fetch(`https://registry.npmjs.org/${pkg.replace('/', '%2F')}/latest`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return undefined;
    return semver(String(((await r.json()) as { version?: unknown }).version ?? ''));
  } catch {
    return undefined;
  }
}

/** O npm no Windows é um .cmd que o spawnable não abre: roda o npm-cli.js com o Node do Electron. */
function npmBin(): string {
  const npm = findOnPath('npm');
  if (isWin && npm) {
    const cli = join(npm, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (existsSync(cli)) return cli;
  }
  return 'npm';
}

async function cliVersion(motor: EngineName): Promise<CliVersionInfo> {
  if (!findOnPath(motor)) return { instalado: false };
  const [atual, ultima] = await Promise.all([
    capture(motor, ['--version']).then((r) => semver(r.out)),
    latestVersion(NPM_PACKAGE[motor]),
  ]);
  return { instalado: true, versao: atual, ultima, desatualizado: !!(atual && ultima && newer(ultima, atual)) };
}

type Handler = (...args: any[]) => unknown;
const handlers: Record<string, Handler> = {
  // Pastas de agentes ------------------------------------------------------------
  agentFolders: () => folders().map(folderInfo),
  addAgentFolder: (pasta: string) => folderInfo(addFolder(pasta)),
  removeAgentFolder: (pasta: string) => {
    store.setSetting(FOLDERS_KEY, folders().filter((f) => !samePath(f.pasta, pasta)));
  },
  defaultRepoDir: (url: string) => {
    const nome = basename(String(url).trim().replace(/[\\/]+$/, '').replace(/\.git$/, '')) || 'config';
    return join(appHome(), 'repos', nome.replace(/[^\w.-]/g, '-'));
  },
  cloneRepo: async (url: string, pasta: string) => {
    await cloneRepo(url, pasta);
    return folderInfo(addFolder(pasta, url.trim()));
  },
  createRepo: async (pasta: string, url?: string) => {
    await initRepo(pasta, url);
    return folderInfo(addFolder(pasta, url?.trim() || undefined));
  },
  useRepo: async (pasta: string) => {
    const url = (await isRepo(pasta)) ? await remoteUrl(pasta) : undefined;
    return folderInfo(addFolder(pasta, url));
  },
  config: () => allConfig(),
  // Sem Git: null (a interface não oferece Carregar nem Enviar).
  repoStatus: async (pasta: string, fetch: boolean) => {
    const dir = knownFolder(pasta);
    if (!(await isRepo(dir))) return null;
    return repoStatus(dir, fetch, configDirs(dir));
  },
  loadUpdates: async (pasta: string) => {
    const dir = knownFolder(pasta);
    const guarda = await projectGuard(dir);
    if (guarda) {
      // Numa pasta de projeto o pull é do repositório do projeto: não mexe em edições do código.
      const fora = outside(porcelainFiles(await git(dir, ['status', '--porcelain', '--untracked-files=no'])), guarda);
      if (fora.length) throw new Error(`Há alterações no projeto fora de ${guarda}/ (${fora.slice(0, 3).join(', ')}${fora.length > 3 ? '...' : ''}). Faça commit ou guarde antes de Carregar.`);
    }
    return loadUpdates(folderRoot(dir));
  },
  pushChanges: async (pasta: string, mensagem: string) => {
    const dir = knownFolder(pasta);
    const root = folderRoot(dir);
    const guarda = await projectGuard(dir);
    if (guarda) {
      // Numa pasta de projeto, o envio não pode levar junto commits do código.
      const st = await repoStatus(dir, false);
      if (!st.hasUpstream) throw new Error('Este branch ainda não existe no remoto. Publique o branch pelo fluxo normal do projeto antes de enviar os agentes.');
      const fora = outside((await git(dir, ['log', '@{u}..HEAD', '--name-only', '--format='])).split('\n').map((l) => l.trim()).filter(Boolean), guarda);
      if (fora.length) throw new Error(`Há commits do projeto ainda não enviados (${fora.slice(0, 3).join(', ')}${fora.length > 3 ? '...' : ''}). Envie pelo fluxo normal do projeto; o AgentOps só envia agentes, skills e workflows.`);
    }
    // Só os arquivos de agentes, skills e workflows (numa pasta de projeto, o .agentops dela).
    const paths = configPaths(root).map((x) => relative(dir, join(root, x)).split(/[\\/]/).join('/'));
    if (!paths.length) throw new Error('Nada de agentes, skills ou workflows nesta pasta.');
    await git(dir, ['add', '-A', '--', ...paths]);
    const staged = (await git(dir, ['diff', '--cached', '--name-only'])).trim();
    if (staged) await git(dir, ['commit', '-m', mensagem.trim() || 'Atualiza agentes e workflows', '--', ...paths]);
    // Repositório criado aqui ainda não tem branch no remoto: o primeiro envio cria e liga.
    if ((await repoStatus(dir, false)).hasUpstream) await git(dir, ['push'], 300_000);
    else if (await remoteUrl(dir)) await git(dir, ['push', '-u', 'origin', 'HEAD'], 300_000);
    else throw new Error('Este repositório não tem remoto. Crie o repositório no GitHub e rode: git remote add origin <url>');
  },
  saveAgent: (pasta: string, a, antigo?: string) => {
    if (antigo) {
      const l = located(antigo);
      const anterior = readConfig(l.root).agents.find((agent) => agent.arquivo === l.rel);
      const rel = saveAgent(l.root, a, l.rel);
      if (anterior && anterior.nome !== a.nome) store.renameChatAgent(l.pasta, anterior.nome, a.nome);
      return join(l.root, rel).split(/[\\/]/).join('/');
    }
    const dir = writableFolder(pasta);
    const root = folderRoot(dir);
    return join(root, saveAgent(root, a)).split(/[\\/]/).join('/');
  },
  saveWorkflow: (pasta: string, w, antigo?: string) => {
    const l = antigo ? located(antigo) : undefined;
    const root = l?.root ?? folderRoot(writableFolder(pasta));
    return join(root, saveWorkflow(root, w, l?.rel)).split(/[\\/]/).join('/');
  },
  deleteConfigFile: (arquivo: string) => {
    const l = located(arquivo);
    deleteFile(l.root, l.rel);
  },
  saveSkill: (pasta: string, k, antigo?: string) => {
    const l = antigo ? located(antigo) : undefined;
    const root = l?.root ?? folderRoot(writableFolder(pasta));
    return join(root, saveSkill(root, k, l?.rel)).split(/[\\/]/).join('/');
  },
  deleteSkill: (arquivo: string) => {
    const l = located(arquivo);
    deleteSkill(l.root, l.rel);
  },

  // Projetos e chats -------------------------------------------------------------
  projects: () => store.listProjects(),
  addProject: (pasta: string, nome?: string) => {
    if (!existsSync(pasta)) throw new Error('A pasta não existe.');
    const existente = store.findProjectByFolder(pasta);
    if (existente) return existente;
    const p = store.addProject(nome?.trim() || basename(pasta), pasta);
    discoverFolder(p.pasta);
    return p;
  },
  renameProject: (id: string, nome: string) => store.renameProject(id, nome),
  deleteProject: (id: string) => {
    for (const c of store.listChats(id)) runner.cancel(c.id);
    store.deleteProject(id);
  },
  projectBranch: async (projetoId: string) => {
    const project = store.getProject(projetoId);
    if (!project) return undefined;
    return git(project.pasta, ['branch', '--show-current'], 5000).then((branch) => branch.trim() || undefined).catch(() => undefined);
  },
  chats: (projetoId: string) => store.listChats(projetoId),
  agentChats: () => folderPaths().flatMap((p) => store.listAgentChats(p)).sort((a, b) => b.atualizadoEm - a.atualizadoEm),
  createChat: (projetoId: string, alvo, modelo?: string) => store.createChat(projetoId, alvo, modelo),
  createAgentChat: (pasta: string, nome: string, modelo?: string, esforco?: string) => {
    const dir = registered(pasta);
    if (!allConfig().agents.some((a) => a.nome === nome && samePath(a.origem, dir))) throw new Error('Agente não encontrado.');
    return store.createAgentChat(dir, nome, modelo, esforco);
  },
  updateChat: (id: string, patch, descartarPausa) => {
    if (patch.alvo && JSON.stringify(store.getChat(id)?.alvo) !== JSON.stringify(patch.alvo)) {
      if (runner.isRunning(id)) throw new Error('Esta conversa já está rodando.');
      const pausa = store.getPause(id);
      if (pausa && pausa.mensagemId !== descartarPausa) throw new Error('Confirme o descarte da pergunta pendente.');
      if (pausa) runner.discardPause(id);
    }
    return store.updateChat(id, patch);
  },
  deleteChat: (id: string) => {
    if (store.getChat(id)?.repoAgente && runner.isRunning(id)) throw new Error('Pare a conversa antes de apagar.');
    runner.cancel(id);
    store.deleteChat(id);
    rmSync(join(attachmentsRoot(), String(id).replace(/[^\w-]/g, '_')), { recursive: true, force: true });
  },
  messages: (chatId: string) => store.listMessages(chatId),
  searchMessages: (termo: string) => store.searchMessages(String(termo ?? ''), 40, folderPaths()),
  fileDiff: async (projetoId: string, caminho: string) => {
    const p = store.getProject(projetoId);
    if (!p) throw new Error('Projeto não encontrado.');
    if (/^([\\/]|[a-z]:)|(^|[\\/])\.\.([\\/]|$)/i.test(caminho)) throw new Error('Caminho fora do projeto.');
    return fileDiff(git, p.pasta, caminho);
  },
  send: (chatId: string, texto: string) => {
    // Rodando: a mensagem vai para a fila. Não espera a resposta: ela chega em streaming pelos eventos.
    void runner.submit(chatId, texto).catch((err) => {
      emit({ tipo: 'mensagem', chatId, mensagem: store.addMessage({ chatId, papel: 'error', texto: (err as Error).message }) });
      emit({ tipo: 'fim', chatId });
    });
  },
  rerun: (chatId: string, passo: number, descartarPausa?: string) => {
    if (runner.isRunning(chatId)) throw new Error('Esta conversa já está rodando.');
    const pausa = store.getPause(chatId);
    if (pausa && pausa.mensagemId !== descartarPausa) throw new Error('Confirme o descarte da pergunta pendente.');
    void runner.rerun(chatId, passo).catch((err) => {
      emit({ tipo: 'mensagem', chatId, mensagem: store.addMessage({ chatId, papel: 'error', texto: (err as Error).message }) });
      emit({ tipo: 'fim', chatId });
    });
  },
  pause: (chatId: string) => {
    const pausa = store.getPause(chatId);
    if (!pausa) return;
    const wf = pausa.workflow;
    return { mensagemId: pausa.mensagemId, workflow: wf && { definicao: wf.definicao, passo: wf.passo } };
  },
  discardPause: (chatId: string) => runner.discardPause(chatId),
  confirmProposal: (chatId: string, mensagemId: string, resumo: string) => {
    const { chat, execucao } = runner.confirmProposal(chatId, proposalTarget(chatId), mensagemId, resumo);
    void execucao.catch((err) => {
      emit({ tipo: 'mensagem', chatId, mensagem: store.addMessage({ chatId, papel: 'error', texto: (err as Error).message }) });
    });
    return chat;
  },
  cancel: (chatId: string) => runner.cancel(chatId),
  running: () => runner.runningChats(),
  pendingApproval: (chatId: string) => runner.pendingApproval(chatId) ?? null,
  answerApproval: (chatId: string, id: string, approved: boolean) => runner.answerApproval(chatId, id, approved === true),
  answerQuestion: (chatId: string, id: string, respostas: Record<string, string> | null) => runner.answerQuestion(chatId, id, respostas && typeof respostas === 'object' ? respostas : null),
  nativeSkills: () => runner.nativeSkills(),
  liveState: (chatId: string) => runner.liveState(chatId) ?? null,
  queue: (chatId: string) => runner.queue(chatId),
  unqueue: (chatId: string, id: string) => runner.unqueue(chatId, id),
  steerNow: (chatId: string, id: string) => runner.steerNow(chatId, id),

  // Contas -----------------------------------------------------------------------
  accounts: async () => {
    const data = await loadAccounts();
    const out: AccountInfo[] = [];
    for (const motor of ['claude', 'codex'] as EngineName[]) {
      const entry = data[motor];
      for (const nome of Object.keys(entry?.accounts ?? {})) {
        out.push({ motor, nome, pasta: resolveAccountDir(data, motor, nome)!, padrao: entry?.default === nome });
      }
      // Sem contas cadastradas, vale o login padrão da máquina: aparece como uma linha própria.
      if (!Object.keys(entry?.accounts ?? {}).length) out.push({ motor, nome: '', pasta: MACHINE_HOME[motor], padrao: true, maquina: true });
    }
    return out;
  },
  accountStatus: async (motor: EngineName, nome: string) => {
    const dir = await accountDir(motor, nome);
    return accountStatus(motor, dir).catch((err) => ({ loggedIn: false, detail: (err as Error).message }));
  },
  addAccount: async (motor: EngineName, nome: string, pasta?: string) => {
    await addAccount(motor, nome, pasta?.trim() || undefined);
  },
  removeAccount: (motor: EngineName, nome: string) => removeAccount(motor, nome),
  renameAccount: async (motor: EngineName, nome: string, novo: string) => {
    if (logins.has(`${motor}/${nome}`)) throw new Error('Espere o login desta conta terminar para renomear.');
    const data = await renameAccount(motor, nome, novo.trim());
    const outro: EngineName = motor === 'claude' ? 'codex' : 'claude';
    store.renameChatAccount(motor, nome, novo.trim(), !data[outro]?.accounts[nome]);
  },
  setDefaultAccount: (motor: EngineName, nome: string) => setDefaultAccount(motor, nome),
  // Login: o CLI oficial roda em segundo plano, abre o navegador e o AgentOps
  // só mostra o progresso (endereço, código do dispositivo, pedido de código colado).
  loginAccount: async (motor: EngineName, nome: string, opcoes?: { dispositivo?: boolean }) => {
    const dir = await accountDir(motor, nome);
    if (dir) mkdirSync(dir, { recursive: true });
    const key = `${motor}/${nome}`;
    logins.get(key)?.cancel();
    const run = startLogin(motor, dir, {
      device: !!opcoes?.dispositivo,
      onProgress: (p) => sendToUi('login-progress', { motor, nome, ...p }),
    });
    logins.set(key, run);
    try {
      await run.done;
      // Conta nova logada: o catálogo de modelos pode ter mudado.
      for (const k of [...modelCache.keys()]) if (k.startsWith(`modelos:${motor}:`)) modelCache.delete(k);
      usageGate.clear();
    } finally {
      if (logins.get(key) === run) logins.delete(key);
    }
  },
  loginSubmit: async (motor: EngineName, nome: string, codigo: string) => {
    logins.get(`${motor}/${nome}`)?.submit(codigo);
  },
  loginCancel: async (motor: EngineName, nome: string) => {
    logins.get(`${motor}/${nome}`)?.cancel();
  },
  logoutAccount: async (motor: EngineName, nome: string) => {
    const dir = await accountDir(motor, nome);
    const target = spawnable(motor, motor === 'claude' ? ['auth', 'logout'] : ['logout']);
    await new Promise<void>((resolve) => {
      const env: NodeJS.ProcessEnv = { ...process.env, ...target.env };
      if (dir) env[motor === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'] = dir;
      spawn(target.file, target.args, { env, windowsHide: true, stdio: 'ignore' }).on('close', () => resolve()).on('error', () => resolve());
    });
    usageGate.clear();
  },
  cliVersions: async () => {
    const [claude, codex] = await Promise.all([cliVersion('claude'), cliVersion('codex')]);
    return { claude, codex };
  },
  // Atualiza o CLI oficial (pedido explícito do usuário, pelo botão "Atualizar").
  updateCli: async (motor: EngineName) => {
    const r = motor === 'claude'
      ? await capture('claude', ['update'], 5 * 60_000)
      : await capture(npmBin(), ['install', '-g', `${NPM_PACKAGE.codex}@latest`], 5 * 60_000);
    if (r.code !== 0) throw new Error(r.out.trim().split('\n').slice(-3).join('\n') || `Falhou (código ${r.code}).`);
    modelCache.clear();
    usageGate.clear();
    return cliVersion(motor);
  },
  models: async (atualizar?: boolean) => {
    const data = await loadAccounts();
    const dir = (m: EngineName) => { try { return resolveAccountDir(data, m); } catch { return undefined; } };
    const [claude, codex] = await Promise.all([modelsFor('claude', dir('claude'), !!atualizar), modelsFor('codex', dir('codex'), !!atualizar)]);
    return { claude, codex };
  },
  usage: async (atualizar?: boolean) => {
    const data = await loadAccounts();
    // Uma leitura por conta cadastrada; sem contas, o login padrão da máquina.
    const reads = (m: EngineName): Promise<UsageInfo[]> => {
      const nomes = Object.keys(data[m]?.accounts ?? {});
      if (!nomes.length) return Promise.all([usageFor(m, undefined, !!atualizar).then(async (u) => ({ ...u, email: await emailOf(m, undefined) }))]);
      return Promise.all(nomes.map(async (nome) => {
        let dir: string | undefined;
        try { dir = resolveAccountDir(data, m, nome); } catch { /* conta sem pasta: lê o padrão */ }
        const [u, email] = await Promise.all([usageFor(m, dir, !!atualizar), emailOf(m, dir)]);
        return { ...u, conta: nome, email, pasta: dir };
      }));
    };
    const [claude, codex] = await Promise.all([reads('claude'), reads('codex')]);
    return { claude, codex };
  },
  permissionCeiling: () => permissionCeiling(),
  approvalCommands,
  setApprovalCommands: (value: unknown) => {
    const commands = parseApprovalCommands(value);
    store.setSetting(APPROVAL_COMMANDS_KEY, commands);
    return commands;
  },
  readFolders: () => readFolders(),
  setReadFolders: (value: unknown) => {
    const pastas = parseReadFolders(value);
    const faltando = pastas.filter((p) => { try { return !statSync(p).isDirectory(); } catch { return true; } });
    if (faltando.length) throw new Error(`Pasta não encontrada neste computador: ${faltando.join(', ')}`);
    store.setSetting(READ_FOLDERS_KEY, pastas);
    return pastas;
  },
  setPermissionCeiling: (nivel: string) => {
    if (!isPermissionLevel(nivel)) throw new Error('Nível de permissão inválido.');
    store.setSetting(PERM_KEY, nivel);
    return nivel;
  },
  autoSwitch: () => autoSwitch(),
  setAutoSwitch: (c: Partial<AutoSwitchConfig>) => {
    const atual = autoSwitch();
    const limite = Math.round(Number(c.limite ?? atual.limite));
    const next: AutoSwitchConfig = {
      ativo: c.ativo ?? atual.ativo,
      limite: Number.isFinite(limite) ? Math.max(50, Math.min(99, limite)) : atual.limite,
    };
    store.setSetting(SWITCH_KEY, next);
    return next;
  },
  engines: () => ({ claude: !!findOnPath('claude'), codex: !!findOnPath('codex') }),

  // Anexos e links do chat ---------------------------------------------------------
  pickAttachments: async (chatId: string): Promise<Staged[]> => {
    const r = await dialog.showOpenDialog(win!, { title: 'Anexar arquivos', properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths.map((f) => stageFile(attachmentsRoot(), chatId, f));
  },
  stageAttachments: (chatId: string, caminhos: string[]): Staged[] =>
    (Array.isArray(caminhos) ? caminhos : []).filter((c) => typeof c === 'string' && c).map((c) => stageFile(attachmentsRoot(), chatId, c)),
  stageAttachmentData: (chatId: string, nome: string, bytes: ArrayBuffer): Staged =>
    stageBytes(attachmentsRoot(), chatId, String(nome), new Uint8Array(bytes)),
  openTarget: async (chatId: string, alvo: string) => {
    const t = parseTarget(alvo);
    if (t.tipo === 'url') return void (await shell.openExternal(t.url));
    const caminho = findTarget(chatCwd(chatId), t.candidatos);
    if (!caminho) throw new Error(`Não achei ${t.candidatos[0]}.`);
    // Programas e scripts não rodam por clique: o AgentOps só mostra onde estão.
    if (isRiskyFile(caminho) && !statSync(caminho).isDirectory()) return shell.showItemInFolder(caminho);
    const erro = await shell.openPath(caminho);
    if (erro) throw new Error(erro);
  },
  resolveTarget: (chatId: string, alvo: string): string | null => {
    try {
      const t = parseTarget(alvo);
      return t.tipo === 'arquivo' ? findTarget(chatCwd(chatId), t.candidatos) ?? null : null;
    } catch {
      return null;
    }
  },

  // Sistema ----------------------------------------------------------------------
  pickFolder: async (titulo?: string) => {
    const r = await dialog.showOpenDialog(win!, { title: titulo ?? 'Escolher pasta', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  },
  openPath: async (pasta: string) => {
    await shell.openPath(pasta);
  },

  // Atualização do app -------------------------------------------------------------
  appUpdate: () => appUpdate(),
  installUpdate: () => installUpdate(),
};

/** Registra os handlers daqui e os dos módulos (que dependem do banco aberto). */
function registerIpc(extra: Record<string, Handler>): void {
  for (const [canal, fn] of Object.entries({ ...handlers, ...extra })) {
    ipcMain.handle(canal, async (_e, ...args) => {
      try {
        return await fn(...args);
      } catch (err) {
        // Só a mensagem atravessa: o Electron prefixa o resto com "Error invoking remote method".
        throw new Error((err as Error).message);
      }
    });
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    show: false,
    backgroundColor: '#0d0d0d',
    title: 'AgentOps',
    // Ícone da janela e da barra de tarefas (no macOS quem manda é o pacote do app).
    icon: join(import.meta.dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    // Moldura própria: a barra de título vira parte da interface (área de arrastar no topo).
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarOverlay: { color: '#0d0d0d', symbolColor: '#979797', height: 38 } }),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    win = null;
    browserMod?.windowClosed();
    runner.denyApprovals();
  });
  win.webContents.on('render-process-gone', () => runner.denyApprovals());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}

// Uma instância só por perfil: abrir de novo (atalho, barra de tarefas, notificação) traz a janela que já
// está aberta, em vez de subir uma segunda cópia com a própria janela, agenda e coleta.
const primeiraInstancia = app.requestSingleInstanceLock();
if (!primeiraInstancia) app.quit();
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

app.whenReady().then(() => {
  if (!primeiraInstancia) return;
  // No Windows, as notificações saem com o nome do app (o mesmo appId do instalador).
  if (isWin) app.setAppUserModelId('dev.agentops.app');
  store = new Store(join(app.getPath('userData'), DB_FILE));
  usageGate.seed(store.getSetting<Record<string, UsageInfo>>(USO_KEY));
  migrateConfigRepo();
  // Projeto que já veio com agentes (.agentops/ no repositório, de um git pull): entra na lista.
  for (const p of store.listProjects()) discoverFolder(p.pasta);
  runner = new Runner({
    store,
    agentChatDir: (chat) => {
      // Conversa de antes das pastas de agentes: continua na pasta própria onde a sessão começou.
      const antiga = join(app.getPath('userData'), 'agent-chats', chat.id);
      if (existsSync(antiga)) return antiga;
      if (!chat.repoAgente || !isDir(chat.repoAgente)) throw new Error('A pasta deste agente não existe mais.');
      return chat.repoAgente;
    },
    config: () => allConfig(),
    plannerConfig: (origem) => ({ config: scopedConfig(allConfig(), origem), repo: folderPaths() }),
    runTurn: (opts) => {
      // O Claude só lê fora da pasta do projeto se a pasta for liberada: os anexos ficam em ~/.agentops/anexos.
      const anexos = attachmentsRoot();
      mkdirSync(anexos, { recursive: true });
      return withLimits(opts.engine, opts.accountDir, runTurn({ ...opts, addDirs: [...(opts.addDirs ?? []), anexos] }));
    },
    accountDir: turnAccount,
    permissionCeiling,
    approvalCommands,
    readFolders,
    agentContext: (agent, cwd) => [logsMod?.agentContext(agent), sonarMod?.agentContext(agent, cwd)].filter(Boolean).join('\n\n') || undefined,
    browserAccess: (req) => {
      if (!browserMod) throw new Error('o navegador ainda não abriu.');
      return browserMod.access(req);
    },
    toolsAccess: (req) => toolsMod?.access(req),
    canApprove: () => !!win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isCrashed(),
    skillBridge: prepareSkillBridge,
    changes: {
      snapshot: (cwd) => snapshot(git, cwd),
      since: (cwd, antes) => changesSince(git, cwd, antes),
    },
    emit,
  });
  const secrets = createSecrets(store);
  const agenda = scheduleModule({ store, runner, config: () => allConfig(), notify: () => sendToUi('schedules-changed', null) });
  scheduler = agenda.scheduler;
  logsMod = logsModule({
    store,
    secrets,
    arquivo: join(app.getPath('userData'), 'logs.db'),
    runner,
    config: () => allConfig(),
    folderRoot: (pasta) => folderRoot(writableFolder(pasta)),
    notify: () => sendToUi('logs-changed', null),
    progress: (estado) => sendToUi('logs-progress', estado),
    openLogs: () => {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.webContents.send('open-logs', null);
    },
  });
  sonarMod = sonarModule({
    store,
    secrets,
    arquivo: join(app.getPath('userData'), 'sonar.db'),
    runner,
    config: () => allConfig(),
    logHotspots: (horas) => logsMod?.logHotspots(horas),
    notify: () => sendToUi('sonar-changed', null),
    progress: (estado) => sendToUi('sonar-progress', estado),
  });
  browserMod = browserModule({ store, window: () => win, send: sendToUi });
  toolsMod = agentToolsModule({ version: app.getVersion(), logs: () => logsMod?.toolDeps() });
  const sessao = sessionHandlers({ store });
  // Hub de agentes: servidor à parte (npm run hub), cadastrado na tela; o app só chama e instala nas pastas.
  const hubMod = hubModule({ store, secrets, config: () => allConfig(), login: () => sessao.session().login, writableFolder, version: app.getVersion(), dev: !app.isPackaged });
  registerIpc({
    ...browserMod.handlers,
    /** Perfil da equipe gravado na pasta (skill perfil-da-equipe), para o assistente começar dele. */
    supportProfile: (pasta: string) => readSupportProfile(folderRoot(knownFolder(String(pasta ?? '')))) ?? null,
    /** O que "Montar o time de suporte" faria na pasta, sem gravar nada (caminhos relativos à pasta). */
    supportTeamPlan: (motor: 'claude' | 'codex', pasta: string, perfil: unknown) => {
      const dir = knownFolder(String(pasta ?? ''));
      const root = folderRoot(dir);
      return supportTeamPlan(root, { motor: motor === 'codex' ? 'codex' : 'claude', perfil: cleanProfile(perfil), ferramentasDir: SUPPORT_TOOLS_PATH },
        (rel) => relative(dir, join(root, rel)).split(/[\\/]/).join('/'));
    },
    /** Grava o time de suporte na pasta: cria o que falta, regrava o perfil e substitui só o pedido (sem commit). */
    createSupportTeam: (motor: 'claude' | 'codex', pasta: string, perfil?: unknown, substituir?: unknown) => {
      const dir = writableFolder(String(pasta ?? ''));
      const lista = Array.isArray(substituir) ? substituir.filter((s): s is string => typeof s === 'string') : [];
      return createSupportTeam(folderRoot(dir), { motor: motor === 'codex' ? 'codex' : 'claude', perfil: cleanProfile(perfil), substituir: lista, ferramentasDir: SUPPORT_TOOLS_PATH });
    },
    /** Python 3 na máquina (as ferramentas da equipe rodam scripts .py). */
    pythonStatus: () => pythonStatus(),
    listCases: (pasta: string, consulta?: string) => caseSummaries(folderRoot(knownFolder(String(pasta ?? ''))), typeof consulta === 'string' ? consulta : undefined),
    ...sessao,
    ...hubMod.handlers,
    ...githubHandlers({ store, secrets, capture }),
    ...agenda.handlers,
    ...logsMod.handlers,
    ...sonarMod.handlers,
    ...iconsModule({ store }).handlers,
  });
  createWindow();
  startUpdater((info) => sendToUi('app-update', info));
  // Agendamentos só rodam com o app aberto; o relógio confere a cada 20 s.
  scheduler.start();
  // Coleta dos logs de produção, no intervalo cadastrado, com o app aberto.
  logsMod.start();
  // Cópia local do SonarQube, no intervalo cadastrado, com o app aberto.
  sonarMod.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  scheduler?.stop();
  logsMod?.stop();
  sonarMod?.stop();
  runner?.cancelAll();
  browserMod?.stop();
  toolsMod?.stop();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
