// Cliente de busca: Kibana (proxy interno de busca) ou Elasticsearch direto.
// Só lê: nenhuma chamada grava no cluster.
//
// Consulta incremental, com índice, campos e níveis cadastrados por quem usa.

import type { CollectFilter, FieldMap, InventoryClient, InventoryHost, LogsConfig, LogSource, Occurrence } from './types.ts';

const H = 3600e3;
/** Documentos por requisição (abaixo do max_result_window padrão, 10 000). */
const PAGINA = 4000;
/** Até onde o Elasticsearch pagina por posição (from + size), o max_result_window padrão. */
export const JANELA_ES = 10_000;
/** Requisições de uma janela ao mesmo tempo. */
const PARALELO = 3;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface Connection {
  tipo: LogsConfig['tipo'];
  url: string;
  auth?: string;
  fetch: Fetch;
}

/** Usuário e senha: Basic. Só a senha (sem usuário): chave de API do Elasticsearch. */
export function connection(cfg: Pick<LogsConfig, 'tipo' | 'url' | 'usuario'>, senha: string | undefined, fetchImpl: Fetch = fetch): Connection {
  const url = cfg.url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) throw new Error('Informe o endereço completo, com http:// ou https://.');
  let auth: string | undefined;
  if (cfg.usuario.trim() && senha) auth = `Basic ${Buffer.from(`${cfg.usuario.trim()}:${senha}`, 'utf8').toString('base64')}`;
  else if (senha) auth = `ApiKey ${senha}`;
  return { tipo: cfg.tipo, url, auth, fetch: fetchImpl };
}

export function networkError(e: unknown, url: string): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const cod = err?.cause?.code || err?.name || '';
  if (err?.name === 'TimeoutError') return `${url} não respondeu a tempo.`;
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|ECONNRESET/.test(cod)) {
    return `Não foi possível acessar ${url} (${cod}). Confira o endereço e se esta máquina precisa de VPN.`;
  }
  if (/certificate|CERT_|SELF_SIGNED/i.test(`${cod} ${err?.cause?.message ?? ''}`)) return `${url}: o certificado HTTPS não foi aceito (${cod}).`;
  return `${url}: ${err?.cause?.message || err?.message || String(e)}`;
}

