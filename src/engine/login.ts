// Cadastro e login de contas. Cada conta é um diretório de configuração próprio do CLI,
// então o login de uma nunca sobrescreve o da outra. O AgentOps só chama o login oficial
// de cada CLI; ele nunca lê nem guarda os tokens.

import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appHome, loadAccounts, saveAccounts, accountsPath } from './accounts.ts';
import type { AccountsFile } from './accounts.ts';
import type { EngineName } from './types.ts';
import { killTree, spawnable } from './platform.ts';
import { codexAccount } from './codex-app-server.ts';

const ENV_VAR: Record<EngineName, string> = {
  claude: 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
};

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Pasta padrão de uma conta nova: ~/.agentops/accounts/<motor>/<nome>. */
export function defaultAccountDir(engine: EngineName, name: string): string {
  return join(appHome(), 'accounts', engine, name);
}

export async function addAccount(
  engine: EngineName,
  name: string,
  dir = defaultAccountDir(engine, name),
  path = accountsPath(),
): Promise<AccountsFile> {
  if (!NAME_RE.test(name)) {
    throw new Error('Nome de conta inválido: use letras minúsculas, números e hífen.');
  }
  const data = await loadAccounts(path);
  const entry = (data[engine] ??= { accounts: {} });
  if (entry.accounts[name]) throw new Error(`A conta "${name}" já existe para ${engine}.`);
  entry.accounts[name] = dir;
  entry.default ??= name;
  await mkdir(expandHome(dir), { recursive: true });
  await saveAccounts(data, path);
  return data;
}

export async function removeAccount(engine: EngineName, name: string, path = accountsPath()) {
  const data = await loadAccounts(path);
  const entry = data[engine];
  if (!entry?.accounts[name]) throw new Error(`Conta "${name}" não encontrada para ${engine}.`);
  delete entry.accounts[name];
  if (entry.default === name) entry.default = Object.keys(entry.accounts)[0];
  await saveAccounts(data, path);
  // A pasta da conta fica no disco: apagar o login é decisão do usuário.
  return data;
}

/**
 * Troca só o nome da conta: a pasta de login continua a mesma (o login e o histórico das sessões
 * ficam lá), a ordem das contas se mantém e a padrão acompanha o nome novo.
 */
export async function renameAccount(engine: EngineName, name: string, newName: string, path = accountsPath()) {
  if (!NAME_RE.test(newName)) {
    throw new Error('Nome de conta inválido: use letras minúsculas, números e hífen.');
  }
  const data = await loadAccounts(path);
  const entry = data[engine];
  if (!entry?.accounts[name]) throw new Error(`Conta "${name}" não encontrada para ${engine}.`);
  if (newName === name) return data;
  if (entry.accounts[newName]) throw new Error(`A conta "${newName}" já existe para ${engine}.`);
  entry.accounts = Object.fromEntries(Object.entries(entry.accounts).map(([n, dir]) => [n === name ? newName : n, dir]));
  if (entry.default === name) entry.default = newName;
  await saveAccounts(data, path);
  return data;
}

export async function setDefaultAccount(engine: EngineName, name: string, path = accountsPath()) {
  const data = await loadAccounts(path);
  if (!data[engine]?.accounts[name]) throw new Error(`Conta "${name}" não encontrada para ${engine}.`);
  data[engine]!.default = name;
  await saveAccounts(data, path);
  return data;
}

export interface LoginProgress {
  /** Endereço que o CLI mandou abrir no navegador. */
  url?: string;
  /** Código de uso único (login por código do Codex). */
  code?: string;
  /** O CLI está esperando um código colado. */
  needsCode?: boolean;
  /** Últimas linhas que o CLI escreveu. */
  output: string;
}

export interface LoginRun {
  done: Promise<void>;
  /** Manda um código colado pelo usuário para o CLI. */
  submit(code: string): void;
  cancel(): void;
}

