// Catálogo de modelos de cada motor, com versão e níveis de esforço.
//
// Claude Code: o próprio CLI lista os modelos da conta na resposta ao pedido "initialize"
// do modo stream-json (o mesmo que o SDK oficial usa em supportedModels()). Nada de token:
// é o `claude` oficial respondendo, com a pasta de configuração da conta.
// Codex: o `codex app-server` oficial responde model/list com os modelos da conta (como o app
// do Codex faz). Se o app-server falhar, vale o cache <CODEX_HOME>/models_cache.json.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { codexModelList, type CodexModelRaw } from './codex-app-server.ts';
import { killTree, spawnable } from './platform.ts';
import type { EngineName } from './types.ts';

export interface ModelInfo {
  /** O que vai no --model / -m. */
  id: string;
  /** Nome curto (ex.: "Opus"). */
  nome: string;
  /** Versão, quando dá para separar (ex.: "4.7"). */
  versao?: string;
  descricao?: string;
  /** Níveis de esforço aceitos, do menor para o maior. Vazio: o modelo não deixa escolher. */
  esforcos: string[];
  esforcoPadrao?: string;
  /** É o que o CLI usa quando nenhum modelo é passado. */
  padrao?: boolean;
}

export const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const byEffort = (a: string, b: string) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b);

/** Lista mínima para quando o CLI não responde (sem rede, versão antiga...). */
export const CLAUDE_FALLBACK: ModelInfo[] = [
  { id: 'opus', nome: 'Opus', descricao: 'O mais capaz', esforcos: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'sonnet', nome: 'Sonnet', descricao: 'Para o dia a dia', esforcos: ['low', 'medium', 'high', 'max'] },
  { id: 'haiku', nome: 'Haiku', descricao: 'O mais rápido', esforcos: [] },
];

interface ClaudeModelRaw {
  value?: unknown;
  displayName?: unknown;
  description?: unknown;
  supportedEffortLevels?: unknown;
}

/** Converte a lista do "initialize" do Claude Code. */
export function parseClaudeModels(raw: unknown): ModelInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: ModelInfo[] = [];
  for (const m of raw as ClaudeModelRaw[]) {
    if (typeof m?.value !== 'string') continue;
    const display = typeof m.displayName === 'string' ? m.displayName : m.value;
    const desc = typeof m.description === 'string' ? m.description : '';
    const esforcos = Array.isArray(m.supportedEffortLevels)
      ? (m.supportedEffortLevels.filter((x) => typeof x === 'string') as string[]).sort(byEffort)
      : [];
    // "Opus 4.7 · Most capable for complex work" → versão 4.7, descrição "Most capable..."
    const [first = '', ...rest] = desc.split(' · ');
    if (m.value === 'default') {
      out.push({ id: 'default', nome: 'Padrão', versao: first || undefined, descricao: rest.join(' · ') || undefined, esforcos, padrao: true });
      continue;
    }
    let versao: string | undefined;
    let descricao = desc || undefined;
    if (first && first.toLowerCase().startsWith(display.toLowerCase()) && first.length > display.length) {
      versao = first.slice(display.length).trim();
      descricao = rest.join(' · ') || undefined;
    } else if (desc === 'Custom model') {
      descricao = 'Modelo personalizado';
    }
    out.push({ id: m.value, nome: display, versao, descricao, esforcos });
  }
  // O modelo por trás do "Padrão" (ex.: Sonnet 4.6) também vira opção com nome, para dar para fixar.
  const padrao = out.find((m) => m.padrao);
  const [familia, ...ver] = padrao?.versao?.split(' ') ?? [];
  if (padrao && familia && !out.some((m) => !m.padrao && m.nome.toLowerCase() === familia.toLowerCase())) {
    out.splice(1, 0, { id: familia.toLowerCase(), nome: familia, versao: ver.join(' ') || undefined, descricao: padrao.descricao, esforcos: padrao.esforcos });
  }
  return out;
}

