import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import pkg from '../../package.json' with { type: 'json' };
import { MESSAGE_BREAK } from '../shared/api.ts';
import { codexApprovalRules, matchesApprovalCommand } from './approvals.ts';
import { codexMcpArgs, codexMcpTool, codexSubagents, mcpTokenEnvs } from './codex.ts';
import type { CommandSpec, EngineEvent, ParseState, PlanStep, RunOptions } from './types.ts';

type Send = (msg: object) => void;
const startups = new Map<string, Promise<void>>();
const rulesOnly = {
  sandbox_approval: false, rules: true, skill_approval: false, request_permissions: false, mcp_elicitations: false,
};

// Serializa só o carregamento da política por conta. O app-server mantém a política na sessão.
async function lockStartup(account: string, signal: AbortSignal): Promise<() => void> {
  const key = process.platform === 'win32' ? resolve(account).toLowerCase() : resolve(account);
  const previous = startups.get(key) ?? Promise.resolve();
  let unlock!: () => void;
  const promise = new Promise<void>((done) => { unlock = done; });
  const queued = previous.then(() => promise);
  startups.set(key, queued);
  void queued.then(() => { if (startups.get(key) === queued) startups.delete(key); });
  try {
    await previous;
    signal.throwIfAborted();
    return unlock;
  } catch (err) {
    unlock();
    throw err;
  }
}

