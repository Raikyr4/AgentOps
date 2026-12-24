// Servidor MCP mínimo por HTTP local (JSON-RPC, uma resposta JSON por pedido), para os CLIs dos agentes
// usarem ferramentas do AgentOps. Escuta só em 127.0.0.1, exige um token por turno (Bearer) e recusa
// pedidos com Origin (vindos de uma página web) ou com outro Host (DNS rebinding).

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

export type McpContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

export interface McpCallResult {
  content: McpContent[];
  isError?: boolean;
}

/** Quem atende as ferramentas. `C` é o contexto do token (a conversa e o agente do turno). */
export interface McpHost<C> {
  name: string;
  version: string;
  /** Contexto do token; undefined = token inválido, vencido ou revogado. */
  auth(token: string): C | undefined;
  instructions?(ctx: C): string | undefined;
  tools(ctx: C): McpTool[];
  call(ctx: C, name: string, args: Record<string, unknown>): Promise<McpCallResult>;
}

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

const rpcError = (id: RpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** Responde a uma mensagem JSON-RPC. Notificação (sem id) não tem resposta. */
export async function handleRpc<C>(host: McpHost<C>, ctx: C, msg: RpcRequest): Promise<object | undefined> {
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Pedido inválido.');
  if (msg.id === undefined || msg.id === null) return undefined;
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize': {
      // Só ferramentas: o básico é igual em todas as versões do protocolo, então vale a que o cliente pedir.
      const protocolVersion = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18';
      const instructions = host.instructions?.(ctx);
      return ok({ protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: host.name, version: host.version }, ...(instructions ? { instructions } : {}) });
    }
    case 'ping':
    case 'server/discover':
      return ok({});
    case 'tools/list':
      return ok({ tools: host.tools(ctx) });
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments as Record<string, unknown> : {};
      if (!host.tools(ctx).some((t) => t.name === name)) return ok({ content: [{ type: 'text', text: `Ferramenta desconhecida ou não liberada: ${name}` }], isError: true });
      try {
        return ok(await host.call(ctx, name, args));
      } catch (err) {
        return ok({ content: [{ type: 'text', text: (err as Error).message || 'Erro na ferramenta.' }], isError: true });
      }
    }
    default:
      return rpcError(msg.id, -32601, `Método não suportado: ${msg.method}`);
  }
}

const MAX_BODY = 4 * 1024 * 1024;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('corpo grande demais'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export interface McpServerHandle {
  url: string;
  port: number;
  close(): Promise<void>;
}

/** Sobe o servidor numa porta livre de 127.0.0.1. O endereço é `http://127.0.0.1:<porta>/mcp`. */
export function startMcpServer<C>(host: McpHost<C>): Promise<McpServerHandle> {
  let port = 0;
  const send = (res: ServerResponse, status: number, body?: object, headers: Record<string, string> = {}) => {
    const data = body ? JSON.stringify(body) : '';
    res.writeHead(status, { ...(body ? { 'content-type': 'application/json' } : {}), 'cache-control': 'no-store', ...headers });
    res.end(data);
  };
  const server = createServer((req, res) => {
    void (async () => {
      const hostHeader = String(req.headers.host ?? '').toLowerCase();
      if (hostHeader !== `127.0.0.1:${port}` && hostHeader !== `localhost:${port}`) return send(res, 403);
      // Os CLIs não mandam Origin; uma página web sempre manda.
      if (req.headers.origin) return send(res, 403);
      if ((req.url ?? '').split('?')[0] !== '/mcp') return send(res, 404);
      if (req.method !== 'POST') return send(res, 405, undefined, { allow: 'POST' });
      const auth = String(req.headers.authorization ?? '');
      const token = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
      const ctx = token ? host.auth(token) : undefined;
      if (ctx === undefined) return send(res, 401, rpcError(null, -32001, 'Acesso ao navegador encerrado ou inválido.'));
      let parsed: unknown;
      try {
        parsed = JSON.parse(await readBody(req));
      } catch {
        return send(res, 400, rpcError(null, -32700, 'JSON inválido.'));
      }
      if (Array.isArray(parsed)) {
        const out = (await Promise.all(parsed.map((m) => handleRpc(host, ctx, m as RpcRequest)))).filter(Boolean);
        return out.length ? send(res, 200, out) : send(res, 202);
      }
      const out = await handleRpc(host, ctx, parsed as RpcRequest);
      return out ? send(res, 200, out) : send(res, 202);
    })().catch(() => {
      if (!res.headersSent) send(res, 500);
      else res.end();
    });
  });
  // Conexões de clientes que ficam abertas não seguram o fechamento do app.
  server.keepAliveTimeout = 5_000;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as AddressInfo).port;
      server.unref();
      resolve({
        url: `http://127.0.0.1:${port}/mcp`,
        port,
        close: () => new Promise<void>((done) => {
          server.closeAllConnections?.();
          server.close(() => done());
        }),
      });
    });
  });
}
