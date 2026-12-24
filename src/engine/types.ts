// Tipos compartilhados do motor de execução do AgentOps.

import type { UsageWindow } from './usage.ts';

export type EngineName = 'claude' | 'codex';

/**
 * O que o agente pode fazer no computador, do menor para o maior:
 * - leitura: só lê (claude --permission-mode dontAsk sem as ferramentas de gravar e rodar comandos, codex --sandbox read-only)
 * - editar: edita arquivos na pasta do projeto (claude acceptEdits sem Bash/PowerShell, codex workspace-write)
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
  /** Pastas que esta máquina libera para leitura sem cartão (Claude, Editar e Comandos). Arquivos de credenciais continuam bloqueados. */
  readDirs?: readonly string[];
  /** Servidores MCP do próprio AgentOps (HTTP local), como o navegador embutido. Liberados sem pedir aprovação. */
  mcpServers?: McpServerSpec[];
  /** Claude in Chrome (`--chrome`): a extensão do Chrome da máquina, com as ferramentas liberadas. Só o Claude. */
  chrome?: boolean;
  /** Pastas de plugin do Claude Code (`--plugin-dir`): comandos e plugins da conta padrão da máquina. Só o Claude. */
  pluginDirs?: string[];
}

/** Uma pergunta da ferramenta AskUserQuestion do Claude Code (uma skill pedindo uma escolha ao usuário). */
export interface AskQuestion {
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
}

/** Uma ação que a permissão do CLI recusou no turno. */
export interface PermissionDenial {
  tool: string;
  /** Arquivo, comando ou endereço, quando há. */
  detail?: string;
  /** Id da chamada da ferramenta (uso interno do motor: some antes do evento `done`). */
  id?: string;
}

/**
 * Servidor MCP por HTTP local. O token vai numa variável de ambiente do CLI (nunca na linha de comando):
 * o Claude lê `${VAR}` no cabeçalho e o Codex usa `bearer_token_env_var`.
 */
export interface McpServerSpec {
  /** Letras, números e _ (vira o prefixo das ferramentas: mcp__<nome>__...). */
  name: string;
  url: string;
  token: string;
}

/** Nome da variável de ambiente com o token do servidor. */
export const mcpTokenEnv = (name: string) => `AGENTOPS_MCP_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_TOKEN`;

/** Nome seguro para o CLI (as ferramentas viram mcp__<nome>__<ferramenta>). */
export const mcpName = (name: string) => name.replace(/[^A-Za-z0-9_]/g, '_');

export interface Usage {
  /** Entrada fora da cache. O contexto do turno é entrada + cache lida + cache criada. */
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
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
  /**
   * Pedido de aprovação. `command`: o comando (sem `kind` ou `comando`), o arquivo a gravar (`arquivo`), o arquivo ou a pasta a ler
   * fora das pastas do turno (`leitura`) ou a ferramenta com o que ela vai fazer (`ferramenta`). `detail`: a pasta que a aprovação
   * libera até o fim do turno (leitura) ou a explicação do CLI.
   */
  | { type: 'approval'; kind?: 'comando' | 'arquivo' | 'leitura' | 'ferramenta'; command: string; detail?: string; cwd: string; signal: AbortSignal; respond: (approved: boolean) => void }
  /** Perguntas de uma skill ao usuário (AskUserQuestion), respondidas no meio do turno. `respond(undefined)`: sem resposta. */
  | { type: 'question'; questions: AskQuestion[]; signal: AbortSignal; respond: (answers: Record<string, string> | undefined) => void }
  /** Skills que o CLI carregou no turno (para o menu do / na conversa). */
  | { type: 'skills'; names: string[] }
  | { type: 'done'; sessionId?: string; text: string; usage?: Usage; denials?: PermissionDenial[] }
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
