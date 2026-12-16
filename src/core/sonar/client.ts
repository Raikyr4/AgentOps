// Cliente só de leitura da Web API do SonarQube (e do SonarCloud).
// Token de usuário em Basic (token como usuário, senha vazia), aceito em todas as versões.
// Nada aqui escreve no Sonar: só GET.

import { networkError, TRANSITORIO, type Fetch } from '../logs/kibana.ts';
import type {
  HotspotProbability, QualityGate, SonarCondition, SonarConfig, SonarFile, SonarHotspot, SonarIssue, SonarMeasures, SonarSeverity, SonarType,
} from '../../shared/sonar.ts';
import { SONAR_SEVERITIES, SONAR_TYPES } from '../../shared/sonar.ts';

export interface SonarConnection {
  url: string;
  organizacao?: string;
  auth?: string;
  fetch: Fetch;
}

export function sonarConnection(cfg: Pick<SonarConfig, 'url' | 'organizacao'>, token: string | undefined, fetchImpl: Fetch = fetch): SonarConnection {
  const url = cfg.url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) throw new Error('Informe o endereço completo do SonarQube, com http:// ou https://.');
  return {
    url,
    ...(cfg.organizacao?.trim() ? { organizacao: cfg.organizacao.trim() } : {}),
    ...(token ? { auth: `Basic ${Buffer.from(`${token}:`, 'utf8').toString('base64')}` } : {}),
    fetch: fetchImpl,
  };
}

/** Pedidos ao mesmo tempo numa conexão: o Sonar da empresa é de todos. */
const MAX_PEDIDOS = 3;
const fila = new WeakMap<SonarConnection, { ativas: number; esperando: (() => void)[] }>();

async function vez<T>(con: SonarConnection, f: () => Promise<T>): Promise<T> {
  const q = fila.get(con) ?? { ativas: 0, esperando: [] };
  fila.set(con, q);
  if (q.ativas >= MAX_PEDIDOS) await new Promise<void>((ok) => q.esperando.push(ok));
  else q.ativas++;
  try {
    return await f();
  } finally {
    const proximo = q.esperando.shift();
    if (proximo) proximo(); else q.ativas--;
  }
}

async function getNow(con: SonarConnection, caminho: string, params: Record<string, string | number | undefined>, texto = false, timeoutS = 60): Promise<any> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
  let r: Response;
  try {
    r = await con.fetch(`${con.url}${caminho}${qs.size ? `?${qs}` : ''}`, {
      headers: { Accept: texto ? 'text/plain' : 'application/json', ...(con.auth ? { Authorization: con.auth } : {}) },
      signal: AbortSignal.timeout(timeoutS * 1000),
    });
  } catch (e) {
    throw new Error(networkError(e, con.url));
  }
  if (r.status === 401) throw new Error('O SonarQube recusou o token (401). Gere um token de usuário em Minha conta > Segurança.');
  if (r.status === 403) throw new Error(`Sem permissão para ler isso no SonarQube (403): ${caminho}. O usuário do token precisa de "Navegar" no projeto.`);
  if (r.status === 404) throw new Error(`Não encontrado no SonarQube (404): ${caminho}.`);
  if (!r.ok) {
    const corpo = await r.text().catch(() => '');
    let msg = corpo.slice(0, 200);
    try { msg = (JSON.parse(corpo)?.errors ?? []).map((e: { msg?: string }) => e.msg).filter(Boolean).join(' ') || msg; } catch { /* texto */ }
    throw new Error(`O SonarQube devolveu HTTP ${r.status}${msg ? `: ${msg}` : ''}`);
  }
  return texto ? r.text() : r.json();
}

function get(con: SonarConnection, caminho: string, params: Record<string, string | number | undefined> = {}, texto = false): Promise<any> {
  return vez(con, () => tentar(() => getNow(con, caminho, params, texto)));
}

