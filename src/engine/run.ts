// Ponto de entrada do motor: roda um turno de um agente e entrega os eventos em streaming.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { claudeAdapter, claudeAsksHost } from './claude.ts';
import { codexAdapter } from './codex.ts';
import { codexTurn } from './codex-turn.ts';
import { claudeHostDecision, type HostRequest } from './host-permissions.ts';
import { killTree, spawnable } from './platform.ts';
import type { EngineAdapter, EngineEvent, EngineName, ParseState, RunOptions } from './types.ts';

const adapters: Record<EngineName, EngineAdapter> = {
  claude: claudeAdapter,
  codex: codexAdapter,
};

/** Resposta ao CLI quando a pessoa nega (ou o tempo acaba), por tipo de pedido. */
const NEGADO: Record<'comando' | 'arquivo' | 'leitura' | 'ferramenta', string> = {
  comando: 'Comando não aprovado no AgentOps.',
  arquivo: 'Gravação não aprovada no AgentOps.',
  leitura: 'Leitura fora das pastas da conversa não aprovada no AgentOps.',
  ferramenta: 'Ferramenta não aprovada no AgentOps.',
};

export function getAdapter(engine: EngineName): EngineAdapter {
  const adapter = adapters[engine];
  if (!adapter) throw new Error(`Motor desconhecido: ${engine}`);
  return adapter;
}

/**
 * Roda um turno e devolve os eventos conforme chegam.
 * Sempre termina com exatamente um evento 'done' ou 'error'.
 */