/** Pergunta ao `claude` oficial quais modelos a conta tem. */
export function claudeModels(opts: { accountDir?: string; bin?: string; timeoutMs?: number } = {}): Promise<ModelInfo[]> {
  return new Promise((resolve) => {
    let target;
    try {
      target = spawnable(opts.bin ?? 'claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']);
    } catch {
      resolve(CLAUDE_FALLBACK);
      return;
    }
    const env: NodeJS.ProcessEnv = { ...process.env, ...target.env };
    if (opts.accountDir) env.CLAUDE_CONFIG_DIR = opts.accountDir;
    const child = spawn(target.file, target.args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    let done = false;
    const finish = (list: ModelInfo[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch { /* já fechou */ }
      if (child.pid) killTree(child.pid);
      resolve(list.length ? list : CLAUDE_FALLBACK);
    };
    const timer = setTimeout(() => finish([]), opts.timeoutMs ?? 20_000);
    child.on('error', () => finish([]));
    child.on('close', () => finish([]));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        try {
          const j = JSON.parse(line);
          if (j.type === 'control_response' && j.response?.request_id === 'agentops-models') {
            finish(parseClaudeModels(j.response?.response?.models));
          }
        } catch { /* linha que não é JSON */ }
      }
    });
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'agentops-models', request: { subtype: 'initialize' } }) + '\n');
  });
}

interface CodexCacheRaw {
  slug?: unknown;
  display_name?: unknown;
  description?: unknown;
  visibility?: unknown;
  priority?: unknown;
  default_reasoning_level?: unknown;
  supported_reasoning_levels?: unknown;
}

/** Converte o models_cache.json do Codex. */
export function parseCodexModels(data: unknown): ModelInfo[] {
  const models = (data as { models?: CodexCacheRaw[] })?.models;
  if (!Array.isArray(models)) return [];
  return models
    .filter((m) => typeof m.slug === 'string' && m.visibility !== 'hide')
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0))
    .map((m) => {
      const levels = Array.isArray(m.supported_reasoning_levels)
        ? m.supported_reasoning_levels.map((l: { effort?: unknown }) => l?.effort).filter((x): x is string => typeof x === 'string')
        : [];
      return {
        id: m.slug as string,
        nome: typeof m.display_name === 'string' ? m.display_name : (m.slug as string),
        descricao: typeof m.description === 'string' ? m.description : undefined,
        esforcos: levels.sort(byEffort),
        esforcoPadrao: typeof m.default_reasoning_level === 'string' ? m.default_reasoning_level : undefined,
      };
    });
}

/** Converte a resposta do model/list do app-server. O modelo padrão também vira a linha "Padrão". */
export function parseCodexAppModels(raw: CodexModelRaw[]): ModelInfo[] {
  const out: ModelInfo[] = [];
  for (const m of raw) {
    const id = m.model ?? m.id;
    if (!id) continue;
    const esforcos = (m.supportedReasoningEfforts ?? [])
      .map((e) => e?.reasoningEffort)
      .filter((x): x is string => typeof x === 'string')
      .sort(byEffort);
    const info: ModelInfo = { id, nome: m.displayName || id, descricao: m.description || undefined, esforcos, esforcoPadrao: m.defaultReasoningEffort };
    if (m.isDefault) out.unshift({ ...info, id: 'default', nome: 'Padrão', versao: info.nome, padrao: true });
    out.push(info);
  }
  // A linha "Padrão" sempre primeiro.
  return out.sort((a, b) => Number(!!b.padrao) - Number(!!a.padrao));
}

export function codexCachedModels(accountDir?: string): ModelInfo[] {
  const home = accountDir || process.env.CODEX_HOME || join(homedir(), '.codex');
  try {
    return parseCodexModels(JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8')));
  } catch {
    return [];
  }
}

export async function codexModels(accountDir?: string, bin?: string): Promise<ModelInfo[]> {
  try {
    const list = parseCodexAppModels(await codexModelList(accountDir, bin));
    if (list.length) return list;
  } catch { /* CLI antigo ou sem login: tenta o cache */ }
  return codexCachedModels(accountDir);
}

export async function listModels(engine: EngineName, accountDir?: string): Promise<ModelInfo[]> {
  return engine === 'claude' ? claudeModels({ accountDir }) : codexModels(accountDir);
}