async function call(con: Connection, metodo: string, caminho: string, corpo?: unknown, timeoutS = 120): Promise<any> {
  let r: Response;
  try {
    r = await con.fetch(con.url + caminho, {
      method: metodo,
      headers: {
        ...(con.auth ? { Authorization: con.auth } : {}),
        'kbn-xsrf': 'true',
        ...(corpo ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(timeoutS * 1000),
    });
  } catch (e) {
    throw new Error(networkError(e, con.url));
  }
  if (r.status === 401) throw new Error('Usuário ou senha recusados (401). Confira a credencial do Kibana.');
  if (r.status === 403) throw new Error('Sem permissão para ler esses índices (403).');
  if (!r.ok) {
    const texto = await r.text().catch(() => '');
    throw new Error(`O ${con.tipo === 'kibana' ? 'Kibana' : 'Elasticsearch'} devolveu HTTP ${r.status}${texto ? `: ${texto.slice(0, 200)}` : ''}`);
  }
  return r.json();
}

/** Quem está conectado: confere endereço e credencial. */
export async function whoAmI(con: Connection): Promise<string> {
  const eu = con.tipo === 'kibana'
    ? await call(con, 'GET', '/internal/security/me', undefined, 30).catch(async (e: Error) => {
      // Kibana sem o módulo de segurança: a busca diz se a conexão serve.
      if (/HTTP 404/.test(e.message)) return { username: 'sem login' };
      throw e;
    })
    : await call(con, 'GET', '/_security/_authenticate', undefined, 30).catch(async (e: Error) => {
      if (/HTTP 40[05]/.test(e.message)) return { username: 'sem login' };
      throw e;
    });
  return String(eu?.username ?? 'conectado');
}

/** Buscas ao mesmo tempo numa conexão (todas as fontes e janelas juntas): não sobrecarrega o cluster. */
const MAX_BUSCAS = 4;
const fila = new WeakMap<Connection, { ativas: number; esperando: (() => void)[] }>();

async function vez<T>(con: Connection, f: () => Promise<T>): Promise<T> {
  const q = fila.get(con) ?? { ativas: 0, esperando: [] };
  fila.set(con, q);
  if (q.ativas >= MAX_BUSCAS) await new Promise<void>((ok) => q.esperando.push(ok));
  else q.ativas++;
  try {
    return await f();
  } finally {
    const proximo = q.esperando.shift();
    if (proximo) proximo(); else q.ativas--;
  }
}

/** Busca no índice. No Kibana vai pelo proxy de busca (POST /internal/search/es). */
export function search(con: Connection, indice: string, corpo: unknown, timeoutS = 120): Promise<any> {
  return vez(con, () => searchNow(con, indice, corpo, timeoutS));
}

async function searchNow(con: Connection, indice: string, corpo: unknown, timeoutS: number): Promise<any> {
  if (con.tipo === 'elasticsearch') {
    return call(con, 'POST', `/${encodeURIComponent(indice).replace(/%2C/g, ',').replace(/%2A/g, '*')}/_search?ignore_unavailable=true&allow_no_indices=true`, corpo, timeoutS);
  }
  const j = await call(con, 'POST', '/internal/search/es', { params: { index: indice, body: corpo, ignore_unavailable: true } }, timeoutS);
  if (j?.isPartial || j?.isRunning) throw new Error(`Consulta incompleta no índice ${indice}.`);
  if (!j || typeof j.rawResponse !== 'object' || !j.rawResponse) throw new Error(`Resposta inesperada para ${indice}.`);
  return j.rawResponse;
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** Expande `{AAAA.MM}` (e `{AAAA-MM}`) num índice por mês que a janela toca, com 3 h de folga. */
export function indicesFor(padrao: string, de: Date, ate: Date): string {
  if (!/\{AAAA[.-]MM\}/.test(padrao)) return padrao;
  const ini = new Date(de.getTime() - 3 * H);
  const fim = new Date(ate.getTime() + 3 * H);
  const out: string[] = [];
  let mes = new Date(Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), 1));
  while (mes < fim) {
    const a = mes.getUTCFullYear();
    const m = p2(mes.getUTCMonth() + 1);
    out.push(padrao.replace(/\{AAAA\.MM\}/g, `${a}.${m}`).replace(/\{AAAA-MM\}/g, `${a}-${m}`));
    mes = new Date(Date.UTC(a, mes.getUTCMonth() + 1, 1));
  }
  return out.join(',');
}

const variants = (niveis: string[]) => [...new Set(niveis.flatMap((n) => [n.toUpperCase(), n.toLowerCase(), n[0]!.toUpperCase() + n.slice(1).toLowerCase()]))];

/**
 * Campos que a consulta pede ao cluster. O filtro de _source diferencia maiúsculas: pede também o nome
 * com o último trecho em minúsculas ("excecao.Mensagem" e "excecao.mensagem" convivem em logs antigos).
 */
function sourceFields(c: FieldMap): string[] {
  const out: string[] = [];
  for (const v of Object.values(c).map((x) => x.trim()).filter(Boolean)) {
    out.push(v);
    const i = v.lastIndexOf('.') + 1;
    out.push(v.slice(0, i) + v.slice(i).toLowerCase());
  }
  return [...new Set(out)];
}

/**
 * Consulta da barra do Kibana para a sintaxe do query_string do Elasticsearch (Lucene). Lucene passa
 * como está; do KQL troca o que muda: and/or/not minúsculos, espaço em volta do ":" e comparação
 * (campo >= 10). O que está entre aspas não é tocado.
 */
export function toLucene(consulta: string): string {
  const partes = consulta.trim().split(/("(?:[^"\\]|\\.)*")/);
  return partes.map((p, i) => (i % 2 ? p : p
    .replace(/\s+and\s+/gi, ' AND ')
    .replace(/\s+or\s+/gi, ' OR ')
    .replace(/(^|[\s(])not\s+/gi, '$1NOT ')
    .replace(/([\w.@-]+)\s*:?\s*(>=|<=|>|<)\s*/g, '$1:$2')
    .replace(/\s*:\s*/g, ':'))).join('').trim();
}

/** Problema de sintaxe que dá para ver antes de mandar ao cluster (aspas ou parênteses sem par). */
export function checkQuery(consulta: string): string | undefined {
  const semAspas = consulta.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  if ((semAspas.match(/"/g)?.length ?? 0) % 2) return 'Tem aspas sem fechar.';
  let nivel = 0;
  for (const ch of semAspas.replace(/""/g, '')) {
    if (ch === '(') nivel++;
    else if (ch === ')' && --nivel < 0) return 'Tem um ")" sem "(".';
  }
  return nivel ? 'Tem um "(" sem ")".' : undefined;
}

/** Cláusulas do filtro da coleta: ambientes (no campo e no .keyword) e a consulta digitada. */
export function filterClauses(c: FieldMap, f: CollectFilter | undefined): { filter: unknown[]; mustNot: unknown[] } {
  const filter: unknown[] = [];
  const mustNot: unknown[] = [];
  if (!f) return { filter, mustNot };
  const ambientes = [...new Set(f.ambientes.map((a) => a.trim()).filter(Boolean))];
  if (ambientes.length && c.ambiente) {
    const termos = [{ terms: { [c.ambiente]: ambientes } }, { terms: { [`${c.ambiente}.keyword`]: ambientes } }];
    if (f.modoAmbientes === 'somente') filter.push({ bool: { should: termos, minimum_should_match: 1 } });
    else mustNot.push(...termos);
  }
  const consulta = toLucene(f.consulta ?? '');
  // lenient: campo numérico com texto não derruba a busca; analyze_wildcard: como o Kibana faz
  if (consulta) filter.push({ query_string: { query: consulta, default_field: c.mensagem, lenient: true, analyze_wildcard: true } });
  return { filter, mustNot };
}

/** Erros da janela: nível na lista, ou documento sem nível com cara de erro. Com `filtro`, só o que passa nele. */
export function errorQuery(cfg: Pick<LogsConfig, 'campos' | 'niveis'> & { filtro?: CollectFilter }, de: Date, ate: Date, tamanho = PAGINA) {
  const c = cfg.campos;
  const extra = filterClauses(c, cfg.filtro);
  const filtro: unknown[] = [{ range: { [c.timestamp]: { gte: de.toISOString(), lt: ate.toISOString(), format: 'strict_date_optional_time' } } }, ...extra.filter];
  // palavras inteiras: curinga no começo do termo (*Exception*) obriga o cluster a varrer todos os termos
  const semNivel = { query_string: { query: 'ERROR OR FATAL OR CRITICAL OR Exception OR Traceback', default_field: c.mensagem } };
  const should: unknown[] = c.nivel
    ? [
      { terms: { [c.nivel]: variants(cfg.niveis) } },
      { terms: { [`${c.nivel}.keyword`]: variants(cfg.niveis) } },
      { bool: { must_not: { exists: { field: c.nivel } }, must: semNivel } },
    ]
    : [semNivel];
  return {
    size: tamanho,
    track_total_hits: true,
    sort: [{ [c.timestamp]: 'asc' }],
    _source: sourceFields(c),
    query: { bool: { filter: filtro, should, minimum_should_match: 1, ...(extra.mustNot.length ? { must_not: extra.mustNot } : {}) } },
  };
}

/** Lê um caminho com pontos aceitando objeto aninhado e chave com ponto ("log.level" literal do ECS). */
export function getPath(obj: unknown, caminho: string): unknown {
  if (!caminho || obj == null || typeof obj !== 'object') return undefined;
  const o = obj as Record<string, unknown>;
  if (caminho in o) return o[caminho];
  const partes = caminho.split('.');
  for (let i = partes.length - 1; i >= 1; i--) {
    const chave = partes.slice(0, i).join('.');
    if (chave in o) return getPath(o[chave], partes.slice(i).join('.'));
  }
  // Último recurso: a mesma chave com outra caixa ("Mensagem" e "mensagem").
  const alvo = partes[0]!.toLowerCase();
  const chave = Object.keys(o).find((k) => k.toLowerCase() === alvo);
  if (chave === undefined) return undefined;
  return partes.length === 1 ? o[chave] : getPath(o[chave], partes.slice(1).join('.'));
}

const text = (v: unknown): string => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return text(o.name ?? o.value ?? o.id ?? '');
  }
  return String(v);
};

/** 0.0.0.0 e 1.0.0.0 são a versão padrão do assembly, não a do produto. */
export const validVersion = (v: string) => (/^[01]\.0\.0\.0$/.test(v.split('+')[0]!.trim()) ? '' : v.trim());

/** Versão escrita na mensagem: "[Versão: 1.2.3]", "[Version: 1.2.3]" ou "version=1.2.3". */
export function versionFromMessage(m: string): string {
  const r = /\[Vers(?:ã|a)o:\s*([^\]\s]{1,40})\s*\]|\[Version:\s*([^\]\s]{1,40})\s*\]|\bversion[=:]\s*v?(\d+(?:\.\d+){1,3}[\w.+-]*)/i.exec(m);
  return r ? (r[1] ?? r[2] ?? r[3] ?? '') : '';
}

/** Tenant escrito na mensagem: "[Tenant: X]". */
const tenantFromMessage = (m: string) => /\[Tenant:\s*([^\]]{1,60})\]/i.exec(m)?.[1]?.trim() ?? '';