/** Tenta de novo só o que é passageiro (conexão que caiu, servidor 5xx); erro de token, permissão ou 404 volta na hora. */
export async function tentar<T>(fn: () => Promise<T>, tentativas = 3, esperaMs = 1500): Promise<T> {
  for (let t = 1; ; t++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error).message);
      if (t >= tentativas || !(TRANSITORIO.test(msg) || /HTTP 5\d\d/.test(msg))) throw e;
      await new Promise((r) => setTimeout(r, esperaMs * t));
    }
  }
}

/** Versão do servidor, login do token e quantos projetos ele enxerga. */
export async function testSonar(con: SonarConnection): Promise<{ versao: string; usuario: string; projetos: number }> {
  const status = await get(con, '/api/system/status');
  if (status?.status && status.status !== 'UP') throw new Error(`O SonarQube não está pronto (${status.status}).`);
  // authentication/validate diz "válido" até para anônimo: users/current diz quem é.
  const eu = await get(con, '/api/users/current');
  if (!eu?.isLoggedIn) throw new Error(con.auth ? 'O token não foi aceito pelo SonarQube.' : 'Informe um token de usuário do SonarQube.');
  const lista = await get(con, '/api/components/search', { qualifiers: 'TRK', ps: 1, organization: con.organizacao });
  return { versao: String(status?.version ?? ''), usuario: String(eu.name || eu.login || 'conectado'), projetos: Number(lista?.paging?.total ?? 0) };
}

/** Projetos que o token enxerga (até 2.000). */
export async function listProjects(con: SonarConnection, limite = 2000): Promise<{ chave: string; nome: string }[]> {
  const out: { chave: string; nome: string }[] = [];
  for (let p = 1; out.length < limite; p++) {
    const r = await get(con, '/api/components/search', { qualifiers: 'TRK', ps: 500, p, organization: con.organizacao });
    const comps = (r?.components ?? []) as { key: string; name?: string }[];
    out.push(...comps.map((c) => ({ chave: String(c.key), nome: String(c.name ?? c.key) })));
    if (comps.length < 500 || out.length >= Number(r?.paging?.total ?? 0)) break;
  }
  return out.slice(0, limite).sort((a, b) => a.nome.localeCompare(b.nome));
}

/** Data e versão da última análise. */
export async function projectInfo(con: SonarConnection, chave: string): Promise<{ nome: string; analise?: string; versao?: string }> {
  const r = await get(con, '/api/components/show', { component: chave });
  const c = r?.component ?? {};
  return { nome: String(c.name ?? chave), ...(c.analysisDate ? { analise: String(c.analysisDate) } : {}), ...(c.version ? { versao: String(c.version) } : {}) };
}

const GATES = new Set(['OK', 'WARN', 'ERROR', 'NONE']);
const gate = (s: unknown): QualityGate => (GATES.has(String(s)) ? (String(s) as QualityGate) : 'NONE');

export async function qualityGate(con: SonarConnection, chave: string): Promise<{ gate: QualityGate; condicoes: SonarCondition[] }> {
  const r = await get(con, '/api/qualitygates/project_status', { projectKey: chave });
  const ps = r?.projectStatus ?? {};
  return {
    gate: gate(ps.status),
    condicoes: ((ps.conditions ?? []) as Record<string, unknown>[]).map((c) => ({
      metrica: String(c.metricKey ?? ''),
      status: gate(c.status),
      ...(c.comparator ? { operador: String(c.comparator) } : {}),
      ...(c.errorThreshold != null ? { limite: String(c.errorThreshold) } : {}),
      ...(c.actualValue != null ? { valor: String(c.actualValue) } : {}),
    })),
  };
}

export const METRICAS = ['bugs', 'vulnerabilities', 'code_smells', 'coverage', 'duplicated_lines_density', 'security_hotspots',
  'reliability_rating', 'security_rating', 'sqale_rating', 'ncloc', 'sqale_index'] as const;

