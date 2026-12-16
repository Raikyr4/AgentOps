// Tipos compartilhados do motor de execução do AgentOps.

import type { UsageWindow } from './usage.ts';

export type EngineName = 'claude' | 'codex';

/**
 * O que o agente pode fazer no computador, do menor para o maior:
 * - leitura: só lê (claude --permission-mode plan, codex --sandbox read-only)
 * - editar: edita arquivos na pasta do projeto (claude acceptEdits, codex workspace-write)
 * - comandos: edita e roda comandos (claude acceptEdits + Bash, codex workspace-write)
 * - total: sem checagem nenhuma (claude --dangerously-skip-permissions,
 *   codex --dangerously-bypass-approvals-and-sandbox)
 */
export type PermissionLevel = 'leitura' | 'editar' | 'comandos' | 'total';
export const PERMISSION_LEVELS: PermissionLevel[] = ['leitura', 'editar', 'comandos', 'total'];

export function isPermissionLevel(v: unknown): v is PermissionLevel {
  return typeof v === 'string' && (PERMISSION_LEVELS as string[]).includes(v);
}

/** O menor dos dois níveis. */
export function minPermission(a: PermissionLevel, b: PermissionLevel): PermissionLevel {
  return PERMISSION_LEVELS.indexOf(a) <= PERMISSION_LEVELS.indexOf(b) ? a : b;
}

export interface RunOptions {
  /** Qual CLI usar. */
  engine: EngineName;
  /** Mensagem do usuário para este turno. */
  prompt: string;
  /** Pasta do projeto onde o agente trabalha. */
  cwd: string;
  /** ID da sessão do CLI para continuar uma conversa. */
  sessionId?: string;
  /** Modelo (alias ou nome completo). Sem valor, o CLI usa o padrão dele. */
  model?: string;
  /** Nível de esforço (raciocínio): low, medium, high, xhigh, max... Sem valor, o padrão do CLI. */
  effort?: string;
  /** Instruções do agente + skills. */
  instructions?: string;
  /** Pastas fora do projeto que o agente pode ler (anexos do chat). Só o Claude precisa: o Codex já lê fora da pasta. */
  addDirs?: string[];
  /** Nível de permissão. Sem valor: editar. */
  permission?: PermissionLevel;
  /**
   * Diretório de configuração da conta (CLAUDE_CONFIG_DIR ou CODEX_HOME).
   * Sem valor, usa a conta padrão já logada na máquina.
   */
  accountDir?: string;
  /** Caminho do executável, para testes ou instalações fora do PATH. */
  bin?: string;
  /** Cancela a execução. */
  signal?: AbortSignal;
  /**
   * Mensagens do usuário no meio do turno. O motor chama com a função de entrega quando o turno
   * aceita mensagens (ela devolve false se não deu para entregar) e com undefined quando para de aceitar.
   */
  steer?: (deliver: ((text: string) => boolean) | undefined) => void;
  /** Prefixos locais que o AgentOps exige aprovar. */
  approvalCommands?: readonly string[];
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface SubagentActivity {
  id: string;
  motor: EngineName;
  nome?: string;
  tarefa?: string;
  status?: 'running' | 'completed' | 'failed' | 'stopped';
}

/** Passo do plano que o agente mantém para o turno (o Codex manda por aqui; o Claude, pelo TodoWrite). */
export interface PlanStep {
  texto: string;
  estado: 'pendente' | 'andamento' | 'feita';
}

export type EngineEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text'; text: string }
  /** O mesmo `id` repetido atualiza a ação (o Claude avisa o início e depois manda o detalhe). */
  | { type: 'tool'; id?: string; name: string; input?: unknown }
  | { type: 'subagent'; activity: SubagentActivity }
  /** A lista de passos do plano inteira, a cada atualização. */
  | { type: 'plan'; steps: PlanStep[] }
  | { type: 'approval'; command: string; cwd: string; signal: AbortSignal; respond: (approved: boolean) => void }
  | { type: 'done'; sessionId?: string; text: string; usage?: Usage }
  /** Uso das janelas da assinatura, como o CLI informou no meio do turno (só o Claude manda). */
  | { type: 'limits'; janelas: UsageWindow[] }
  /** Uma mensagem entregue no meio do turno foi recusada pelo CLI (o turno acabou antes). */
  | { type: 'steer-failed'; text: string }
  | { type: 'error'; message: string };

export interface CommandSpec {
  bin: string;
  args: string[];
  env: Record<string, string>;
  /** Texto para a entrada padrão (prompt longo: no Windows a linha de comando tem ~32 mil caracteres). */
  stdin?: string;
}

/** Acima disto, texto não vai como argumento: vai pela entrada padrão ou por arquivo. */
export const MAX_ARG_CHARS = 8000;

/** Cada motor sabe montar o comando e traduzir uma linha JSON em eventos. */
export interface EngineAdapter {
  name: EngineName;
  buildCommand(opts: RunOptions): CommandSpec;
  /** Recebe um objeto JSON de uma linha da saída e devolve zero ou mais eventos. */
  parse(line: Record<string, unknown>, state: ParseState): EngineEvent[];
}

/** Estado acumulado durante um turno, usado para montar o evento 'done'. */
export interface ParseState {
  sessionId?: string;
  text: string;
  finished: boolean;
}