const PARECE_ERRO = /\b(ERROR|FATAL|CRITICAL)\b|Exception\b|\w+Error\b|Traceback/;

/** Converte um hit do Elasticsearch em ocorrência. Null quando não é erro. */
export function toOccurrence(hit: any, fonte: LogSource, cfg: Pick<LogsConfig, 'campos' | 'niveis'>): Occurrence | null {
  const s = hit?._source ?? {};
  const c = cfg.campos;
  let mensagem = text(getPath(s, c.mensagem));
  const stack = c.stack ? text(getPath(s, c.stack)) : '';
  if (stack && !mensagem.includes(stack.slice(0, 80))) mensagem = mensagem ? `${mensagem}\n${stack}` : stack;
  const nivel = text(getPath(s, c.nivel)).toUpperCase();
  const aceitos = cfg.niveis.map((n) => n.toUpperCase());
  if (nivel && !aceitos.includes(nivel)) return null;
  if (!nivel && !PARECE_ERRO.test(mensagem)) return null;
  const ts = text(getPath(s, c.timestamp));
  const data = ts ? new Date(ts) : null;
  if (!data || Number.isNaN(data.getTime())) return null;
  return {
    docId: text(hit._id) ? `${text(hit._index)}/${text(hit._id)}` : `${ts}|${mensagem.length}|${mensagem.slice(0, 40)}`,
    ts: data.toISOString(),
    fonte: fonte.id,
    ambiente: text(getPath(s, c.ambiente)) || 'N/A',
    host: text(getPath(s, c.host)) || 'N/A',
    tenant: text(getPath(s, c.tenant)) || tenantFromMessage(mensagem) || 'N/A',
    versao: validVersion(text(getPath(s, c.versao))) || validVersion(versionFromMessage(mensagem)) || 'N/A',
    processo: text(getPath(s, c.processo)) || 'N/A',
    nivel: nivel || 'ERROR',
    mensagem,
  };
}

