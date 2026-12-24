// Servidor MCP local com as ferramentas do AgentOps que não são do navegador: logs de produção (agentes
// com `logs:`) e base de casos (agentes com `casos:`). Mesmo modelo do navegador: um token por turno,
// revogado quando o turno acaba; as ferramentas que cada turno vê dependem do agente e do nível da máquina.

import { randomBytes } from 'node:crypto';
import { startMcpServer, type McpCallResult, type McpHost, type McpServerHandle } from './browser/mcp.ts';
import { callCaseTool, caseInstructions, caseTools, CASE_TOOL_NAMES, type CasesScope } from './cases.ts';
import { callLogsTool, logsInstructions, logsTools, LOGS_TOOL_NAMES, type LogsScope, type LogsToolDeps } from './logs/agent-tools.ts';
import type { McpServerSpec, PermissionLevel } from '../engine/types.ts';

export const TOOLS_SERVER = 'agentops_ferramentas';

export interface ToolsRequest {
  chatId: string;
  agente: string;
  permissao: PermissionLevel;
  /** Escopo dos logs (agente com `logs:`). */
  logs?: LogsScope;
  /** Raiz da pasta de agentes com a base de casos (agente com `casos:`). */
  casos?: string;
}

/** Acesso de um turno (mesmo formato do acesso ao navegador). */
export interface ToolsAccess {
  server: McpServerSpec;
  instructions?: string;
  release: () => void;
}

interface Grant {
  chatId: string;
  agente: string;
  logs?: LogsScope;
  casos?: CasesScope;
}

export function agentToolsModule(deps: { version: string; logs?: () => LogsToolDeps | undefined }) {
  const grants = new Map<string, Grant>();
  let server: Promise<McpServerHandle> | undefined;

  const host: McpHost<Grant> = {
    name: 'agentops-ferramentas',
    version: deps.version,
    auth: (token) => grants.get(token),
    instructions: (g) => instructionsFor(g),
    tools: (g) => [...(g.logs ? logsTools() : []), ...(g.casos ? caseTools(g.casos) : [])],
    call: async (g, nome, args): Promise<McpCallResult> => {
      try {
        if (LOGS_TOOL_NAMES.includes(nome) && g.logs) {
          const d = deps.logs?.();
          if (!d) throw new Error('Os logs de produção não estão disponíveis nesta máquina.');
          return await callLogsTool(d, g.logs, nome, args);
        }
        if (CASE_TOOL_NAMES.includes(nome) && g.casos) return callCaseTool(g.casos, nome, args);
        throw new Error(`Ferramenta não liberada: ${nome}`);
      } catch (err) {
        return { content: [{ type: 'text', text: (err as Error).message || 'Erro na ferramenta.' }], isError: true };
      }
    },
  };

  function instructionsFor(g: Grant): string {
    return [g.logs ? logsInstructions(g.logs) : '', g.casos ? caseInstructions(g.casos) : ''].filter(Boolean).join('\n\n');
  }

  const ensureServer = () => {
    server ??= startMcpServer(host).catch((err) => {
      server = undefined;
      throw err;
    });
    return server;
  };

  /** Acesso do turno; undefined quando o agente não tem nenhuma dessas ferramentas. */
  async function access(req: ToolsRequest): Promise<ToolsAccess | undefined> {
    const logsOk = !!req.logs && !!deps.logs;
    if (!logsOk && !req.casos) return undefined;
    const srv = await ensureServer();
    const token = randomBytes(24).toString('hex');
    const grant: Grant = {
      chatId: req.chatId,
      agente: req.agente,
      ...(logsOk ? { logs: req.logs } : {}),
      ...(req.casos ? { casos: { raiz: req.casos, leitura: req.permissao === 'leitura', autor: req.agente } } : {}),
    };
    grants.set(token, grant);
    const nomes = host.tools(grant).map((t) => t.name).join(', ');
    return {
      server: { name: TOOLS_SERVER, url: srv.url, token },
      instructions: `## Ferramentas do AgentOps\n${instructionsFor(grant)}\nAs ferramentas ficam no servidor MCP ${TOOLS_SERVER} (${nomes}).`,
      release: () => { grants.delete(token); },
    };
  }

  return {
    access,
    /** Quantos turnos têm acesso agora (para testes e diagnóstico). */
    active: () => grants.size,
    stop: () => {
      grants.clear();
      void server?.then((s) => s.close()).catch(() => {});
    },
  };
}