export async function measures(con: SonarConnection, chave: string): Promise<SonarMeasures> {
  const r = await get(con, '/api/measures/component', { component: chave, metricKeys: METRICAS.join(',') });
  const out: SonarMeasures = {};
  for (const m of (r?.component?.measures ?? []) as { metric: string; value?: string }[]) {
    const n = Number(m.value);
    if ((METRICAS as readonly string[]).includes(m.metric) && m.value != null && Number.isFinite(n)) (out as Record<string, number>)[m.metric] = n;
  }
  return out;
}

/** Caminho do arquivo dentro do projeto: a chave do componente é "projeto:caminho". */
function pathOf(componente: string | undefined, caminhos: Map<string, string>): string | undefined {
  if (!componente) return undefined;
  return caminhos.get(componente) ?? (componente.includes(':') ? componente.slice(componente.indexOf(':') + 1) : undefined);
}

// Servidores 10.2+ trocaram tipo e gravidade por "impactos"; os campos antigos ainda vêm, mas podem faltar.
const TIPO_IMPACTO: Record<string, SonarType> = { RELIABILITY: 'BUG', SECURITY: 'VULNERABILITY', MAINTAINABILITY: 'CODE_SMELL' };
const SEV_IMPACTO: Record<string, SonarSeverity> = { BLOCKER: 'BLOCKER', HIGH: 'CRITICAL', MEDIUM: 'MAJOR', LOW: 'MINOR', INFO: 'INFO' };

export function toIssue(i: Record<string, any>, caminhos: Map<string, string>): SonarIssue | null {
  const impacto = Array.isArray(i.impacts) ? i.impacts[0] : undefined;
  const tipo = (SONAR_TYPES as string[]).includes(i.type) ? (i.type as SonarType) : TIPO_IMPACTO[impacto?.softwareQuality];
  const severidade = (SONAR_SEVERITIES as string[]).includes(i.severity) ? (i.severity as SonarSeverity) : SEV_IMPACTO[impacto?.severity];
  if (!i.key || !tipo || !severidade) return null;
  const arquivo = pathOf(i.component, caminhos);
  const linha = Number(i.line ?? i.textRange?.startLine);
  return {
    chave: String(i.key),
    tipo,
    severidade,
    regra: String(i.rule ?? ''),
    mensagem: String(i.message ?? '').slice(0, 500),
    ...(arquivo ? { arquivo } : {}),
    ...(Number.isFinite(linha) && linha > 0 ? { linha } : {}),
    ...(i.effort ? { esforco: String(i.effort) } : {}),
    ...(i.creationDate ? { criado: String(i.creationDate) } : {}),
    tags: Array.isArray(i.tags) ? i.tags.map(String).slice(0, 8) : [],
  };
}

const caminhosDe = (r: any) => new Map<string, string>(((r?.components ?? []) as { key: string; path?: string }[])
  .filter((c) => c.path).map((c) => [String(c.key), String(c.path)]));

/**
 * Apontamentos abertos, os mais graves primeiro: bugs e vulnerabilidades de qualquer gravidade
 * e code smells a partir de "alto". A API para em 10 mil por busca; o limite fica bem abaixo.
 */
export async function openIssues(con: SonarConnection, chave: string, limite = 1500): Promise<SonarIssue[]> {
  const buscas = [
    { types: 'BUG,VULNERABILITY', limite: Math.ceil(limite * 0.6) },
    { types: 'CODE_SMELL', severities: 'BLOCKER,CRITICAL,MAJOR', limite: Math.floor(limite * 0.4) },
  ];
  const out: SonarIssue[] = [];
  const vistos = new Set<string>();
  for (const b of buscas) {
    let lidos = 0;
    for (let p = 1; lidos < b.limite; p++) {
      const ps = Math.min(500, b.limite - lidos);
      const r = await get(con, '/api/issues/search', {
        componentKeys: chave, resolved: 'false', types: b.types, severities: b.severities, s: 'SEVERITY', asc: 'false', ps, p,
        organization: con.organizacao,
      });
      const caminhos = caminhosDe(r);
      const lista = (r?.issues ?? []) as Record<string, any>[];
      for (const i of lista) {
        const x = toIssue(i, caminhos);
        if (x && !vistos.has(x.chave)) { vistos.add(x.chave); out.push(x); }
      }
      lidos += lista.length;
      if (lista.length < ps || p * ps >= Math.min(Number(r?.paging?.total ?? r?.total ?? 0), 10_000)) break;
    }
  }
  return out;
}