/** Falha de rede que costuma passar sozinha (conexão lenta pela VPN, queda no meio da resposta). */
export const TRANSITORIO = /UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|ECONNRESET|EPIPE|UND_ERR_SOCKET|não respondeu a tempo/;

export async function withRetry<T>(fn: () => Promise<T>, tentativas = 3, esperaMs = 4000): Promise<T> {
  let ultimo: unknown;
  for (let t = 1; t <= tentativas; t++) {
    try {
      return await fn();
    } catch (e) {
      ultimo = e;
      const msg = String((e as Error).message);
      // senha errada, endereço que não existe ou recusado: tentar de novo não muda nada
      if (/401|403/.test(msg) || (/VPN|endereço/.test(msg) && !TRANSITORIO.test(msg))) throw e;
      if (t < tentativas) await new Promise((r) => setTimeout(r, esperaMs * t));
    }
  }
  throw ultimo;
}

const totalDe = (raw: any): number => (typeof raw?.hits?.total === 'object' ? raw.hits.total.value : Number(raw?.hits?.total ?? 0));

/** Intervalo do date_histogram: segundos inteiros, ou milissegundos abaixo de 1 s. */
const intervalo = (passoMs: number) => (passoMs >= 1000 && passoMs % 1000 === 0 ? `${passoMs / 1000}s` : `${Math.max(1, Math.round(passoMs))}ms`);

/** Página da coleta com a contagem por fatia junto (date_histogram), para planejar o resto sem baixar duas vezes. */
export function pagedErrorQuery(cfg: Pick<LogsConfig, 'campos' | 'niveis'> & { filtro?: CollectFilter }, de: Date, ate: Date, passoMs: number, tamanho = PAGINA) {
  return {
    ...errorQuery(cfg, de, ate, tamanho),
    aggs: { fatias: { date_histogram: { field: cfg.campos.timestamp, fixed_interval: intervalo(passoMs), min_doc_count: 1 } } },
  };
}

export interface Bucket {
  inicio: number;
  n: number;
}

/**
 * Divide [de, ate) em páginas de até `pagina` documentos a partir da contagem por fatia. As páginas
 * cobrem a janela sem buracos (documento atrasado cai em alguma). Fatia maior que a página volta
 * em `grandes`, para dividir com um passo menor.
 */
