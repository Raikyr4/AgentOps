// Navegador embutido: tipos compartilhados com a interface e regras puras (sites liberados, barra de endereço).
// O navegador mora no processo principal (src/main/browser.ts); os agentes o usam por um servidor MCP local.

/** `navegador:` no frontmatter do agente. Sem `sites`, qualquer endereço http(s). */
export interface AgentBrowser {
  /** Sites que o agente pode abrir (o domínio vale também para os subdomínios). */
  sites?: string[];
  /** leitura: o agente só abre, lê e consulta (sem clicar, digitar, escolher nem teclas), qualquer que seja o nível da máquina. */
  modo?: 'leitura';
}

/**
 * Consulta POST liberada nesta máquina (ajuste local do Navegador, nunca no frontmatter): busca do Kibana,
 * `_msearch` do Grafana, WIQL do Azure DevOps... Endereço sem query string na regra (na consulta, só os
 * parâmetros de `QUERY_SAFE_PARAMS`); `*` vale um trecho do caminho.
 */
export interface BrowserQueryRule {
  /** https://kibana.empresa.com/internal/search/es */
  url: string;
  nome?: string;
}

/** Regras do navegador para os agentes, nos ajustes desta máquina. */
export interface BrowserAgentRules {
  /** Consultas POST (só leitura) que os agentes podem fazer com a sessão do usuário. */
  consultas: BrowserQueryRule[];
  /** Agentes podem baixar arquivos (com aprovação na conversa). */
  baixar: boolean;
  /** Mascara CPF, CNPJ, PIS, e-mails e tokens no texto que o navegador devolve aos agentes. */
  mascarar: boolean;
}

export const DEFAULT_BROWSER_RULES: BrowserAgentRules = { consultas: [], baixar: true, mascarar: false };

/** Caminhos comuns de consulta só leitura, para a tela de ajustes oferecer (o endereço do servidor é de quem usa). */
export const QUERY_PRESETS: { nome: string; caminho: string; dica: string }[] = [
  { nome: 'Kibana: busca', caminho: '/internal/search/es', dica: 'Busca nos índices pelo Kibana (Discover).' },
  { nome: 'Elasticsearch: busca', caminho: '/*/_search', dica: 'Busca direta num índice do cluster.' },
  { nome: 'Grafana: consulta', caminho: '/api/ds/query', dica: 'Consulta de painéis do Grafana 8 em diante.' },
  { nome: 'Grafana: _msearch', caminho: '/api/datasources/proxy/*/_msearch', dica: 'Proxy de fonte Elasticsearch do Grafana 7.' },
  { nome: 'Azure DevOps: WIQL', caminho: '/*/*/_apis/wit/wiql', dica: 'Consulta de itens de trabalho (organização/projeto).' },
];

const CURINGA = '__curinga__';

/** Normaliza uma regra digitada; undefined se não for um endereço http(s) sem query string. */
export function normalizeQueryRule(r: { url?: unknown; nome?: unknown }): BrowserQueryRule | undefined {
  const bruto = typeof r.url === 'string' ? r.url.trim() : '';
  if (!/^https?:\/\//i.test(bruto)) return undefined;
  let u: URL;
  try {
    u = new URL(bruto.replace(/\*/g, CURINGA));
  } catch {
    return undefined;
  }
  if (u.search || u.hash || u.username || u.password) return undefined;
  const caminho = u.pathname.split(CURINGA).join('*').replace(/\/+$/, '');
  if (!caminho || caminho.split('/').some((p) => p.includes('*') && p !== '*')) return undefined;
  const nome = typeof r.nome === 'string' && r.nome.trim() ? r.nome.trim().slice(0, 60) : undefined;
  return { url: `${u.origin}${caminho}`, ...(nome ? { nome } : {}) };
}

/**
 * Parâmetros de query string que só ajustam a leitura (versão da API, índices ausentes, contagem total) e podem
 * acompanhar uma consulta liberada. Qualquer outro parâmetro faz a consulta ser recusada.
 */
export const QUERY_SAFE_PARAMS = new Set([
  'api-version', 'ignore_unavailable', 'allow_no_indices', 'expand_wildcards', 'track_total_hits', 'typed_keys',
  'rest_total_hits_as_int', 'max_concurrent_shard_requests', 'ds_type', 'compress', 'timeout',
]);

/** A URL é uma das consultas liberadas? Mesma origem, mesmo caminho (com `*` valendo um trecho), só parâmetros de leitura. */
export function queryAllowed(url: string, regras: BrowserQueryRule[]): BrowserQueryRule | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return undefined;
  if ([...u.searchParams.keys()].some((k) => !QUERY_SAFE_PARAMS.has(k.toLowerCase()))) return undefined;
  const dec = (p: string) => { try { return decodeURIComponent(p); } catch { return p; } };
  const partes = u.pathname.replace(/\/+$/, '').split('/').map(dec);
  return regras.find((r) => {
    const n = normalizeQueryRule(r);
    if (!n) return false;
    const alvo = new URL(n.url.replace(/\*/g, CURINGA));
    if (alvo.origin !== u.origin) return false;
    const esperado = alvo.pathname.split('/').map((p) => (p === CURINGA ? '*' : dec(p)));
    return esperado.length === partes.length && esperado.every((p, i) => (p === '*' ? !!partes[i] && partes[i] !== '..' && partes[i] !== '.' : partes[i] === p));
  });
}