const PROB = new Set(['HIGH', 'MEDIUM', 'LOW']);

/** Hotspots de segurança ainda por revisar. Servidor sem a API (muito antigo): lista vazia. */
export async function hotspots(con: SonarConnection, chave: string, limite = 500): Promise<SonarHotspot[]> {
  let r: any;
  try {
    r = await get(con, '/api/hotspots/search', { projectKey: chave, status: 'TO_REVIEW', ps: Math.min(500, limite), p: 1 });
  } catch (e) {
    if (/404/.test((e as Error).message)) return [];
    throw e;
  }
  const caminhos = caminhosDe(r);
  return ((r?.hotspots ?? []) as Record<string, any>[]).filter((h) => h.key).map((h) => {
    const arquivo = pathOf(h.component, caminhos);
    const linha = Number(h.line ?? h.textRange?.startLine);
    return {
      chave: String(h.key),
      categoria: String(h.securityCategory ?? ''),
      probabilidade: (PROB.has(h.vulnerabilityProbability) ? h.vulnerabilityProbability : 'LOW') as HotspotProbability,
      mensagem: String(h.message ?? '').slice(0, 400),
      ...(arquivo ? { arquivo } : {}),
      ...(Number.isFinite(linha) && linha > 0 ? { linha } : {}),
      ...(h.ruleKey ? { regra: String(h.ruleKey) } : {}),
    };
  });
}

/** Arquivos com mais linhas sem teste (cobertura e apontamentos de cada um). */
export async function worstFiles(con: SonarConnection, chave: string, limite = 300): Promise<SonarFile[]> {
  const r = await get(con, '/api/measures/component_tree', {
    component: chave, qualifiers: 'FIL', metricKeys: 'coverage,uncovered_lines,ncloc,bugs,vulnerabilities,code_smells',
    s: 'metric', metricSort: 'uncovered_lines', metricSortFilter: 'withMeasuresOnly', asc: 'false', ps: Math.min(500, limite), p: 1,
  });
  return ((r?.components ?? []) as { path?: string; measures?: { metric: string; value?: string }[] }[]).filter((c) => c.path).map((c) => {
    const m = new Map((c.measures ?? []).map((x) => [x.metric, Number(x.value)]));
    const num = (k: string) => (m.has(k) && Number.isFinite(m.get(k)) ? m.get(k) : undefined);
    const f: SonarFile = { arquivo: String(c.path) };
    const set = (campo: keyof SonarFile, k: string) => { const v = num(k); if (v !== undefined) (f as unknown as Record<string, number>)[campo] = v; };
    set('cobertura', 'coverage'); set('linhasDescobertas', 'uncovered_lines'); set('ncloc', 'ncloc');
    set('bugs', 'bugs'); set('vulnerabilidades', 'vulnerabilities'); set('smells', 'code_smells');
    return f;
  });
}

/** Link do projeto (ou de um apontamento) na interface do Sonar. */
export function projectUrl(cfg: Pick<SonarConfig, 'url'>, chave: string, issue?: string): string {
  const base = cfg.url.trim().replace(/\/+$/, '');
  return issue ? `${base}/project/issues?id=${encodeURIComponent(chave)}&open=${encodeURIComponent(issue)}` : `${base}/dashboard?id=${encodeURIComponent(chave)}`;
}