export function codexTurn(opts: RunOptions) {
  const account = opts.accountDir || process.env.CODEX_HOME || join(homedir(), '.codex');
  const permission = opts.permission ?? 'editar';
  const guarded = permission !== 'total';
  const interactive = permission === 'comandos';
  const sandbox = permission === 'total' ? 'danger-full-access' : permission === 'leitura' ? 'read-only' : 'workspace-write';
  const effectiveSandbox = sandbox === 'danger-full-access' ? 'dangerFullAccess' : sandbox === 'read-only' ? 'readOnly' : 'workspaceWrite';
  const approvalPolicy = interactive ? { granular: rulesOnly } : 'never';
  const cmds = opts.approvalCommands ?? [];
  let ruleFile: string | undefined;
  let unlock: (() => void) | undefined;
  let phase: 'init' | 'thread' | 'check' | 'turn' = 'init';
  let turnId: string | undefined;
  const streamed = new Set<string>();
  // Mensagens do meio do turno (turn/steer) ainda sem resposta do servidor, pelo id do pedido.
  const steers = new Map<number, string>();
  let nextSteerId = 100;
  let finished = false;

  const release = () => {
    try {
      if (ruleFile) rmSync(ruleFile, { force: true });
    } finally {
      ruleFile = undefined;
      unlock?.();
      unlock = undefined;
    }
  };

  // Os servidores MCP do AgentOps vão como -c na raiz (valem para o app-server); os tokens, pelo ambiente.
  const command: CommandSpec = {
    bin: opts.bin ?? 'codex', args: [...codexMcpArgs(opts.mcpServers), 'app-server'],
    env: { ...mcpTokenEnvs(opts.mcpServers), ...(opts.accountDir ? { CODEX_HOME: opts.accountDir } : {}) },
  };

  return {
    command, release,
    start(send: Send) {
      send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agentops', title: 'AgentOps', version: pkg.version } } });
    },
    /** Junta a mensagem ao turno em andamento. False: o turno ainda não começou ou já está acabando. */
    steer(text: string, send: Send, state: ParseState): boolean {
      if (phase !== 'turn' || !turnId || finished || state.finished || !state.sessionId) return false;
      const id = nextSteerId++;
      steers.set(id, text);
      send({ id, method: 'turn/steer', params: {
        threadId: state.sessionId, expectedTurnId: turnId, input: [{ type: 'text', text, text_elements: [] }],
      } });
      return true;
    },
    async receive(msg: Record<string, any>, state: ParseState, send: Send, signal: AbortSignal): Promise<EngineEvent[]> {
      if (msg.method === 'configWarning' && guarded && /exec.?policy|\.rules\b|rules not applied/i.test(JSON.stringify(msg.params))) {
        throw new Error('O Codex não conseguiu carregar a política de aprovação. Confira os arquivos .rules da conta e do projeto.');
      }
      if (msg.id !== undefined && typeof msg.method === 'string') {
        const id: unknown = msg.id;
        const params = msg.params;
        if (msg.method === 'item/commandExecution/requestApproval') {
          const command: unknown = params?.command;
          let answered = false;
          const respond = (approved: boolean) => {
            if (answered) return;
            answered = true;
            send({ id, result: { decision: approved && !signal.aborted ? 'accept' : 'decline' } });
          };
          if (interactive && phase === 'turn' && params?.threadId === state.sessionId
            && (!turnId || params?.turnId === turnId) && (params.kind === undefined || params.kind === 'command')
            && !params.networkApprovalContext && !params.additionalPermissions
            && typeof command === 'string' && matchesApprovalCommand(command, cmds)) {
            return [{ type: 'approval', command, cwd: typeof params.cwd === 'string' ? params.cwd : opts.cwd, signal, respond }];
          }
          respond(false);
        } else send({ id, error: { code: -32601, message: 'O AgentOps não autoriza este tipo de pedido.' } });
        return [];
      }
      // Resposta a um turn/steer: recusado (o turno acabou antes), a mensagem volta para a fila.
      if (typeof msg.id === 'number' && steers.has(msg.id)) {
        const text = steers.get(msg.id)!;
        steers.delete(msg.id);
        return msg.error ? [{ type: 'steer-failed', text }] : [];
      }
      if (msg.error && msg.id !== undefined) throw new Error(String(msg.error.message ?? 'Erro do Codex app-server.'));
      if (msg.id === 1 && phase === 'init') {
        send({ method: 'initialized' });
        unlock = await lockStartup(account, signal);
        if (guarded) {
          const folder = join(account, 'rules');
          mkdirSync(folder, { recursive: true });
          const file = join(folder, `agentops-${process.pid}-${randomUUID()}.rules`);
          writeFileSync(file, codexApprovalRules(cmds), { flag: 'wx', encoding: 'utf8', mode: 0o600 });
          ruleFile = file;
        }
        phase = 'thread';
        send({
          id: 2, method: opts.sessionId ? 'thread/resume' : 'thread/start',
          params: {
            cwd: opts.cwd, model: opts.model, threadId: opts.sessionId, sandbox, approvalPolicy, approvalsReviewer: 'user',
            config: guarded ? { sandbox_workspace_write: { network_access: false } } : undefined,
          },
        });
        return [];
      }
      if (msg.id === 2 && phase === 'thread') {
        const result = msg.result;
        const effective = result?.approvalPolicy?.granular;
        function isRulesOnly(v: Record<string, unknown> | undefined): boolean {
          return !!v && Object.entries(rulesOnly).every(([key, value]) => v[key] === value);
        }
        if (
          (interactive ? !isRulesOnly(effective) || result?.approvalsReviewer !== 'user' : result?.approvalPolicy !== 'never')
          || result?.sandbox?.type !== effectiveSandbox || (guarded && result.sandbox.networkAccess !== false)
        ) {
          throw new Error('O Codex não aplicou o nível de permissão e as aprovações solicitados.');
        }
        const sessionId: unknown = result?.thread?.id;
        if (typeof sessionId !== 'string') throw new Error('O Codex não devolveu a sessão.');
        state.sessionId = sessionId;
        // O servidor pode avisar de regras inválidas após responder ao thread/start.
        phase = 'check';
        send({ id: 3, method: 'config/read', params: { cwd: opts.cwd } });
        return [];
      }
      if (msg.id === 3 && phase === 'check') {
        release();
        const sessionId = state.sessionId!;
        phase = 'turn';
        const prompt = opts.instructions && !opts.sessionId ? `${opts.instructions}\n\n---\n\n${opts.prompt}` : opts.prompt;
        send({ id: 4, method: 'turn/start', params: { threadId: sessionId, effort: opts.effort,
          input: [{ type: 'text', text: prompt, text_elements: [] }] } });
        return [{ type: 'session', sessionId }];
      }
      if (phase !== 'turn' || msg.params?.threadId !== state.sessionId) return [];
      if (msg.method === 'turn/started') turnId = msg.params.turn?.id;
      if (msg.method === 'turn/plan/updated' && Array.isArray(msg.params.plan)) {
        const estados: Record<string, PlanStep['estado']> = { pending: 'pendente', inProgress: 'andamento', completed: 'feita' };
        const steps = (msg.params.plan as Array<{ step?: unknown; status?: unknown }>)
          .filter((p) => typeof p.step === 'string' && p.step.trim())
          .map((p) => ({ texto: String(p.step).trim(), estado: estados[String(p.status)] ?? 'pendente' }));
        return [{ type: 'plan', steps }];
      }
      const item = msg.params.item;
      if ((msg.method === 'item/started' || msg.method === 'item/completed') && item?.type === 'collabAgentToolCall') {
        return codexSubagents(item, state.sessionId);
      }
      if (msg.method === 'item/started' && item?.type === 'commandExecution') {
        return [{ type: 'tool', id: item.id, name: 'command', input: { command: item.command } }];
      }
      if (msg.method === 'item/completed' && item?.type === 'fileChange') {
        return [{ type: 'tool', id: item.id, name: 'file_change', input: { changes: item.changes } }];
      }
      if (msg.method === 'item/started' && item?.type === 'mcpToolCall') {
        const t = codexMcpTool(item);
        return t ? [{ type: 'tool', id: item.id, ...t }] : [];
      }
      const id = msg.method === 'item/agentMessage/delta' ? msg.params.itemId : item?.id;
      const delta = msg.method === 'item/agentMessage/delta' ? msg.params.delta
        : msg.method === 'item/completed' && item?.type === 'agentMessage' && !streamed.has(id) ? item.text : undefined;
      if (typeof delta === 'string' && delta) {
        const text = !streamed.has(id) && state.text ? MESSAGE_BREAK + delta : delta;
        streamed.add(id);
        state.text += text;
        return [{ type: 'text', text }];
      }
      if (msg.method === 'turn/completed') {
        finished = true;
        state.finished = true;
        const turn = msg.params.turn;
        return turn?.status === 'completed'
          ? [{ type: 'done', sessionId: state.sessionId, text: state.text }]
          : [{ type: 'error', message: String(turn?.error?.message ?? 'O Codex interrompeu o turno.') }];
      }
      return [];
    },
  };
}