export function cleanBrowserRules(v: unknown): BrowserAgentRules {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const lista = Array.isArray(o.consultas) ? o.consultas : [];
  const consultas: BrowserQueryRule[] = [];
  for (const r of lista) {
    const n = r && typeof r === 'object' ? normalizeQueryRule(r as Record<string, unknown>) : undefined;
    if (n && !consultas.some((c) => c.url === n.url)) consultas.push(n);
  }
  return {
    consultas: consultas.slice(0, 40),
    baixar: typeof o.baixar === 'boolean' ? o.baixar : DEFAULT_BROWSER_RULES.baixar,
    mascarar: typeof o.mascarar === 'boolean' ? o.mascarar : DEFAULT_BROWSER_RULES.mascarar,
  };
}

export interface BrowserTab {
  id: number;
  url: string;
  titulo: string;
  favicon?: string;
  carregando: boolean;
  podeVoltar: boolean;
  podeAvancar: boolean;
  /** Erro da última navegação (sem conexão, endereço inválido...) e o endereço que falhou. */
  erro?: string;
  falhou?: string;
  /** Conversa cujo agente abriu ou usou a aba por último. */
  chatId?: string;
  agente?: string;
}

/** Um agente com acesso ao navegador agora (enquanto o turno roda). */
export interface BrowserAgentUse {
  /** Identificador do acesso (não é o token). */
  id: string;
  chatId: string;
  agente: string;
  abaId?: number;
  /** Última ação, para a interface ("Lendo a página"). */
  acao?: string;
  detalhe?: string;
  em: number;
  /** Só leitura: sem clicar, digitar nem teclas. */
  leitura: boolean;
  sites?: string[];
}

export interface BrowserFavorite {
  url: string;
  titulo: string;
}

export interface BrowserState {
  abas: BrowserTab[];
  ativa?: number;
  agentes: BrowserAgentUse[];
  favoritos: BrowserFavorite[];
  /** A aba visível acompanha a aba onde o agente está mexendo. */
  seguir: boolean;
  /** Regras para os agentes nesta máquina (consultas POST, downloads, máscara). */
  regras?: BrowserAgentRules;
}

/** Atividade de um agente, para a interface abrir o painel na conversa certa. */
export interface BrowserActivity {
  chatId: string;
  agente: string;
  abaId?: number;
  acao: string;
  detalhe?: string;
}

/** Área da tela onde a página aparece (px do conteúdo da janela). */
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** `empresa.zendesk.com`, `https://empresa.zendesk.com/agent`, `*.zendesk.com` viram o domínio, em minúsculas. */
export function normalizeSite(v: string): string | undefined {
  let s = v.trim().toLowerCase();
  if (!s) return undefined;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\*\./, '').replace(/^\.+/, '');
  s = s.split(/[/?#]/)[0]!.replace(/:\d+$/, '').replace(/\.+$/, '');
  return HOST_RE.test(s) ? s : undefined;
}

/**
 * `navegador: sim` (qualquer site) ou `navegador: { sites: [empresa.zendesk.com] }`.
 * `navegador: nao` (ou valor desconhecido) desliga.
 */
export function parseAgentBrowser(v: unknown): AgentBrowser | undefined {
  if (v === true || (typeof v === 'string' && /^(sim|true|yes|on)$/i.test(v.trim()))) return {};
  if (typeof v === 'string' && /^leitura$/i.test(v.trim())) return { modo: 'leitura' };
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const lista = Array.isArray(o.sites) ? o.sites : o.sites != null ? String(o.sites).split(',') : [];
  const sites = [...new Set(lista.map((x) => (typeof x === 'string' ? normalizeSite(x) : undefined)).filter((x): x is string => !!x))].slice(0, 30);
  const leitura = typeof o.modo === 'string' && /^leitura$/i.test(o.modo.trim());
  return { ...(sites.length ? { sites } : {}), ...(leitura ? { modo: 'leitura' as const } : {}) };
}

/** Linha do frontmatter (`navegador: sim`, `navegador: leitura` ou com a lista de sites). */
export function agentBrowserYaml(b: AgentBrowser): string {
  const sites = b.sites?.map(normalizeSite).filter((x): x is string => !!x) ?? [];
  if (!sites.length) return b.modo === 'leitura' ? 'navegador: leitura' : 'navegador: sim';
  return `navegador: { ${b.modo === 'leitura' ? 'modo: leitura, ' : ''}sites: [${sites.join(', ')}] }`;
}

/** Endereço http(s) e, com lista, de um dos sites (ou subdomínio deles). */
export function siteAllowed(url: string, sites?: string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (!sites?.length) return true;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  return sites.some((s) => host === s || host.endsWith(`.${s}`));
}

/** Página em branco de uma aba nova (a interface mostra os favoritos no lugar). */
export const isBlank = (url: string) => !url || url === 'about:blank';

/**
 * O que foi digitado na barra de endereço: endereço completo, domínio (vira https) ou busca.
 * Só http e https: `javascript:`, `file:` e afins viram busca.
 */
export function addressToUrl(texto: string): string | undefined {
  const t = texto.trim();
  if (!t) return undefined;
  if (/^https?:\/\//i.test(t)) {
    try {
      return new URL(t).toString();
    } catch {
      return undefined;
    }
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(t);
  const dominio = !/\s/.test(t) && /^[^/?#]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(t) && !/^[a-z][a-z0-9+.-]*:/i.test(t.replace(/:\d+.*$/, ''));
  const ip = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#].*)?$/.test(t);
  if (local || ip) return `http://${t}`;
  if (dominio) {
    try {
      return new URL(`https://${t}`).toString();
    } catch {
      return undefined;
    }
  }
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`;
}

/** Domínio para mostrar (sem www.). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