export function planPages(buckets: Bucket[], passoMs: number, de: Date, ate: Date, pagina = PAGINA): { paginas: [Date, Date][]; grandes: [Date, Date][] } {
  const paginas: [Date, Date][] = [];
  const grandes: [Date, Date][] = [];
  const fimJanela = ate.getTime();
  let inicio = de.getTime();
  let soma = 0;
  for (const b of [...buckets].sort((x, y) => x.inicio - y.inicio)) {
    const ini = Math.max(b.inicio, de.getTime());
    const fim = Math.min(b.inicio + passoMs, fimJanela);
    if (fim <= ini || b.n <= 0) continue;
    if (b.n > pagina) {
      if (soma > 0) paginas.push([new Date(inicio), new Date(ini)]);
      grandes.push([new Date(soma > 0 ? ini : inicio), new Date(fim)]);
      inicio = fim;
      soma = 0;
    } else if (soma + b.n > pagina) {
      paginas.push([new Date(inicio), new Date(ini)]);
      inicio = ini;
      soma = b.n;
    } else {
      soma += b.n;
    }
  }
  if (soma > 0 && inicio < fimJanela) paginas.push([new Date(inicio), new Date(fimJanela)]);
  return { paginas, grandes };
}

/** Roda as tarefas com até `n` ao mesmo tempo, devolvendo os resultados na ordem. */
async function* inOrder<T>(tarefas: (() => Promise<T>)[], n: number): AsyncGenerator<T> {
  const fila: Promise<T>[] = [];
  let i = 0;
  const proxima = () => { const p = tarefas[i++]!(); p.catch(() => {}); fila.push(p); };
  while (i < tarefas.length && fila.length < n) proxima();
  while (fila.length) {
    const r = await fila.shift()!;
    if (i < tarefas.length) proxima();
    yield r;
  }
}

/**
 * Lê todos os erros de [de, ate). A primeira requisição já traz a contagem por minuto: se a janela
 * coube numa página, acabou; se não, as páginas saem dessa contagem (nenhum documento é baixado
 * duas vezes) e vão em paralelo. Fatia maior que a página é recontada por segundo e, se preciso,
 * por milissegundo. Página que cresceu entre a contagem e a busca é dividida ao meio
 * (paginar com search_after perde documentos com o mesmo milissegundo sem um PIT).
 * Mais de uma página no mesmo milissegundo: páginas por posição (from/size) até o limite do
 * Elasticsearch (`JANELA_ES`); o que passar disso fica de fora com um aviso, sem travar a coleta.
 */
export async function* fetchErrors(
  con: Connection, cfg: Pick<LogsConfig, 'campos' | 'niveis'> & { filtro?: CollectFilter }, fonte: LogSource, de: Date, ate: Date, esperaMs = 4000,
  pagina = PAGINA, avisar?: (msg: string) => void,
): AsyncGenerator<Occurrence[]> {
  const converter = (hits: unknown[]) => hits.map((h) => toOccurrence(h, fonte, cfg)).filter((o): o is Occurrence => o !== null);
  const buscar = (a: Date, b: Date, corpo: unknown) => withRetry(() => search(con, indicesFor(fonte.indice, a, b), corpo, 180), 4, esperaMs);

  /**
   * Um milissegundo com mais erros que a página: não dá para dividir pelo tempo, então pagina por
   * posição (mesma ordenação a cada página) até o limite do Elasticsearch. Repetido sai pelo id na gravação.
   */
  async function denso(x: Date, y: Date, primeira: unknown[], total: number): Promise<Occurrence[]> {
    const out = converter(primeira);
    const limite = Math.min(total, JANELA_ES);
    for (let from = primeira.length; from < limite; from += pagina) {
      const tamanho = Math.min(pagina, limite - from);
      const raw = await buscar(x, y, { ...errorQuery(cfg, x, y, tamanho), from });
      const hits: unknown[] = raw?.hits?.hits ?? [];
      out.push(...converter(hits));
      if (hits.length < tamanho) break;
    }
    if (total > JANELA_ES) {
      avisar?.(`${total.toLocaleString('pt-BR')} erros no mesmo milissegundo (${x.toISOString()}) na fonte ${fonte.nome}: `
        + `o Elasticsearch entrega até ${JANELA_ES.toLocaleString('pt-BR')} por consulta, ${(total - JANELA_ES).toLocaleString('pt-BR')} ficaram de fora.`);
    }
    return out;
  }

  /** Uma página; se vier incompleta (chegaram documentos), divide ao meio até caber ou chegar a 1 ms. */
  async function pagina1(a: Date, b: Date): Promise<Occurrence[]> {
    const out: Occurrence[] = [];
    const pilha: [Date, Date][] = [[a, b]];
    while (pilha.length) {
      const [x, y] = pilha.pop()!;
      const raw = await buscar(x, y, errorQuery(cfg, x, y, pagina));
      const hits: unknown[] = raw?.hits?.hits ?? [];
      const total = totalDe(raw);
      if (total > hits.length) {
        if (y.getTime() - x.getTime() <= 1) { out.push(...(await denso(x, y, hits, total))); continue; }
        const meio = new Date(Math.floor((x.getTime() + y.getTime()) / 2));
        pilha.push([meio, y], [x, meio]); // o mais antigo sai primeiro
        continue;
      }
      out.push(...converter(hits));
    }
    return out;
  }

  /** Planeja [a, b) com a contagem por fatia; fatias grandes são recontadas por segundo e depois por milissegundo. */
  async function planejar(a: Date, b: Date, buckets: Bucket[], passoMs: number): Promise<[Date, Date][]> {
    const { paginas, grandes } = planPages(buckets, passoMs, a, b, pagina);
    for (const [x, y] of grandes) {
      // 1 ms ainda maior que a página: vai inteiro (pagina1 trata o milissegundo cheio)
      if (passoMs <= 1) { paginas.push([x, y]); continue; }
      const menor = passoMs > 1000 ? 1000 : 1;
      const raw = await buscar(x, y, { ...pagedErrorQuery(cfg, x, y, menor, 0), _source: false });
      paginas.push(...(await planejar(x, y, bucketsDe(raw), menor)));
    }
    return paginas.sort((p, q) => p[0].getTime() - q[0].getTime());
  }

  const passo = Math.max(1000, Math.min(60_000, Math.ceil((ate.getTime() - de.getTime()) / 120)));
  const raw = await buscar(de, ate, pagedErrorQuery(cfg, de, ate, passo, pagina));
  const hits: unknown[] = raw?.hits?.hits ?? [];
  if (totalDe(raw) <= hits.length) {
    yield converter(hits);
    return;
  }
  const paginas = await planejar(de, ate, bucketsDe(raw), passo);
  for await (const parte of inOrder(paginas.map(([a, b]) => () => pagina1(a, b)), PARALELO)) yield parte;
}

