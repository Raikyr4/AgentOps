// Adaptador do Claude Code (`claude -p --output-format stream-json`).
// Usa sempre o CLI oficial: o AgentOps nunca lê nem reaproveita o token da assinatura.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MESSAGE_BREAK } from '../shared/api.ts';
import { claudeApprovalSettings } from './approvals.ts';
import { parseClaudeRateLimitEvent } from './usage.ts';
import { MAX_ARG_CHARS, mcpName, mcpTokenEnv, type EngineAdapter, type EngineEvent, type McpServerSpec, type ParseState, type PermissionDenial, type PermissionLevel, type RunOptions, type SubagentActivity } from './types.ts';

type ClaudeState = ParseState & {
  agentTools?: Map<string, string>;
  agentRuns?: Map<string, string>;
};

function claudeSubagent(line: Record<string, unknown>, state: ClaudeState): EngineEvent[] {
  const { subtype, task_id: id, run_id: run, tool_use_id: tool } = line;
  if (typeof id !== 'string' || line.ambient === true) return [];
  const nome = typeof tool === 'string' ? state.agentTools?.get(tool) : undefined;
  if (subtype === 'task_started') {
    if (line.task_type ? line.task_type !== 'local_agent' && line.task_type !== 'remote_agent' : !nome) return [];
    (state.agentRuns ??= new Map()).set(id, typeof run === 'string' ? run : '');
    const tarefa = typeof line.description === 'string' ? line.description.slice(0, 180) : undefined;
    return [{ type: 'subagent', activity: { id, motor: 'claude', nome: nome ?? 'Subagente Claude', tarefa, status: 'running' } }];
  }
  if (subtype !== 'task_notification') return [];
  const latest = state.agentRuns?.get(id);
  if (typeof run === 'string' && latest && run < latest) return [];
  const status = line.status === 'completed' ? 'completed' : line.status === 'failed' ? 'failed' : line.status === 'stopped' ? 'stopped' : undefined;
  if (!status) return [];
  // Uma sessão retomada pode entregar a notificação de uma tarefa iniciada num turno anterior.
  // Sem nome, a interface só aplica o estado a um subagente já registrado, ignorando Bash e MCP.
  const activity: SubagentActivity = { id, motor: 'claude', status, ...(nome && { nome }) };
  return [{ type: 'subagent', activity }];
}

