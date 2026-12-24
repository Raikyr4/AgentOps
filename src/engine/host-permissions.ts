// O que fazer com cada pedido de permissão que o Claude Code manda ao AgentOps (`can_use_tool`, níveis Editar e Comandos).
// Regra geral: o que o Claude Code perguntaria no terminal, o AgentOps pergunta na conversa. Fora isso:
// - credenciais dos CLIs, chaves SSH e os dados do AgentOps nunca são lidos, nem com aprovação;
// - uma aprovação só libera algo a mais no turno com regra de sessão do próprio CLI (nunca grava regra no projeto
//   ou na conta) e nunca libera uma pasta que guarda credenciais (a de usuário, ~/.claude, a da conta...).

import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import type { AskQuestion, PermissionLevel } from './types.ts';

export interface HostRequest {
  subtype?: string;
  tool_name?: string;
  display_name?: string;
  input?: Record<string, unknown>;
  description?: string;
  decision_reason?: string;
  permission_suggestions?: unknown[];
  requires_user_interaction?: boolean;
}

export interface HostContext {
  permission: PermissionLevel;
  /** Pasta da conta do Claude (CLAUDE_CONFIG_DIR) do turno, se houver. */
  accountDir?: string;
  /** Pasta de usuário (para testes). */
  home?: string;
  /**
   * Pastas liberadas para leitura sem cartão: as da lista da máquina (Contas > Leitura liberada) e as que a pessoa aprovou
   * no cartão neste turno (o CLI aplica a liberação só depois da resposta: leituras pedidas ao mesmo tempo chegariam todas ao cartão).
   */
  liberadas?: string[];
}

export type HostDecision =
  | { action: 'deny'; message: string }
  | { action: 'allow' }
  | { action: 'question'; questions: AskQuestion[] }
  | { action: 'approval'; kind: 'comando' | 'arquivo' | 'leitura' | 'ferramenta'; command: string; detail?: string; grant: unknown[] };

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

const norm = (p: string) => resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const dentro = (p: string, pasta: string) => p === pasta || p.startsWith(`${pasta}/`);

type Ctx = Pick<HostContext, 'accountDir' | 'home'>;

/** Pastas de configuração dos CLIs e do AgentOps: os arquivos da raiz delas guardam login e segredos. */
function configDirs(ctx: Ctx): { home: string; dirs: string[]; agentops: string } {
  const home = norm(ctx.home ?? homedir());
  return {
    home,
    agentops: `${home}/.agentops`,
    dirs: [`${home}/.claude`, `${home}/.codex`, `${home}/.agentops`, ...(ctx.accountDir ? [norm(ctx.accountDir)] : [])],
  };
}

/**
 * Arquivo que o agente nunca lê nem grava: os da raiz das pastas de configuração (login do CLI, configuração com os
 * segredos dos MCPs), qualquer coisa nas pastas das contas do AgentOps fora de skills e plugins, ~/.claude.json,
 * chaves SSH e os bancos do AgentOps.
 */
export function isSensitivePath(path: string, ctx: Ctx = {}): boolean {
  const p = norm(path);
  const { home, dirs, agentops } = configDirs(ctx);
  const nome = p.split('/').pop() ?? '';
  if (nome === '.credentials.json' || nome === '.claude.json' || nome.startsWith('.claude.json.')) return true;
  if (dentro(p, `${home}/.ssh`)) return true;
  if (/\/appdata\/roaming\/agentops\/[^/]*\.db/.test(p) || /\/library\/application support\/agentops\/[^/]*\.db/.test(p) || /\/\.config\/agentops\/[^/]*\.db/.test(p)) return true;
  // Arquivo solto na raiz de uma pasta de configuração.
  if (dirs.some((d) => p.startsWith(`${d}/`) && !p.slice(d.length + 1).includes('/'))) return true;
  // Pastas das contas do AgentOps (cada uma é uma pasta de configuração do CLI): só skills e plugins.
  const contas = `${agentops}/accounts/`;
  if (p.startsWith(contas)) {
    const resto = p.slice(contas.length).split('/'); // motor, nome, ...
    return !(resto.length > 3 && (resto[2] === 'skills' || resto[2] === 'plugins'));
  }
  return false;
}

/** Pastas que uma aprovação nunca libera inteiras: a de usuário e as de configuração (e qualquer pasta acima delas). */
function guardsFolder(p: string, ctx: Ctx): boolean {
  const { home, dirs, agentops } = configDirs(ctx);
  if (/^[a-z]:$/.test(p) || p === '' || p === '/') return true;
  if (dentro(p, agentops) || dentro(p, `${home}/.ssh`)) return true;
  return [home, ...dirs].some((d) => dentro(d, p));
}