const URL_RE = /https:\/\/[^\s"'<>]+/;
const DEVICE_CODE_RE = /\b([A-Z0-9]{4}-[A-Z0-9]{4,6})\b/;
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

function lastLines(text: string, n: number): string {
  return text.replace(ANSI_RE, '').trim().split('\n').slice(-n).join('\n');
}

/**
 * Login oficial do CLI, rodando em segundo plano (sem terminal):
 * Claude Code com `claude auth login --claudeai`, Codex com `codex login` (navegador) ou
 * `codex login --device-auth` (código). O CLI abre o navegador e espera; o AgentOps só repassa
 * o endereço, o código e, se o CLI pedir, o código colado. Tokens nunca passam por aqui.
 */
export function startLogin(
  engine: EngineName,
  dir: string | undefined,
  opts: { device?: boolean; bin?: string; onProgress?: (p: LoginProgress) => void; timeoutMs?: number } = {},
): LoginRun {
  const args = engine === 'claude' ? ['auth', 'login', '--claudeai'] : opts.device ? ['login', '--device-auth'] : ['login'];
  const progress: LoginProgress = { output: '' };
  let child: ReturnType<typeof spawn> | undefined;
  let cancelled = false;

  const done = new Promise<void>((resolve, reject) => {
    let target;
    try {
      target = spawnable(opts.bin ?? engine, args);
    } catch (err) {
      reject(err);
      return;
    }
    const env: NodeJS.ProcessEnv = { ...process.env, ...target.env };
    if (dir) env[ENV_VAR[engine]] = expandHome(dir);
    child = spawn(target.file, target.args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      cancelled = true;
      if (child?.pid) killTree(child.pid);
    }, opts.timeoutMs ?? 10 * 60_000);

    const onData = (chunk: string) => {
      progress.output = (progress.output + chunk).slice(-3000);
      const clean = progress.output.replace(ANSI_RE, '');
      const url = clean.match(URL_RE)?.[0];
      if (url) progress.url = url;
      const code = engine === 'codex' && opts.device ? clean.match(DEVICE_CODE_RE)?.[1] : undefined;
      if (code) progress.code = code;
      if (/paste|cole|code here|enter.*code/i.test(clean)) progress.needsCode = true;
      opts.onProgress?.({ ...progress, output: lastLines(clean, 6) });
    };
    child.stdout?.setEncoding('utf8').on('data', onData);
    child.stderr?.setEncoding('utf8').on('data', onData);
    child.on('error', (err) => {
      clearTimeout(timer);
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') reject(new Error(`Não encontrei o executável "${opts.bin ?? engine}". Instale o CLI primeiro.`));
      else reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (cancelled) reject(new Error('Login cancelado.'));
      else if (code === 0) resolve();
      else {
        const tail = lastLines(progress.output, 3);
        reject(new Error(`O login do ${engine} terminou com código ${code}.${tail ? `\n${tail}` : ''}`));
      }
    });
  });

  return {
    done,
    submit: (code) => { child?.stdin?.write(code.trim() + '\n'); },
    cancel: () => {
      cancelled = true;
      if (child?.pid) killTree(child.pid);
    },
  };
}

export interface AccountStatus {
  loggedIn: boolean;
  detail: string;
  email?: string;
  plano?: string;
}

/** Verifica se a conta está logada, sem gastar cota. Sem pasta: o login padrão da máquina. */
export async function accountStatus(engine: EngineName, dir: string | undefined, bin?: string): Promise<AccountStatus> {
  if (engine === 'codex') {
    // O app-server diz quem está logado (e o plano), sem ler o auth.json.
    try {
      const acc = await codexAccount(dir ? expandHome(dir) : undefined, bin);
      if (!acc) return { loggedIn: false, detail: 'não logado' };
      const plano = acc.planType ? acc.planType.charAt(0).toUpperCase() + acc.planType.slice(1) : undefined;
      const who = acc.email ?? (acc.type === 'apiKey' ? 'chave de API' : 'logado');
      return { loggedIn: true, detail: plano ? `${who} · ${plano}` : who, email: acc.email, plano };
    } catch {
      /* CLI antigo sem app-server: cai no login status */
    }
  }
  const args = engine === 'claude' ? ['auth', 'status', '--json'] : ['login', 'status'];
  const { code, stdout, stderr } = await runCli(engine, dir, args, bin, 'pipe');
  const out = (stdout || stderr).trim();

  if (engine === 'claude') {
    try {
      const json = JSON.parse(stdout);
      const loggedIn = code === 0 && json.loggedIn !== false;
      const email = json.email ?? json.account?.email;
      const plano = json.subscriptionType ? String(json.subscriptionType).charAt(0).toUpperCase() + String(json.subscriptionType).slice(1) : undefined;
      const who = email ?? 'logado';
      return { loggedIn, detail: loggedIn ? (plano ? `${who} · ${plano}` : String(who)) : 'não logado', email, plano };
    } catch {
      return { loggedIn: false, detail: out || `código ${code}` };
    }
  }
  return { loggedIn: code === 0, detail: out || (code === 0 ? 'logado' : 'não logado') };
}

function runCli(
  engine: EngineName,
  dir: string | undefined,
  args: string[],
  bin: string | undefined,
  stdio: 'inherit' | 'pipe',
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = spawnable(bin ?? engine, args);
    } catch (err) {
      reject(err);
      return;
    }
    const child = spawn(target.file, target.args, {
      env: { ...process.env, ...target.env, ...(dir ? { [ENV_VAR[engine]]: expandHome(dir) } : {}) },
      windowsHide: true,
      stdio: stdio === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (c: string) => { stdout += c; });
    child.stderr?.setEncoding('utf8').on('data', (c: string) => { stderr += c; });
    child.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(new Error(`Não encontrei o executável "${bin ?? engine}". Instale o CLI primeiro.`));
      } else reject(err);
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function expandHome(dir: string): string {
  return dir.startsWith('~') ? join(homedir(), dir.slice(1)) : dir;
}

/** Login sem acompanhar o progresso (scripts e testes). */
export function loginAccount(engine: EngineName, dir: string | undefined, bin?: string): Promise<void> {
  return startLogin(engine, dir, { bin }).done;
}