/** Grava o texto num arquivo temporário (nome pelo conteúdo: o mesmo texto reaproveita o arquivo). */
function textFile(text: string, ext = 'md'): string {
  const dir = join(tmpdir(), 'agentops-prompts');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${createHash('sha1').update(text).digest('hex').slice(0, 16)}.${ext}`);
  writeFileSync(file, text, 'utf8');
  return file;
}

/**
 * Ferramentas do Só leitura. O modo `dontAsk` recusa, sem perguntar, tudo o que não está nesta lista (gravar, rodar comandos).
 * O modo `plan` não serve: ele recusa também as ferramentas MCP (navegador, logs, casos), mesmo liberadas.
 * `Skill` entra porque as ferramentas de gravar e de rodar comandos saem do turno (`CLAUDE_BLOQUEADAS`): uma skill só lê.
 */
export const CLAUDE_LEITURA_TOOLS = ['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'WebSearch', 'WebFetch', 'TodoWrite', 'Task', 'Agent', 'ToolSearch', 'Skill'];

/**
 * Ferramentas que saem do turno (`--disallowedTools`) em cada nível. Recusar não basta: o `allowed-tools` de uma skill
 * libera ferramentas por cima do modo (testado: no `dontAsk`, uma skill chamada com /nome gravava arquivo). Sem a ferramenta, nada libera.
 */
export const CLAUDE_BLOQUEADAS: Partial<Record<PermissionLevel, string[]>> = {
  leitura: ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell'],
  editar: ['Bash', 'PowerShell'],
};

/** Aviso que vai junto das instruções no Só leitura: o agente não gasta ações tentando gravar. */
export const CLAUDE_LEITURA_NOTA = 'Permissão desta máquina: Só leitura. Leia, pesquise e use as ferramentas liberadas; não tente editar arquivos nem rodar comandos, porque são recusados.';

/** No Editar o terminal não existe: o agente diz ao usuário o comando e o nível que o libera, em vez de procurar outro jeito. */
export const CLAUDE_EDITAR_NOTA = 'Permissão desta máquina: Editar arquivos. Você lê e edita arquivos, mas não há terminal (Bash/PowerShell) neste nível. Se um passo precisar de um comando ou script, diga ao usuário qual é e que o nível Comandos, na tela de Contas do AgentOps, libera.';

/** Servidor do Claude in Chrome (`--chrome`) e as ferramentas dele que só leem (as do Só leitura). */
export const CLAUDE_CHROME_SERVER = 'mcp__claude-in-chrome';
const CHROME_LEITURA = ['tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'read_page', 'get_page_text', 'find', 'read_console_messages', 'read_network_requests',
  'list_connected_browsers', 'select_browser', 'switch_browser'];

/** Níveis em que o Claude pergunta ao AgentOps: gravação numa pasta protegida (como .claude/) ou fora das pastas do turno, e comando da lista de aprovação. */
export function claudeAsksHost(level: PermissionLevel | undefined): boolean {
  const l = level ?? 'editar';
  return l === 'editar' || l === 'comandos';
}

/**
 * Permissões básicas do turno. Os prefixos de aprovação são aplicados à parte.
 * `allowed`: ferramentas a mais liberadas sem pergunta (os servidores MCP do AgentOps); vão na mesma lista do --allowedTools.
 */
export function claudePermissionArgs(level: PermissionLevel, allowed: string[] = []): string[] {
  const allow = (tools: string[]) => (tools.length ? ['--allowedTools', ...tools] : []);
  const fora = (tools: string[] = []) => (tools.length ? ['--disallowedTools', ...tools] : []);
  switch (level) {
    case 'leitura': return ['--permission-mode', 'dontAsk', ...allow([...CLAUDE_LEITURA_TOOLS, ...allowed]), ...fora(CLAUDE_BLOQUEADAS.leitura)];
    // Edita arquivos na pasta do projeto sem pedir confirmação a cada passo; comandos não existem neste nível.
    case 'editar': return ['--permission-mode', 'acceptEdits', ...allow(allowed), ...fora(CLAUDE_BLOQUEADAS.editar)];
    // No Windows o Claude Code roda comandos pela ferramenta PowerShell; no resto, pela Bash.
    case 'comandos': return ['--permission-mode', 'acceptEdits', ...allow(['Bash', 'PowerShell', ...allowed])];
    case 'total': return ['--dangerously-skip-permissions'];
  }
}

/** `--mcp-config` dos servidores do AgentOps: o token entra pelo `${VAR}` do cabeçalho, lido do ambiente do CLI. */
export function claudeMcpConfig(servers: McpServerSpec[]): string {
  return JSON.stringify({
    mcpServers: Object.fromEntries(servers.map((s) => [mcpName(s.name), {
      type: 'http', url: s.url, headers: { Authorization: `Bearer \${${mcpTokenEnv(s.name)}}` },
    }])),
  });
}

export const claudeAdapter: EngineAdapter = {
  name: 'claude',

  buildCommand(opts: RunOptions) {
    // Prompt longo vai pela entrada padrão (`claude -p` lê o stdin quando não recebe o texto).
    const level = opts.permission ?? 'editar';
    const guarded = !!opts.approvalCommands?.length && level !== 'total';
    // Editar e Comandos: o CLI manda ao AgentOps o que precisa de aprovação (o cartão na conversa).
    const host = claudeAsksHost(level);
    const longPrompt = opts.prompt.length > MAX_ARG_CHARS;
    // Com mensagens no meio do turno, o prompt vai como JSON na entrada padrão, que fica aberta.
    const streamIn = host || !!opts.steer;
    const allowed = (opts.mcpServers ?? []).map((s) => `mcp__${mcpName(s.name)}`);
    if (opts.chrome) allowed.push(...(level === 'leitura' ? CHROME_LEITURA.map((t) => `${CLAUDE_CHROME_SERVER}__${t}`) : [CLAUDE_CHROME_SERVER]));
    const args = [
      '-p', ...(longPrompt || streamIn ? [] : [opts.prompt]),
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      ...claudePermissionArgs(level, allowed),
    ];
    if (opts.mcpServers?.length) args.push('--mcp-config', claudeMcpConfig(opts.mcpServers));
    if (opts.chrome) args.push('--chrome');
    if (guarded) {
      const settings = claudeApprovalSettings(opts.approvalCommands!, level === 'comandos');
      args.push('--settings', settings.length > MAX_ARG_CHARS ? textFile(settings, 'json') : settings);
    }
    if (streamIn) args.push('--input-format', 'stream-json');
    // Sem `--permission-prompt-tool stdio`, o CLI recusa sozinho a gravação protegida, sem perguntar ao AgentOps.
    if (host) args.push('--permission-prompts', 'host', '--permission-prompt-tool', 'stdio');
    // O CLI repete cada mensagem quando a lê: assim se sabe se a do meio do turno já entrou.
    if (opts.steer) args.push('--replay-user-messages');
    if (opts.sessionId) args.push('--resume', opts.sessionId);
    if (opts.addDirs?.length) args.push('--add-dir', ...opts.addDirs);
    for (const dir of opts.pluginDirs ?? []) args.push('--plugin-dir', dir);
    if (opts.model) args.push('--model', opts.model);
    if (opts.effort) args.push('--effort', opts.effort);
    // Instruções longas (agente com várias skills) vão por arquivo.
    const nota = level === 'leitura' ? CLAUDE_LEITURA_NOTA : level === 'editar' ? CLAUDE_EDITAR_NOTA : undefined;
    const instructions = [nota, opts.instructions].filter(Boolean).join('\n\n') || undefined;
    if (instructions) {
      if (instructions.length > MAX_ARG_CHARS) args.push('--append-system-prompt-file', textFile(instructions));
      else args.push('--append-system-prompt', instructions);
    }

    const env: Record<string, string> = {};
    if (opts.accountDir) env.CLAUDE_CONFIG_DIR = opts.accountDir;
    for (const s of opts.mcpServers ?? []) env[mcpTokenEnv(s.name)] = s.token;

    return { bin: opts.bin ?? 'claude', args, env, ...(longPrompt && !streamIn ? { stdin: opts.prompt } : {}) };
  },

  parse(line, state) {
    const events: EngineEvent[] = [];
    const type = line.type;

    if (type === 'system' && line.subtype === 'init' && typeof line.session_id === 'string') {
      state.sessionId = line.session_id;
      events.push({ type: 'session', sessionId: line.session_id });
      // As skills que o CLI carregou (projeto, conta, plugins e as do AgentOps): alimentam o menu do / na conversa.
      const nomes = Array.isArray(line.skills)
        ? line.skills.map((x) => (typeof x === 'string' ? x : (x as { name?: unknown } | null)?.name)).filter((n): n is string => typeof n === 'string' && !!n)
        : [];
      if (nomes.length) events.push({ type: 'skills', names: nomes });
      return events;
    }
    if (type === 'system') return claudeSubagent(line, state);

    // Uso da assinatura que o CLI manda a cada chamada ao modelo: atualiza os anéis sem consulta a mais.
    if (type === 'rate_limit_event') {
      const janelas = parseClaudeRateLimitEvent(line);
      return janelas ? [{ type: 'limits', janelas }] : [];
    }

    // Pedaços de texto em tempo real (--include-partial-messages).
    if (type === 'stream_event') {
      const ev = line.event as Record<string, any> | undefined;
      // A ação aparece assim que começa; o detalhe (arquivo, comando) vem na mensagem completa.
      if (ev?.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
        events.push({ type: 'tool', id: String(ev.content_block.id ?? ''), name: String(ev.content_block.name) });
        return events;
      }
      // Um novo bloco de texto depois de ações ou de outro texto é outra mensagem: vira outra bolha.
      const st = state as { text: string; novaMensagem?: boolean };
      if (ev?.type === 'content_block_start' && ev.content_block?.type === 'text' && state.text) st.novaMensagem = true;
      if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        let text = String(ev.delta.text ?? '');
        if (text) {
          if (st.novaMensagem) { text = MESSAGE_BREAK + text; st.novaMensagem = false; }
          state.text += text;
          events.push({ type: 'text', text });
        }
      }
      return events;
    }

    // Mensagem completa do assistente: só aproveitamos as chamadas de ferramenta,
    // porque o texto já chegou pelos stream_event.
    if (type === 'assistant') {
      const content = (line.message as any)?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'tool_use') {
            if ((block.name === 'Agent' || block.name === 'Task') && typeof block.id === 'string') {
              const tools = ((state as ClaudeState).agentTools ??= new Map());
              tools.set(block.id, typeof block.input?.subagent_type === 'string' ? block.input.subagent_type : 'Subagente Claude');
            }
            events.push({ type: 'tool', id: typeof block.id === 'string' ? block.id : undefined, name: String(block.name), input: block.input });
          }
        }
      }
      return events;
    }

    if (type === 'result') {
      state.finished = true;
      if (typeof line.session_id === 'string') state.sessionId = line.session_id;
      const denials = claudeDenials(line.permission_denials);
      if (line.is_error || (line.subtype && line.subtype !== 'success')) {
        events.push({ type: 'error', message: String(line.result ?? line.subtype ?? 'erro desconhecido') });
        return events;
      }
      const usage = line.usage as Record<string, number> | undefined;
      // `result` só traz a última mensagem; com várias no turno, vale o texto inteiro.
      const finalText = typeof line.result === 'string' && !state.text.includes(MESSAGE_BREAK) ? line.result : state.text;
      events.push({
        type: 'done',
        sessionId: state.sessionId,
        text: finalText,
        usage: usage && {
          inputTokens: usage.input_tokens, outputTokens: usage.output_tokens,
          ...(typeof usage.cache_read_input_tokens === 'number' ? { cacheReadTokens: usage.cache_read_input_tokens } : {}),
          ...(typeof usage.cache_creation_input_tokens === 'number' ? { cacheCreationTokens: usage.cache_creation_input_tokens } : {}),
        },
        ...(denials.length ? { denials } : {}),
      });
    }

    return events;
  },
};

/** O que a permissão recusou no turno (`permission_denials` do resultado): a ferramenta e o alvo (arquivo, comando ou endereço). */
export function claudeDenials(value: unknown): PermissionDenial[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((d) => {
    if (!d || typeof d !== 'object' || typeof (d as any).tool_name !== 'string') return [];
    const input = ((d as any).tool_input ?? {}) as Record<string, unknown>;
    const alvo = [input.file_path, input.notebook_path, input.command, input.url, input.path].find((v) => typeof v === 'string' && v);
    const id = typeof (d as any).tool_use_id === 'string' ? { id: (d as any).tool_use_id as string } : {};
    return [{ tool: String((d as any).tool_name).slice(0, 120), ...(alvo ? { detail: String(alvo).slice(0, 300) } : {}), ...id }];
  });
}