/** Até quantas pastas a lista de leitura liberada da máquina aceita. */
export const MAX_READ_FOLDERS = 30;

/**
 * Lista de pastas que os agentes leem sem o cartão (Contas > Leitura liberada, por máquina). Cada pasta: caminho completo,
 * nunca a raiz do disco, a pasta de usuário, as de configuração inteiras (~/.claude, ~/.codex), ~/.agentops ou ~/.ssh.
 * Uma subpasta de ~/.claude (como ~/.claude/minha-skill) pode; os arquivos de credenciais continuam bloqueados (`isSensitivePath`).
 */
export function parseReadFolders(value: unknown, ctx: Ctx = {}): string[] {
  if (!Array.isArray(value) || value.length > MAX_READ_FOLDERS) throw new Error(`Informe até ${MAX_READ_FOLDERS} pastas.`);
  const out: string[] = [];
  for (const linha of value) {
    const bruto = typeof linha === 'string' ? linha.trim().replace(/^"(.*)"$/, '$1') : '';
    if (!bruto) continue;
    const expandido = bruto === '~' || bruto.startsWith('~/') || bruto.startsWith('~\\') ? `${ctx.home ?? homedir()}${bruto.slice(1)}` : bruto;
    if (!isAbsolute(expandido) || bruto.length > 500) throw new Error(`Use o caminho completo da pasta: ${bruto}`);
    const pasta = resolve(expandido);
    if (guardsFolder(norm(pasta), ctx)) {
      throw new Error(`Esta pasta não pode ser liberada inteira porque guarda logins e credenciais: ${pasta}. Escolha uma subpasta específica.`);
    }
    if (!out.some((p) => norm(p) === norm(pasta))) out.push(pasta);
  }
  return out;
}

/** Caminho de uma regra do CLI (`//c/Users/x/pasta/**`, `~/pasta/**`, `/home/x/pasta/**`) como pasta; undefined se não for caminho. */
function ruleFolder(rule: string, ctx: Ctx): string | undefined {
  let r = rule.replace(/\/\*\*$/, '').replace(/\/\*$/, '');
  const drive = /^\/\/([a-z])(\/.*)?$/i.exec(r);
  if (drive) r = `${drive[1]}:${drive[2] ?? '/'}`;
  else if (r.startsWith('~/')) r = `${ctx.home ?? homedir()}/${r.slice(2)}`;
  else if (!r.startsWith('/')) return undefined;
  return r;
}

/**
 * Sugestões do CLI que a aprovação pode aplicar: só as de sessão (valem até o fim do turno; as de projeto ou de conta
 * gravariam arquivo de configuração) e, se liberam uma pasta, só uma que não guarda credenciais.
 */
