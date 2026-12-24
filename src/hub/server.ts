// Servidor do hub de agentes e de skills: API JSON sobre node:http, dados em SQLite (HubStore).
// As rotas de agentes (/api/agentes) e de skills (/api/skills) são as mesmas, montadas duas vezes com o tipo.
// Processo à parte do app (roda com `npm run hub` ou `node scripts/hub.ts`), para poder ir a um servidor do time sem mudar nada.
//
// Identidade: em desenvolvimento, quem chama diz quem é nos cabeçalhos x-hub-usuario e x-hub-nome. Num servidor de verdade
// isso vira um login (token por pessoa ou SSO) trocando só a função `identify`. Com HUB_TOKEN, todo pedido precisa do token.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { HubError, HubStore, type Usuario } from './store.ts';
import {
  HUB_HEADER_NOME, HUB_HEADER_USUARIO, HUB_LIMITES, HUB_NOME_RE, HUB_PROTOCOLO, HUB_RECURSOS, HUB_ROTA, HUB_TIPOS, packageProblems,
  type HubAgentMeta, type HubHealth, type HubItemQuery, type HubOrdem, type HubPublishInput, type HubRecurso, type HubSkillMeta, type HubTipo,
} from '../shared/hub.ts';

export interface HubServerOptions {
  /** Pasta dos dados (hub.db). */
  dados: string;
  porta?: number;
  /** Endereço de escuta; padrão só esta máquina. */
  host?: string;
  /** Token compartilhado exigido em todo pedido (opcional). */
  token?: string;
  /** Linha de log por pedido (sem corpo nem cabeçalhos). */
  log?: (linha: string) => void;
  agora?: () => number;
}

export interface HubServer {
  server: Server;
  store: HubStore;
  url: string;
  close(): Promise<void>;
}

const ORDENS: HubOrdem[] = ['em-alta', 'nota', 'instalacoes', 'recentes'];

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function header(req: IncomingMessage, nome: string): string {
  const v = req.headers[nome];
  const s = Array.isArray(v) ? v[0] ?? '' : v ?? '';
  try {
    return decodeURIComponent(s).trim();
  } catch {
    return '';
  }
}

/** Quem está pedindo. Ponto único para trocar por um login de verdade num servidor aberto a mais gente. */
function identify(req: IncomingMessage): Usuario | undefined {
  const login = header(req, HUB_HEADER_USUARIO).slice(0, 120);
  if (!login) return undefined;
  const nome = header(req, HUB_HEADER_NOME).slice(0, 80) || login.split(/[\\/]/).pop()!;
  return { login, nome };
}

function requireUser(req: IncomingMessage): Usuario {
  const u = identify(req);
  if (!u) throw new HubError(401, 'Identifique-se: o AgentOps manda o usuário desta máquina em cada pedido.');
  return u;
}

function tokenOk(req: IncomingMessage, token?: string): boolean {
  if (!token) return true;
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
  if (!m) return false;
  const a = Buffer.from(m[1]!.trim());
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).length;
    if (total > HUB_LIMITES.corpoBytes) throw new HubError(413, 'Pedido grande demais.');
    chunks.push(c as Buffer);
  }
  if (!total) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HubError(400, 'JSON inválido.');
  }
}

/** Metadados do agente vindos do app: só o que o hub mostra, conferido campo a campo. */
function cleanMeta(v: unknown): HubAgentMeta {
  const m = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const nome = text(m.nome, 64);
  if (!HUB_NOME_RE.test(nome)) throw new HubError(400, 'Nome de agente inválido.');
  const opt = (k: string, max: number) => (text(m[k], max) ? { [k]: text(m[k], max) } : {});
  const skills = Array.isArray(m.skills) ? [...new Set(m.skills.map((s) => text(s, 80)).filter(Boolean))].slice(0, 60) : [];
  const recursos = Array.isArray(m.recursos) ? HUB_RECURSOS.filter((r) => (m.recursos as unknown[]).includes(r)) : [];
  return {
    nome,
    ...opt('titulo', 80),
    motor: m.motor === 'codex' ? 'codex' : 'claude',
    ...opt('modelo', 60), ...opt('esforco', 20), ...opt('rosto', 30), ...opt('cor', 20), ...opt('humor', 30),
    skills,
    recursos: recursos as HubRecurso[],
  };
}