const bucketsDe = (raw: any): Bucket[] => (raw?.aggregations?.fatias?.buckets ?? [])
  .map((b: any) => ({ inicio: typeof b.key === 'number' ? b.key : Date.parse(b.key_as_string ?? b.key), n: Number(b.doc_count ?? 0) }))
  .filter((b: Bucket) => Number.isFinite(b.inicio));

// ---------- inventário (ambientes, servidores e versões em qualquer log) ----------

const FATIA_INVENTARIO_H = 4;

/** Agregação por ambiente > servidor > versão (a mais recente primeiro), sem trazer documentos. */
export function inventoryQuery(c: FieldMap, de: Date, ate: Date, sufixo: string) {
  const f = (campo: string) => campo + sufixo;
  const ultima = { ult: { max: { field: c.timestamp } } };
  const periodo = { ...ultima, pri: { min: { field: c.timestamp } } };
  const versoes = c.versao ? { v: { terms: { field: f(c.versao), size: 5, order: { ult: 'desc' } }, aggs: periodo } } : {};
  const nomeDoCliente = c.cliente ? { c: { terms: { field: f(c.cliente), size: 1 } } } : {};
  const dentro = {
    ...ultima,
    ...(c.host ? { h: { terms: { field: f(c.host), size: 1000 }, aggs: { ...ultima, ...versoes } } } : versoes),
    ...(c.tenant ? { t: { terms: { field: f(c.tenant), size: 5000 }, aggs: { ...periodo, ...nomeDoCliente } } } : {}),
    ...(c.cliente ? { cl: { terms: { field: f(c.cliente), size: 5000 }, aggs: periodo } } : {}),
  };
  return {
    size: 0,
    track_total_hits: true,
    query: { bool: { filter: [{ range: { [c.timestamp]: { gte: de.toISOString(), lt: ate.toISOString(), format: 'strict_date_optional_time' } } }] } },
    aggs: { amb: { terms: { field: f(c.ambiente), size: 2000 }, aggs: dentro } },
  };
}

const instante = (x: any): string => {
  const v = x?.value_as_string ?? (typeof x?.value === 'number' ? new Date(x.value).toISOString() : '');
  return v ? new Date(v).toISOString() : '';
};
const quando = (b: any) => instante(b?.ult);
const inicio = (b: any) => instante(b?.pri);

/** Tenant ausente, "N/A" ou negativo não identifica cliente. */
const tenantValido = (t: string) => !!t && !/^(n\/?a|null|undefined|-\d.*)$/i.test(t);

/**
 * Nome do cliente como os logs gravam. "123 - Empresa" vira tenant 123 e nome Empresa;
 * sem número na frente, é só o nome. Tenant negativo (usuário de sistema) não conta.
 */
