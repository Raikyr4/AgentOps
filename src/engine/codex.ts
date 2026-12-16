// Adaptador do Codex (`codex exec --json`).

import { MESSAGE_BREAK } from '../shared/api.ts';
import { MAX_ARG_CHARS, type EngineAdapter, type EngineEvent, type PermissionLevel, type RunOptions, type SubagentActivity } from './types.ts';

function agentStatus(value: unknown): SubagentActivity['status'] {
  switch (value) {
    case 'pendingInit': case 'pending_init': case 'running': return 'running';
    case 'completed': return 'completed';
    case 'errored': case 'failed': return 'failed';
    case 'interrupted': case 'shutdown': return 'stopped';
    default: return undefined;
  }
}

/** Os dois transportes do Codex usam nomes diferentes para o mesmo item. */
export function codexSubagents(item: Record<string, any>, threadId?: string): EngineEvent[] {
  const states = item.agentsStates ?? item.agents_states;
  const receivers = item.receiverThreadIds ?? item.receiver_thread_ids;
  const ids = new Set<string>(Object.keys(states ?? {}));
  if (Array.isArray(receivers)) {
    for (const id of receivers) if (typeof id === 'string' && id) ids.add(id);
  }
  const spawned = item.tool === 'spawnAgent' || item.tool === 'spawn_agent';
  const events: EngineEvent[] = [];
  for (const id of ids) {
    if (id === threadId) continue;
    const state = states?.[id];
    if (state?.status === 'notFound' || state?.status === 'not_found') continue;
    const status = agentStatus(state?.status) ?? (spawned && item.status !== 'failed' ? 'running' : undefined);
    const tarefa = spawned && typeof item.prompt === 'string' ? item.prompt.trim().split('\n', 1)[0]?.slice(0, 180) : undefined;
    events.push({ type: 'subagent', activity: {
      id, motor: 'codex', ...(spawned && { nome: 'Subagente Codex' }), ...(status && { status }), ...(tarefa && { tarefa }),
    } });
  }
  return events;
}

/**
 * Sandbox do Codex pelo nível. `exec resume` não aceita --sandbox: vai como -c sandbox_mode.
 * editar e comandos são o mesmo para o Codex (workspace-write já roda comandos na pasta).
 */
export function codexPermissionArgs(level: PermissionLevel, resume: boolean): string[] {
  if (level === 'total') return ['--dangerously-bypass-approvals-and-sandbox'];
  const mode = level === 'leitura' ? 'read-only' : 'workspace-write';
  return resume ? ['-c', `sandbox_mode="${mode}"`] : ['--sandbox', mode];
}

export const codexAdapter: EngineAdapter = {
  name: 'codex',

  buildCommand(opts: RunOptions) {
    // O `codex exec` não tem flag de prompt de sistema: no primeiro turno as
    // instruções do agente vão na frente da mensagem. Ao retomar, a sessão já as tem.
    const prompt = opts.instructions && !opts.sessionId
      ? `${opts.instructions}\n\n---\n\n${opts.prompt}`
      : opts.prompt;

    const args = ['exec'];
    if (opts.sessionId) args.push('resume', opts.sessionId);
    args.push('--json', '--skip-git-repo-check');
    args.push(...codexPermissionArgs(opts.permission ?? 'editar', !!opts.sessionId));
    if (opts.model) args.push('-m', opts.model);
    if (opts.effort) args.push('-c', `model_reasoning_effort="${opts.effort.replace(/[^\w-]/g, '')}"`);
    // Prompt longo vai pela entrada padrão ("-" faz o `codex exec` ler o stdin).
    const longPrompt = prompt.length > MAX_ARG_CHARS;
    args.push(longPrompt ? '-' : prompt);

    const env: Record<string, string> = {};
    if (opts.accountDir) env.CODEX_HOME = opts.accountDir;

    return { bin: opts.bin ?? 'codex', args, env, ...(longPrompt ? { stdin: prompt } : {}) };
  },

  parse(line, state) {
    const events: EngineEvent[] = [];
    const type = line.type;

    if (type === 'thread.started' && typeof line.thread_id === 'string') {
      state.sessionId = line.thread_id;
      events.push({ type: 'session', sessionId: line.thread_id });
      return events;
    }

    const item = line.item as Record<string, any> | undefined;
    if ((type === 'item.started' || type === 'item.updated' || type === 'item.completed') && item?.type === 'collab_tool_call') {
      return codexSubagents(item, state.sessionId);
    }
    if ((type === 'item.started' || type === 'item.updated' || type === 'item.completed') && item?.type === 'todo_list' && Array.isArray(item.items)) {
      // O exec marca só feito/não feito: o primeiro não feito é o que está em andamento.
      const lista = item.items as Array<{ text?: unknown; completed?: unknown }>;
      const atual = lista.findIndex((i) => !i.completed);
      const steps = lista.filter((i) => typeof i.text === 'string').map((i, n) => ({
        texto: String(i.text), estado: i.completed ? 'feita' as const : n === atual ? 'andamento' as const : 'pendente' as const,
      }));
      return [{ type: 'plan', steps }];
    }
    if (type === 'item.completed') {
      if (item?.type === 'agent_message' && typeof item.text === 'string') {
        const text = state.text ? `${MESSAGE_BREAK}${item.text}` : item.text;
        state.text += text;
        events.push({ type: 'text', text });
      } else if (item?.type === 'command_execution') {
        events.push({ type: 'tool', name: 'command', input: { command: item.command } });
      } else if (item?.type === 'file_change') {
        events.push({ type: 'tool', name: 'file_change', input: { changes: item.changes } });
      }
      return events;
    }

    if (type === 'turn.completed') {
      state.finished = true;
      const usage = line.usage as Record<string, number> | undefined;
      events.push({
        type: 'done',
        sessionId: state.sessionId,
        text: state.text,
        usage: usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens },
      });
      return events;
    }

    if (type === 'turn.failed' || type === 'error') {
      // O Codex manda `error` e logo depois `turn.failed` com a mesma mensagem: só a primeira conta.
      if (state.finished) return events;
      state.finished = true;
      const message = (line.error as any)?.message ?? line.message ?? 'erro desconhecido';
      events.push({ type: 'error', message: String(message) });
    }

    return events;
  },
};