export function safeGrants(suggestions: unknown[] | undefined, ctx: Ctx): unknown[] {
  const out: unknown[] = [];
  for (const s of suggestions ?? []) {
    if (!s || typeof s !== 'object') continue;
    const sug = s as { type?: string; destination?: string; rules?: { toolName?: string; ruleContent?: string }[]; directories?: string[] };
    if (sug.destination !== 'session') continue;
    const pastas = [
      ...(sug.rules ?? []).filter((r) => READ_TOOLS.has(r.toolName ?? '') || WRITE_TOOLS.has(r.toolName ?? '')).map((r) => (r.ruleContent ? ruleFolder(r.ruleContent, ctx) : undefined)),
      ...(sug.type === 'addDirectories' ? sug.directories ?? [] : []),
    ];
    if (pastas.some((pasta) => pasta === undefined || guardsFolder(norm(pasta), ctx))) continue;
    out.push(s);
  }
  return out;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

/** As perguntas do AskUserQuestion, validadas (até 4, cada uma com texto e opções com rótulo). */
export function parseQuestions(input: Record<string, unknown> | undefined): AskQuestion[] {
  const lista = Array.isArray(input?.questions) ? input.questions : [];
  const out: AskQuestion[] = [];
  for (const q of lista.slice(0, 4)) {
    if (!q || typeof q !== 'object') continue;
    const o = q as Record<string, unknown>;
    const question = str(o.question);
    if (!question) continue;
    const options: AskQuestion['options'] = [];
    for (const x of Array.isArray(o.options) ? o.options : []) {
      const label = x && typeof x === 'object' ? str((x as Record<string, unknown>).label) : str(x);
      const description = x && typeof x === 'object' ? str((x as Record<string, unknown>).description) : undefined;
      if (label) options.push(description ? { label, description } : { label });
    }
    const header = str(o.header);
    out.push({ question, ...(header ? { header } : {}), options, ...(o.multiSelect === true ? { multiSelect: true } : {}) });
  }
  return out;
}

/** Resumo de uma ferramenta para o cartão: o nome e o que ela vai fazer. */
function toolSummary(req: HostRequest): string {
  const nome = req.display_name || req.tool_name || 'ferramenta';
  const input = req.input ?? {};
  const alvo = str(input.url) ?? str(input.query) ?? str(input.command) ?? str(input.file_path) ?? str(input.path);
  const descricao = str(req.description);
  if (alvo) return `${nome}: ${alvo}`;
  if (descricao && descricao !== nome) return `${nome}: ${descricao}`;
  const json = JSON.stringify(input);
  return json && json !== '{}' ? `${nome} ${json.length > 400 ? `${json.slice(0, 400)}…` : json}` : nome;
}

/** Decide o que fazer com um pedido `can_use_tool`. Só chega aqui nos níveis Editar e Comandos. */
export function claudeHostDecision(req: HostRequest, ctx: HostContext): HostDecision {
  if (req.subtype !== 'can_use_tool') return { action: 'deny', message: 'Pedido não reconhecido pelo AgentOps.' };
  const tool = req.tool_name ?? '';
  const input = req.input ?? {};
  const grant = safeGrants(req.permission_suggestions, ctx);

  // Perguntas de uma skill ao usuário: respondidas no cartão da conversa, no meio do turno.
  if (tool === 'AskUserQuestion') {
    const questions = parseQuestions(input);
    return questions.length ? { action: 'question', questions } : { action: 'deny', message: 'Pergunta sem texto: refaça com a pergunta e as opções.' };
  }
  if (SHELL_TOOLS.has(tool)) {
    const command = str(input.command);
    if (ctx.permission !== 'comandos' || !command) {
      return { action: 'deny', message: 'Comandos não rodam neste nível de permissão do AgentOps: diga ao usuário qual comando rodar e que o nível Comandos libera.' };
    }
    // Comando da lista de aprovação (git push, gh pr create...) ou um que o CLI ainda quer confirmar: a pessoa decide, uma vez.
    return { action: 'approval', kind: 'comando', command, grant: [] };
  }
  if (WRITE_TOOLS.has(tool)) {
    const file = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
    if (!file) return { action: 'deny', message: 'Gravação sem arquivo.' };
    if (isSensitivePath(file, ctx)) return { action: 'deny', message: 'Este arquivo guarda credenciais ou configuração do CLI: o AgentOps não deixa os agentes mexerem nele.' };
    return { action: 'approval', kind: 'arquivo', command: file, grant: [] };
  }
  if (READ_TOOLS.has(tool)) {
    const path = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
    if (path && isSensitivePath(path, ctx)) {
      return { action: 'deny', message: 'Este arquivo guarda credenciais ou dados do AgentOps: os agentes não leem, nem com aprovação.' };
    }
    // Grep lê o conteúdo de tudo o que está abaixo: numa pasta com credenciais, nem pergunta.
    if (tool === 'Grep' && path && guardsFolder(norm(path), ctx)) {
      return { action: 'deny', message: 'Busca de conteúdo numa pasta com credenciais (a de usuário ou a de configuração do Claude): busque numa subpasta específica.' };
    }
    if (path && ctx.liberadas?.some((f) => dentro(norm(path), norm(f)))) return { action: 'allow' };
    const padrao = str(input.pattern);
    const command = path ? (padrao && tool !== 'Read' ? `${path}  (${padrao})` : path) : padrao ?? toolSummary(req);
    const pasta = grant
      .flatMap((g) => ((g as { rules?: { ruleContent?: string }[] }).rules ?? []).map((r) => (r.ruleContent ? ruleFolder(r.ruleContent, ctx) : undefined)))
      .find((p): p is string => !!p);
    return { action: 'approval', kind: 'leitura', command, grant, ...(pasta ? { detail: pasta } : {}) };
  }
  // Qualquer outra ferramenta que o CLI perguntaria (endereço da web, MCP registrado na conta...).
  const motivo = str(req.decision_reason);
  return { action: 'approval', kind: 'ferramenta', command: toolSummary(req), grant, ...(motivo ? { detail: motivo } : {}) };
}