export function parseClientName(valor: string): { tenant?: string; nome?: string } | undefined {
  const v = valor.replace(/\s+/g, ' ').trim();
  if (!v || /^n\/?a$/i.test(v)) return undefined;
  const m = /^(-?\d+)\s*-\s*(.+)$/.exec(v);
  if (m) return m[1]!.startsWith('-') ? undefined : { tenant: String(Number(m[1])), nome: m[2]!.trim() };
  return { nome: v };
}

export interface InventoryRead {
  hosts: Omit<InventoryHost, 'fontes'>[];
  clientes: Omit<InventoryClient, 'fonte'>[];
  /** Campos configurados que não trouxeram nenhum valor (nome errado ou mapeamento diferente). */
  vazios: string[];
}

/**
 * Inventário de uma fonte em fatias de 4 h (agregação longa estoura o tempo em clusters grandes).
 * Campo texto só agrega pelo `.keyword`; campo keyword (ECS) não tem `.keyword`: tenta os dois.
 */
export async function fetchInventory(
  con: Connection, cfg: Pick<LogsConfig, 'campos'>, fonte: LogSource, de: Date, ate: Date, esperaMs = 3000,
): Promise<InventoryRead> {
  const c = cfg.campos;
  if (!c.ambiente) throw new Error('Configure o campo de ambiente na conexão do Kibana.');
  type Linha = Omit<InventoryHost, 'fontes'> & { versaoEm?: string; inicios: Map<string, string> };
  const linhas = new Map<string, Linha>();
  const clientes = new Map<string, Omit<InventoryClient, 'fonte'>>();
  const vistos = { host: false, versao: false, tenant: false, cliente: false };
  let algum = false;
  let sufixo: string | undefined;

  const cliente = (ambiente: string, tenant: string | undefined, nome: string | undefined, pri: string, ult: string) => {
    if (!tenant && !nome) return;
    const chave = tenant ? `${ambiente}\n#${tenant}` : `${ambiente}\n@${nome!.toLowerCase()}`;
    const e = clientes.get(chave) ?? { ambiente, ...(tenant ? { tenant } : {}), primeira: pri || ult, ultima: ult };
    if (nome && !e.nome) e.nome = nome;
    if (pri && (!e.primeira || pri < e.primeira)) e.primeira = pri;
    if (ult > e.ultima) e.ultima = ult;
    clientes.set(chave, e);
  };

  for (let b = ate.getTime(); b > de.getTime(); b -= FATIA_INVENTARIO_H * H) {
    const fim = new Date(b);
    const ini = new Date(Math.max(de.getTime(), b - FATIA_INVENTARIO_H * H));
    const tentar = sufixo === undefined ? ['.keyword', ''] : [sufixo];
    let raw: any;
    for (const s of tentar) {
      try {
        raw = await withRetry(() => search(con, indicesFor(fonte.indice, ini, fim), inventoryQuery(c, ini, fim, s), 90), 2, esperaMs);
      } catch (e) {
        if (s === tentar[tentar.length - 1]) throw e;
        continue;
      }
      if (raw?.aggregations?.amb?.buckets?.length) { sufixo = s; break; }
      const total = typeof raw?.hits?.total === 'object' ? raw.hits.total.value : Number(raw?.hits?.total ?? 0);
      if (!total) break;
    }
    for (const amb of raw?.aggregations?.amb?.buckets ?? []) {
      algum = true;
      const ambiente = text(amb.key) || 'N/A';
      const hosts = c.host ? amb.h?.buckets ?? [] : [amb];
      for (const h of hosts) {
        const host = c.host ? text(h.key) : '';
        if (host) vistos.host = true;
        const chave = `${ambiente}\n${host}`;
        const e = linhas.get(chave) ?? { ambiente, host, documentos: 0, ultima: '', inicios: new Map<string, string>() };
        e.documentos += Number(h.doc_count ?? 0);
        const visto = quando(h);
        if (visto > e.ultima) e.ultima = visto;
        for (const x of h.v?.buckets ?? []) {
          const versao = validVersion(text(x.key));
          if (!versao) continue;
          vistos.versao = true;
          const p = inicio(x);
          const antes = e.inicios.get(versao);
          if (p && (!antes || p < antes)) e.inicios.set(versao, p);
          const vEm = quando(x);
          if (!e.versaoEm || vEm > e.versaoEm) { e.versao = versao; e.versaoEm = vEm; }
        }
        linhas.set(chave, e);
      }
      for (const t of amb.t?.buckets ?? []) {
        const tenant = text(t.key).trim();
        if (!tenantValido(tenant)) continue;
        vistos.tenant = true;
        const nome = parseClientName(text(t.c?.buckets?.[0]?.key ?? ''));
        cliente(ambiente, /^\d+$/.test(tenant) ? String(Number(tenant)) : tenant, nome?.nome, inicio(t), quando(t));
      }
      for (const x of amb.cl?.buckets ?? []) {
        const p = parseClientName(text(x.key));
        if (!p) continue;
        vistos.cliente = true;
        cliente(ambiente, p.tenant, p.nome, inicio(x), quando(x));
      }
    }
  }
  const limiteAntes = de.getTime() + H;
  const hostsOut = [...linhas.values()].map(({ versaoEm: _, inicios, ...x }) => {
    const desde = x.versao ? inicios.get(x.versao) : undefined;
    return { ...x, ...(desde ? { desde, ...(Date.parse(desde) < limiteAntes ? { desdeAntes: true } : {}) } : {}) };
  });
  const vazios = algum ? (['host', 'versao', 'tenant', 'cliente'] as const).filter((k) => c[k] && !vistos[k]).map((k) => c[k]) : [];
  return { hosts: hostsOut, clientes: [...clientes.values()], vazios };
}