export async function* runTurn(opts: RunOptions): AsyncGenerator<EngineEvent> {
  const adapter = getAdapter(opts.engine);
  const codex = opts.engine === 'codex' && opts.approvalCommands?.length ? codexTurn(opts) : undefined;
  // Editar e Comandos: o que o Claude Code perguntaria no terminal (comando, gravação ou leitura fora das pastas, pergunta) vira cartão na conversa.
  const claudeHost = opts.engine === 'claude' && claudeAsksHost(opts.permission);
  // Pastas liberadas para leitura: as da lista da máquina e as aprovadas no cartão neste turno (host-permissions.ts).
  const liberadas: string[] = [...(opts.readDirs ?? [])];
  // Chamadas que a pessoa decidiu num cartão: se negou, não foi a permissão da máquina (o aviso de recusas não as lista).
  const decididas = new Set<string>();
  // Com mensagens no meio do turno (opts.steer), o Claude recebe o prompt como JSON e a entrada fica aberta.
  const claudeStream = opts.engine === 'claude' && (claudeHost || !!opts.steer);
  const duplex = !!codex || claudeStream;
  const cmd = codex?.command ?? adapter.buildCommand(opts);
  const state: ParseState = { text: '', finished: false };

  let target;
  try {
    target = spawnable(cmd.bin, cmd.args);
  } catch (err) {
    yield { type: 'error', message: describeSpawnError(cmd.bin, err as Error) };
    return;
  }
  const child = spawn(target.file, target.args, {
    cwd: opts.cwd,
    env: { ...process.env, ...target.env, ...cmd.env },
    stdio: [(duplex || cmd.stdin !== undefined ? 'pipe' : 'ignore') as 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  if (child.stdin) {
    child.stdin.on('error', () => { /* o processo saiu antes de ler: o erro chega pelo stderr/código */ });
    if (cmd.stdin !== undefined) child.stdin.end(cmd.stdin, 'utf8');
  }

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000);
  });

  let spawnError: Error | undefined;
  child.on('error', (err) => { spawnError = err; });

  const exited = new Promise<number | null>((resolve) => {
    child.on('close', (code) => resolve(code));
  });

  let stopping = false;
  const stop = () => {
    if (stopping || child.exitCode !== null || child.signalCode !== null) return;
    stopping = true;
    if (duplex && child.stdin?.writable) child.stdin.end();
    if (child.pid) killTree(child.pid);
    else child.kill('SIGTERM');
  };
  const engineClosed = new AbortController();
  const signal = opts.signal ? AbortSignal.any([opts.signal, engineClosed.signal]) : engineClosed.signal;
  child.once('exit', () => engineClosed.abort());
  child.once('close', () => engineClosed.abort());
  let startupTimedOut = false;
  const startupTimer = duplex ? setTimeout(() => {
    startupTimedOut = true;
    stop();
  }, 30_000) : undefined;
  const send = (msg: object) => {
    if (!signal.aborted && child.stdin?.writable) child.stdin.write(JSON.stringify(msg) + '\n');
  };
  // Mensagens do usuário no meio do turno. No Claude, cada uma lida volta repetida (--replay-user-messages):
  // um `result` com mensagem ainda não lida não encerra, porque o CLI vai responder a ela num turno a mais.
  const counting = opts.engine === 'claude' && !!opts.steer;
  let sent = 0;
  let replayed = 0;
  let accepting = false;
  const sendUser = (text: string) => {
    send({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: opts.sessionId ?? '' });
    sent++;
  };
  const deliver = (text: string): boolean => {
    if (!accepting || signal.aborted || state.finished || !child.stdin?.writable) return false;
    if (codex) return codex.steer(text, send, state);
    sendUser(text);
    return true;
  };
  const onAbort = () => {
    stop();
    try { codex?.release(); } catch { /* o arquivo só acrescenta regras restritivas */ }
  };
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (opts.signal?.aborted) stop();
    if (codex) codex.start(send);
    if (claudeHost) send({ type: 'control_request', request_id: 'agentops-init', request: { subtype: 'initialize' } });
    else if (claudeStream) { sendUser(opts.prompt); accepting = true; }
    if (codex) accepting = true;
    if (opts.steer && (codex || claudeStream)) opts.steer(deliver);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    for await (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('{')) continue;
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (counting && obj.type === 'user' && obj.isReplay) {
        replayed++;
        continue;
      }
      if (counting && obj.type === 'result') {
        if (replayed < sent && !signal.aborted) continue;
        accepting = false;
      }
      if (claudeHost && obj.type === 'control_response') {
        const response = obj.response as { request_id?: string; subtype?: string; error?: string } | undefined;
        if (response?.request_id === 'agentops-init') {
          if (response.subtype !== 'success') throw new Error(response.error ?? 'O Claude recusou o protocolo de aprovação.');
          clearTimeout(startupTimer);
          sendUser(opts.prompt);
          accepting = true;
        }
        continue;
      }
      if (claudeHost && obj.type === 'control_request') {
        const request = (obj.request ?? {}) as HostRequest & { tool_use_id?: string };
        // O que o Claude Code perguntaria no terminal, o AgentOps pergunta na conversa (host-permissions.ts).
        const d = claudeHostDecision(request, { permission: opts.permission ?? 'editar', accountDir: opts.accountDir, liberadas });
        let decision: Record<string, unknown>;
        if (d.action === 'allow') {
          decision = { behavior: 'allow', updatedInput: request.input };
        } else if (d.action === 'question') {
          let answers: Record<string, string> | undefined;
          yield { type: 'question', questions: d.questions, signal, respond: (a) => { answers = a; } };
          if (request.tool_use_id) decididas.add(request.tool_use_id);
          decision = answers && !signal.aborted
            ? { behavior: 'allow', updatedInput: { ...request.input, answers } }
            : { behavior: 'deny', message: 'O usuário não respondeu a tempo no AgentOps. Se ainda precisar da resposta, encerre o turno com um bloco pergunta.' };
        } else if (d.action === 'approval') {
          let approved = false;
          yield { type: 'approval', kind: d.kind, command: d.command, ...(d.detail ? { detail: d.detail } : {}), cwd: opts.cwd, signal, respond: (ok) => { approved = ok; } };
          if (request.tool_use_id) decididas.add(request.tool_use_id);
          decision = approved && !signal.aborted
            ? { behavior: 'allow', updatedInput: request.input, ...(d.grant.length ? { updatedPermissions: d.grant } : {}) }
            : { behavior: 'deny', message: NEGADO[d.kind] };
          // Leitura aprovada com a pasta liberada: as próximas leituras nela (mesmo as pedidas ao mesmo tempo) não perguntam de novo.
          if (approved && d.kind === 'leitura' && d.detail && d.grant.length) liberadas.push(d.detail);
        } else decision = { behavior: 'deny', message: d.message };
        send({ type: 'control_response', response: {
          subtype: 'success', request_id: obj.request_id, response: { ...decision, toolUseID: request.tool_use_id },
        } });
        continue;
      }
      const events = codex ? await codex.receive(obj, state, send, signal) : adapter.parse(obj, state);
      for (const event of events) {
        if (event.type === 'session') clearTimeout(startupTimer);
        if (event.type === 'done' && event.denials) {
          // Fica só o que a permissão recusou (o que a pessoa negou num cartão ela já sabe); o id é interno.
          const denials = event.denials.filter((d) => !d.id || !decididas.has(d.id)).map(({ id: _id, ...d }) => d);
          yield { ...event, denials };
          continue;
        }
        yield event;
      }
      if (state.finished) accepting = false;
      if (duplex && state.finished) break;
    }

    if (state.finished) return;
    const code = await exited;

    if (opts.signal?.aborted) {
      yield { type: 'error', message: 'Execução cancelada.' };
    } else if (startupTimedOut) {
      yield { type: 'error', message: `O ${adapter.name} excedeu o tempo para inicializar o protocolo de aprovação.` };
    } else if (spawnError) {
      yield { type: 'error', message: describeSpawnError(cmd.bin, spawnError) };
    } else {
      const detail = stderr.trim() || `o processo terminou com código ${code}`;
      yield { type: 'error', message: `${adapter.name}: ${detail}` };
    }
  } catch (err) {
    if (!state.finished) yield { type: 'error', message: (err as Error).message };
  } finally {
    accepting = false;
    opts.steer?.(undefined);
    clearTimeout(startupTimer);
    engineClosed.abort();
    opts.signal?.removeEventListener('abort', onAbort);
    if (duplex && !stopping && child.exitCode === null && child.signalCode === null) {
      if (child.stdin?.writable) child.stdin.end();
      let closeTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([exited, new Promise<void>((done) => { closeTimer = setTimeout(done, 300); })]);
      clearTimeout(closeTimer);
    }
    if (child.exitCode === null && !child.killed) stop();
    if (duplex) {
      child.stdin?.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
    }
    codex?.release();
  }
}

/** Conveniência: roda o turno inteiro e devolve só o resultado final. */
export async function runToEnd(opts: RunOptions): Promise<Extract<EngineEvent, { type: 'done' }>> {
  for await (const ev of runTurn(opts)) {
    if (ev.type === 'done') return ev;
    if (ev.type === 'error') throw new Error(ev.message);
  }
  throw new Error('O motor terminou sem resultado.');
}

function describeSpawnError(bin: string, err: Error): string {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') {
    return `Não encontrei o executável "${bin}". Instale o CLI e faça login antes de usar o AgentOps.`;
  }
  return err.message;
}