/** Nome da skill como está no SKILL.md (maiúsculas e pontos valem; a chave no hub sai dele). */
const SKILL_NOME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/** Metadados da skill vindos do app. */
function cleanSkillMeta(v: unknown): HubSkillMeta {
  const m = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const nome = text(m.nome, 80);
  if (!SKILL_NOME_RE.test(nome)) throw new HubError(400, 'Nome de skill inválido.');
  const opt = (k: string, max: number) => (text(m[k], max) ? { [k]: text(m[k], max) } : {});
  return { nome, ...opt('titulo', 80), ...opt('descricao', 400), ...opt('grupo', 40) };
}

function cleanPublish(tipo: HubTipo, v: unknown): HubPublishInput {
  const b = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const meta = tipo === 'skill' ? cleanSkillMeta(b.meta) : cleanMeta(b.meta);
  const resumo = text(b.resumo, HUB_LIMITES.resumo);
  if (!resumo) throw new HubError(400, `Escreva um resumo de uma linha do que ${tipo === 'skill' ? 'a skill' : 'o agente'} faz.`);
  const problemas = packageProblems(b.arquivos, meta.nome, tipo);
  if (problemas.length) throw new HubError(400, `Pacote recusado: ${problemas.slice(0, 4).join('; ')}`);
  const tags = Array.isArray(b.tags)
    ? [...new Set(b.tags.map((t) => text(t, HUB_LIMITES.tag).toLowerCase()).filter(Boolean))].slice(0, HUB_LIMITES.tags)
    : [];
  return {
    produto: text(b.produto, 60),
    meta,
    resumo,
    ...(text(b.sobre, HUB_LIMITES.sobre) ? { sobre: text(b.sobre, HUB_LIMITES.sobre) } : {}),
    tags,
    ...(text(b.notas, HUB_LIMITES.notas) ? { notas: text(b.notas, HUB_LIMITES.notas) } : {}),
    arquivos: (b.arquivos as { caminho: string; conteudo: string }[]).map((f) => ({ caminho: f.caminho, conteudo: f.conteudo })),
  };
}

const intOf = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

type Handler = (req: IncomingMessage, params: string[], url: URL) => unknown;

