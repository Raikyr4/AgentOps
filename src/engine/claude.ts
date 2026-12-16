// Adaptador do Claude Code (`claude -p --output-format stream-json`).
// Usa sempre o CLI oficial: o AgentOps nunca lê nem reaproveita o token da assinatura.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MESSAGE_BREAK } from '../shared/api.ts';
import { claudeApprovalSettings } from './approvals.ts';
import { parseClaudeRateLimitEvent } from './usage.ts';
import { MAX_ARG_CHARS, type EngineAdapter, type EngineEvent, type ParseState, type PermissionLevel, type RunOptions, type SubagentActivity } from './types.ts';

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

/** Permissões básicas do turno. Os prefixos de aprovação são aplicados à parte. */
export function claudePermissionArgs(level: PermissionLevel): string[] {
  switch (level) {
    case 'leitura': return ['--permission-mode', 'plan'];
    // Edita arquivos na pasta do projeto sem pedir confirmação a cada passo.
    case 'editar': return ['--permission-mode', 'acceptEdits'];
    // No Windows o Claude Code roda comandos pela ferramenta PowerShell; no resto, pela Bash.
    case 'comandos': return ['--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', 'PowerShell'];
    case 'total': return ['--dangerously-skip-permissions'];
  }
}

export const claudeAdapter: EngineAdapter = {
  name: 'claude',

  buildCommand(opts: RunOptions) {
    // Prompt longo vai pela entrada padrão (`claude -p` lê o stdin quando não recebe o texto).
    const guarded = !!opts.approvalCommands?.length && opts.permission !== 'total';
    const interactive = guarded && opts.permission === 'comandos';
    const longPrompt = opts.prompt.length > MAX_ARG_CHARS;
    // Com mensagens no meio do turno, o prompt vai como JSON na entrada padrão, que fica aberta.
    const streamIn = interactive || !!opts.steer;
    const args = [
      '-p', ...(longPrompt || streamIn ? [] : [opts.prompt]),
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      ...claudePermissionArgs(opts.permission ?? 'editar'),
    ];
    if (guarded) {
      const settings = claudeApprovalSettings(opts.approvalCommands!, interactive);
      args.push('--settings', settings.length > MAX_ARG_CHARS ? textFile(settings, 'json') : settings);
    }
    if (streamIn) args.push('--input-format', 'stream-json');
    if (interactive) args.push('--permission-prompts', 'host');
    // O CLI repete cada mensagem quando a lê: assim se sabe se a do meio do turno já entrou.
    if (opts.steer) args.push('--replay-user-messages');
    if (opts.sessionId) args.push('--resume', opts.sessionId);
    if (opts.addDirs?.length) args.push('--add-dir', ...opts.addDirs);
    if (opts.model) args.push('--model', opts.model);
    if (opts.effort) args.push('--effort', opts.effort);
    // Instruções longas (agente com várias skills) vão por arquivo.
    if (opts.instructions) {
      if (opts.instructions.length > MAX_ARG_CHARS) args.push('--append-system-prompt-file', textFile(opts.instructions));
      else args.push('--append-system-prompt', opts.instructions);
    }

    const env: Record<string, string> = {};
    if (opts.accountDir) env.CLAUDE_CONFIG_DIR = opts.accountDir;

    return { bin: opts.bin ?? 'claude', args, env, ...(longPrompt && !streamIn ? { stdin: opts.prompt } : {}) };
  },

  parse(line, state) {
    const events: EngineEvent[] = [];
    const type = line.type;

    if (type === 'system' && line.subtype === 'init' && typeof line.session_id === 'string') {
      state.sessionId = line.session_id;
      events.push({ type: 'session', sessionId: line.session_id });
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
        usage: usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens },
      });
    }

    return events;
  },
};