// ---------- descobrir campos ----------

export interface FieldSample {
  caminho: string;
  exemplo: string;
}

/** Achata um documento em caminhos com pontos e um valor de exemplo (curto). */
export function flatten(obj: unknown, prefixo = '', out: FieldSample[] = []): FieldSample[] {
  if (obj == null || typeof obj !== 'object' || Array.isArray(obj)) {
    if (prefixo) out.push({ caminho: prefixo, exemplo: text(obj).replace(/\s+/g, ' ').slice(0, 80) });
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) flatten(v, prefixo ? `${prefixo}.${k}` : k, out);
  return out;
}

const CANDIDATOS: Record<keyof FieldMap, RegExp[]> = {
  timestamp: [/^@timestamp$/, /timestamp$/i, /^time$/i, /date/i],
  mensagem: [/^message$/i, /^mensagem$/i, /(^|\.)message$/i, /(^|\.)mensagem$/i, /^msg$/i, /^log$/i],
  stack: [/stack_?trace$/i, /(^|\.)stack$/i, /exception$/i],
  nivel: [/^log\.level$/i, /(^|\.)level$/i, /(^|\.)nivel$/i, /severity/i],
  ambiente: [/environment$/i, /(^|\.)ambiente$/i, /(^|\.)env$/i, /cliente$/i, /customer/i, /tenant\.name/i],
  host: [/^host\.name$/i, /(^|\.)hostname$/i, /(^|\.)host$/i, /servidor$/i, /machine/i, /pod/i],
  versao: [/service\.version$/i, /(^|\.)version$/i, /(^|\.)versao$/i, /release/i, /build/i],
  tenant: [/(^|\.)tenant(_?id)?$/i, /(^|\.)empresa$/i, /(^|\.)org(anization)?(_?id)?$/i],
  processo: [/service\.name$/i, /(^|\.)processo$/i, /(^|\.)process(\.name)?$/i, /(^|\.)app(_?name)?$/i, /(^|\.)source$/i, /logger/i],
  cliente: [/(^|\.)cliente(_?nome)?$/i, /(^|\.)customer(\.name)?$/i, /(^|\.)client(_?name)?$/i, /organization\.name$/i],
};

/** Sugere o mapeamento a partir dos campos de um documento real. Campo sem candidato fica vazio. */
export function suggestFields(campos: FieldSample[]): FieldMap {
  const usados = new Set<string>();
  const out = {} as FieldMap;
  for (const chave of Object.keys(CANDIDATOS) as (keyof FieldMap)[]) {
    let achado = '';
    for (const re of CANDIDATOS[chave]) {
      const c = campos.find((f) => re.test(f.caminho) && !usados.has(f.caminho));
      if (c) { achado = c.caminho; break; }
    }
    if (achado) usados.add(achado);
    out[chave] = achado;
  }
  return out;
}

/** O documento mais recente da fonte, achatado: base da tela "Descobrir campos". */
export async function sampleDocument(con: Connection, fonte: LogSource, timestamp: string): Promise<FieldSample[]> {
  const agora = new Date();
  const de = new Date(agora.getTime() - 31 * 24 * H);
  const raw = await search(con, indicesFor(fonte.indice, de, agora), {
    size: 1,
    sort: [{ [timestamp || '@timestamp']: { order: 'desc', unmapped_type: 'date' } }],
    query: { match_all: {} },
  }, 60);
  const hit = raw?.hits?.hits?.[0];
  if (!hit) throw new Error(`Nenhum documento em ${fonte.indice} no último mês.`);
  return flatten(hit._source ?? {});
}
