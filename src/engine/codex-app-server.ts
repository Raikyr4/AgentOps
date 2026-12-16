// Conversa curta com o `codex app-server` oficial (JSON-RPC por linha em stdin/stdout):
// lista de modelos da conta (model/list) e quem está logado (account/read).
// É o mesmo caminho que o app do Codex usa; o AgentOps não lê o auth.json.

import { spawn } from 'node:child_process';
import { killTree, spawnable } from './platform.ts';
import pkg from '../../package.json' with { type: 'json' };

export interface CodexRpcResult {
  [id: number]: { result?: any; error?: { message?: string } };
}

/** Abre o app-server, faz o initialize, manda os pedidos e fecha. */
export function codexRpc(
  requests: { method: string; params?: unknown }[],
  opts: { accountDir?: string; bin?: string; timeoutMs?: number; follow?: (id: number, result: any) => { method: string; params?: unknown } | undefined } = {},
): Promise<CodexRpcResult> {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = spawnable(opts.bin ?? 'codex', ['app-server']);
    } catch (err) {
      reject(err);
      return;
    }
    const env: NodeJS.ProcessEnv = { ...process.env, ...target.env };
    if (opts.accountDir) env.CODEX_HOME = opts.accountDir;
    const child = spawn(target.file, target.args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const results: CodexRpcResult = {};
    let pending = 0;
    let nextId = 10;
    let buf = '';
    let done = false;
    let stderr = '';

    const send = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
    const request = (method: string, params?: unknown) => {
      pending++;
      send({ id: nextId++, method, params: params ?? {} });
    };
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch { /* já fechou */ }
      if (child.pid) killTree(child.pid);
      if (err) reject(err);
      else resolve(results);
    };
    const timer = setTimeout(() => finish(new Error('O Codex demorou demais para responder.')), opts.timeoutMs ?? 25_000);

    child.on('error', (err) => finish(err));
    child.on('close', () => finish(pending ? new Error(stderr.trim().split('\n').pop() || 'O Codex fechou antes de responder.') : undefined));
    child.stderr.setEncoding('utf8').on('data', (c: string) => { stderr = (stderr + c).slice(-4000); });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; }
        if (typeof msg.id !== 'number') continue;
        if (msg.id === 1) {
          // initialize respondido: avisa e manda os pedidos.
          send({ method: 'initialized' });
          for (const r of requests) request(r.method, r.params);
          if (!pending) finish();
          continue;
        }
        pending--;
        results[msg.id] = { result: msg.result, error: msg.error };
        const more = msg.result && opts.follow?.(msg.id, msg.result);
        if (more) request(more.method, more.params);
        if (!pending) finish();
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agentops', title: 'AgentOps', version: pkg.version } } });
  });
}

export interface CodexModelRaw {
  id?: string;
  model?: string;
  displayName?: string;
  description?: string;
  hidden?: boolean;
  isDefault?: boolean;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: { reasoningEffort?: string }[];
}

/** Todos os modelos visíveis da conta, seguindo a paginação. */
export async function codexModelList(accountDir?: string, bin?: string): Promise<CodexModelRaw[]> {
  const pages: CodexModelRaw[][] = [];
  const res = await codexRpc([{ method: 'model/list', params: {} }], {
    accountDir,
    bin,
    follow: (_id, result) => {
      pages.push(Array.isArray(result?.data) ? result.data : []);
      return result?.nextCursor ? { method: 'model/list', params: { cursor: result.nextCursor } } : undefined;
    },
  });
  const err = Object.values(res).find((r) => r.error)?.error;
  if (err && !pages.length) throw new Error(err.message ?? 'model/list falhou');
  return pages.flat().filter((m) => !m.hidden);
}

export interface CodexAccount {
  type: string;
  email?: string;
  planType?: string;
}

/** Quem está logado nesta pasta do Codex (null: ninguém). */
export async function codexAccount(accountDir?: string, bin?: string): Promise<CodexAccount | null> {
  const res = await codexRpc([{ method: 'account/read', params: {} }], { accountDir, bin, timeoutMs: 15_000 });
  const r = Object.values(res)[0];
  if (r?.error) throw new Error(r.error.message ?? 'account/read falhou');
  return (r?.result?.account as CodexAccount | null) ?? null;
}