export function startHubServer(opts: HubServerOptions): Promise<HubServer> {
  const store = new HubStore(join(opts.dados, 'hub.db'), opts.agora);
  const rotas: [string, RegExp, Handler][] = [
    ['GET', /^\/api\/saude$/, (): HubHealth => ({ ok: true, nome: 'AgentOps Hub', protocolo: HUB_PROTOCOLO, ...store.counts(), token: !!opts.token })],
    ['GET', /^\/api\/produtos$/, () => store.products()],
    ['POST', /^\/api\/produtos$/, async (req) => {
      const u = requireUser(req);
      const b = (await readBody(req)) as Record<string, unknown>;
      const nome = text(b.nome, HUB_LIMITES.produtoNome);
      if (!nome) throw new HubError(400, 'Dê um nome à pasta do produto.');
      return store.createProduct(u, nome, text(b.descricao, HUB_LIMITES.produtoDescricao));
    }],
    ['GET', /^\/api\/destaques$/, (_req, _p, url) => store.highlights(url.searchParams.get('tipo') === 'skill' ? 'skill' : 'agente')],
    ['DELETE', /^\/api\/comentarios\/([^/]+)$/, (req, [cid]) => { store.deleteComment(requireUser(req), cid!); return { ok: true }; }],
  ];
  // As mesmas rotas para agentes e skills; um id do outro tipo na rota responde 404.
  for (const tipo of HUB_TIPOS) {
    const base = `\\/api\\/${HUB_ROTA[tipo]}`;
    const re = (resto = '') => new RegExp(`^${base}${resto}$`);
    rotas.push(
      ['GET', re(), (req, _p, url) => {
        const s = url.searchParams;
        const ordem = s.get('ordem') as HubOrdem | null;
        const motor = s.get('motor');
        const q: HubItemQuery = {
          ...(s.get('produto') ? { produto: s.get('produto')! } : {}),
          ...(s.get('q') ? { q: s.get('q')!.slice(0, 120) } : {}),
          ...(ordem && ORDENS.includes(ordem) ? { ordem } : {}),
          ...(tipo === 'agente' && (motor === 'claude' || motor === 'codex') ? { motor } : {}),
          ...(s.get('autor') ? { autor: s.get('autor') === 'eu' ? requireUser(req).login : s.get('autor')! } : {}),
          ...(intOf(s.get('limite')) ? { limite: intOf(s.get('limite'))! } : {}),
        };
        return store.items(tipo, q);
      }],
      ['POST', re(), async (req) => {
        const u = requireUser(req);
        return store.publish(u, tipo, cleanPublish(tipo, await readBody(req)));
      }],
      ['GET', re('\\/([^/]+)'), (req, [id]) => store.item(id!, identify(req), tipo)],
      ['DELETE', re('\\/([^/]+)'), (req, [id]) => { store.unpublish(requireUser(req), id!, tipo); return { ok: true }; }],
      ['GET', re('\\/([^/]+)\\/pacote'), (_req, [id], url) => store.files(id!, intOf(url.searchParams.get('versao')), tipo)],
      ['POST', re('\\/([^/]+)\\/instalacoes'), async (req, [id]) => {
        const u = requireUser(req);
        const b = (await readBody(req)) as Record<string, unknown>;
        const versao = intOf(b.versao);
        if (!versao) throw new HubError(400, 'Versão inválida.');
        store.install(u, id!, versao, tipo);
        return { ok: true };
      }],
      ['PUT', re('\\/([^/]+)\\/avaliacao'), async (req, [id]) => {
        const u = requireUser(req);
        const b = (await readBody(req)) as Record<string, unknown>;
        const nota = Number(b.nota);
        if (!Number.isInteger(nota) || nota < 0 || nota > 5) throw new HubError(400, 'A nota vai de 1 a 5 (0 tira a sua).');
        return store.rate(u, id!, nota, tipo);
      }],
      ['GET', re('\\/([^/]+)\\/comentarios'), (req, [id]) => store.comments(id!, identify(req), tipo)],
      ['POST', re('\\/([^/]+)\\/comentarios'), async (req, [id]) => {
        const u = requireUser(req);
        const b = (await readBody(req)) as Record<string, unknown>;
        const texto = text(b.texto, HUB_LIMITES.comentario);
        if (!texto) throw new HubError(400, 'Escreva o comentário.');
        return store.comment(u, id!, texto, text(b.respostaA, 64) || undefined, intOf(b.versao), tipo);
      }],
    );
  }

  const send = (res: ServerResponse, status: number, corpo: unknown) => {
    const data = JSON.stringify(corpo);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(data);
  };

  const server = createServer(async (req, res) => {
    const inicio = Date.now();
    let status = 500;
    try {
      // Página de um navegador não fala com o hub: o app chama do processo principal, sem Origin.
      if (req.headers.origin) throw new HubError(403, 'Pedido de navegador recusado.');
      if (!tokenOk(req, opts.token)) throw new HubError(401, 'Token do hub ausente ou errado.');
      const url = new URL(req.url ?? '/', 'http://hub.local');
      const caminho = url.pathname.replace(/\/+$/, '') || '/';
      let achou = false;
      for (const [metodo, re, fn] of rotas) {
        const m = re.exec(caminho);
        if (!m) continue;
        achou = true;
        if (metodo !== req.method) continue;
        const params = m.slice(1).map((x) => decodeURIComponent(x));
        const corpo = await fn(req, params, url);
        status = req.method === 'POST' && /\/api\/(agentes|skills|produtos)$/.test(caminho) ? 201 : 200;
        send(res, status, corpo);
        return;
      }
      throw new HubError(achou ? 405 : 404, achou ? 'Método não aceito.' : 'Endereço desconhecido.');
    } catch (err) {
      status = err instanceof HubError ? err.status : 500;
      send(res, status, { erro: err instanceof HubError ? err.message : 'Erro interno do hub.' });
      if (!(err instanceof HubError)) opts.log?.(`[hub] erro: ${(err as Error).stack ?? err}`);
    } finally {
      opts.log?.(`[hub] ${req.method} ${(req.url ?? '').split('?')[0]} ${status} ${Date.now() - inicio}ms`);
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.porta ?? 0, opts.host ?? '127.0.0.1', () => {
      const addr = server.address();
      const porta = typeof addr === 'object' && addr ? addr.port : opts.porta;
      const host = (opts.host ?? '127.0.0.1') === '0.0.0.0' ? '127.0.0.1' : opts.host ?? '127.0.0.1';
      resolve({
        server,
        store,
        url: `http://${host}:${porta}`,
        close: () => new Promise<void>((ok) => {
          server.close(() => { store.close(); ok(); });
          server.closeAllConnections();
        }),
      });
    });
  });
}
