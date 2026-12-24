// Ferramentas de logs que os agentes com `logs:` recebem pelo servidor MCP local do AgentOps.
// Usam a conexão do Kibana já cadastrada na máquina (a senha fica no cofre e nunca chega ao agente)
// e o logs.db da coleta. Tudo só leitura; amostras e mensagens saem mascaradas.

import type { McpCallResult, McpTool } from '../browser/mcp.ts';
import { filterClauses, getPath, indicesFor, checkQuery, search, validVersion, versionFromMessage, type Connection } from './kibana.ts';
import { signatureBrief } from './report.ts';
import { sanitize } from './signature.ts';
import type { LogStore } from './store.ts';
import type { AgentLogs, ClientsView, CollectFilter, FieldMap, LogsConfig } from '../../shared/logs.ts';

const H = 3600e3;
const BUSCA_PADRAO = 20;
const BUSCA_MAX = 50;
const MENSAGEM_MAX = 1_500;
const SAIDA_MAX = 40_000;
const HORAS_MAX = 24 * 30;

/** O que o processo principal entrega às ferramentas. */
export interface LogsToolDeps {
  store: LogStore;
  /** Configuração do Kibana; undefined = ainda não cadastrado nesta máquina. */
  config(): LogsConfig | undefined;
  /** Conexão com a senha do cofre (lança erro se faltar algo). */
  connection(cfg: LogsConfig): Connection;
  /** Clientes, ambientes e versões vistos nos logs (aba Ambientes). */
  clients(horas: number): ClientsView;
  agora?(): Date;
}

/** Escopo do agente: os ambientes do frontmatter (`logs: { ambientes: [...] }`). */
export type LogsScope = Pick<AgentLogs, 'ambientes'>;

const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const horasProp = (padrao: number) => ({ type: 'integer', description: `Janela em horas (padrão ${padrao}, até ${HORAS_MAX}).` });

const TOOLS: McpTool[] = [
  {
    name: 'logs_erros',
    description: 'Erros já coletados pelo AgentOps (agrupados por assinatura), filtrados por texto, ambiente, versão ou cliente (tenant). Bom para achar erros parecidos com um relato.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Palavras que precisam aparecer no tipo da exceção, na mensagem ou no stack.' },
        ambiente: { type: 'string' },
        versao: { type: 'string' },
        tenant: { type: 'string', description: 'Tenant (número do cliente) como aparece nos logs.' },
        horas: horasProp(24 * 7),
        max: { type: 'integer', description: 'Quantos erros (padrão 15, até 40).' },
      },
    },
    annotations: { title: 'Erros coletados', ...ro },
  },
  {
    name: 'logs_erro',
    description: 'Um erro completo pela assinatura (id de logs_erros): ambientes, versões, clientes afetados, código próprio no stack e amostras mascaradas.',
    inputSchema: {
      type: 'object',
      properties: { assinatura: { type: 'string' }, horas: horasProp(24 * 7), amostras: { type: 'integer', description: 'Amostras (padrão 3, até 6).' } },
      required: ['assinatura'],
    },
    annotations: { title: 'Detalhe do erro', ...ro },
  },
  {
    name: 'logs_abrangencia',
    description: 'Em quais ambientes, versões, clientes (tenants) e servidores um erro aparece, com contagem e primeira e última vez.',
    inputSchema: {
      type: 'object',
      properties: { assinatura: { type: 'string' }, horas: horasProp(24 * 7) },
      required: ['assinatura'],
    },
    annotations: { title: 'Abrangência do erro', ...ro },
  },
  {
    name: 'logs_buscar',
    description: 'Busca ao vivo no Kibana cadastrado (só leitura), com a sintaxe da barra do Kibana (KQL simples ou Lucene). Termo sem campo procura na mensagem. Por padrão só erros; todos_niveis traz também avisos e informações.',
    inputSchema: {
      type: 'object',
      properties: {
        consulta: { type: 'string', description: 'Ex.: NullReferenceException and Fechamento, ou "Tenant: 123".' },
        ambiente: { type: 'string' },
        horas: horasProp(24),
        max: { type: 'integer', description: `Quantos registros (padrão ${BUSCA_PADRAO}, até ${BUSCA_MAX}).` },
        todos_niveis: { type: 'boolean' },
      },
    },
    annotations: { title: 'Buscar nos logs', ...ro, openWorldHint: true },
  },
  {
    name: 'versao_cliente',
    description: 'Versão em uso por ambiente de um cliente (nome, sigla do ambiente ou tenant), pelo inventário dos logs. Confira com a fonte oficial de versões quando houver: quem não registra log não aparece.',
    inputSchema: { type: 'object', properties: { cliente: { type: 'string' } }, required: ['cliente'] },
    annotations: { title: 'Versão do cliente', ...ro },
  },
];

export const LOGS_TOOL_NAMES = TOOLS.map((t) => t.name);

export function logsTools(): McpTool[] {
  return TOOLS;
}

export function logsInstructions(scope: LogsScope): string {
  return [
    'Logs de produção do AgentOps: logs_erros e logs_erro leem o que a coleta já agrupou; logs_buscar consulta o Kibana ao vivo; versao_cliente lê o inventário de versões.',
    'Dados pessoais já vêm mascarados. Não tente desmascarar nem peça a senha do Kibana.',
    scope.ambientes?.length ? `Este agente só vê os ambientes: ${scope.ambientes.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}

export class LogsToolError extends Error {}

const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined);
const clamp = (n: number | undefined, min: number, max: number, padrao: number) => Math.max(min, Math.min(n ?? padrao, max));
const ok = (t: string): McpCallResult => ({ content: [{ type: 'text', text: t.length > SAIDA_MAX ? `${t.slice(0, SAIDA_MAX)}\n[resposta cortada em ${SAIDA_MAX} caracteres]` : t }] });
const fmt = (iso: string) => iso.slice(0, 16).replace('T', ' ');
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Ambientes que a consulta pode ver: o pedido (se estiver no escopo) ou o escopo inteiro. */
function scopedEnvironments(scope: LogsScope, pedido: string | undefined): string[] | undefined {
  const lista = scope.ambientes?.length ? scope.ambientes : undefined;
  if (!pedido) return lista;
  if (lista && !lista.some((a) => norm(a) === norm(pedido))) {
    throw new LogsToolError(`O ambiente ${pedido} está fora dos ambientes deste agente (${lista.join(', ')}).`);
  }
  return [lista?.find((a) => norm(a) === norm(pedido)) ?? pedido];
}

const asText = (v: unknown): string => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join(', ');
  if (typeof v === 'object') return asText((v as Record<string, unknown>).name ?? (v as Record<string, unknown>).value ?? '');
  return String(v);
};

/** Um registro do Elasticsearch em poucas linhas, com a mensagem mascarada e cortada. */
export function hitLines(hit: any, c: FieldMap, fonte: string): { ts: string; texto: string } {
  const s = hit?._source ?? {};
  const ts = asText(getPath(s, c.timestamp));
  let mensagem = asText(getPath(s, c.mensagem));
  const stack = c.stack ? asText(getPath(s, c.stack)) : '';
  if (stack && !mensagem.includes(stack.slice(0, 80))) mensagem = mensagem ? `${mensagem}\n${stack}` : stack;
  const campo = (nome: string, valor: string) => (valor && valor !== 'N/A' ? `${nome} ${valor}` : '');
  const versao = validVersion(asText(getPath(s, c.versao))) || validVersion(versionFromMessage(mensagem));
  const cab = [
    ts ? fmt(new Date(ts).toISOString()) + ' UTC' : '(sem data)',
    asText(getPath(s, c.nivel)).toUpperCase(),
    campo('ambiente', asText(getPath(s, c.ambiente))),
    campo('servidor', asText(getPath(s, c.host))),
    campo('versão', versao),
    campo('tenant', asText(getPath(s, c.tenant))),
    campo('fonte', fonte),
  ].filter(Boolean).join(' · ');
  const corpo = sanitize(mensagem);
  return { ts, texto: `${cab}\n${corpo.length > MENSAGEM_MAX ? `${corpo.slice(0, MENSAGEM_MAX)}...` : corpo}` };
}

const variants = (niveis: string[]) => [...new Set(niveis.flatMap((n) => [n.toUpperCase(), n.toLowerCase(), n[0]!.toUpperCase() + n.slice(1).toLowerCase()]))];

/** Corpo da busca ao vivo: janela, filtro (consulta e ambientes) e, sem todos_niveis, só os níveis de erro. */
export function liveQuery(cfg: Pick<LogsConfig, 'campos' | 'niveis'>, de: Date, ate: Date, opts: { consulta?: string; ambientes?: string[]; max: number; todosNiveis: boolean }) {
  const c = cfg.campos;
  const filtro: CollectFilter = { modoAmbientes: 'somente', ambientes: opts.ambientes ?? [], consulta: opts.consulta ?? '' };
  const extra = filterClauses(c, filtro);
  const range = { range: { [c.timestamp]: { gte: de.toISOString(), lt: ate.toISOString(), format: 'strict_date_optional_time' } } };
  const bool: Record<string, unknown> = { filter: [range, ...extra.filter] };
  if (!opts.todosNiveis && c.nivel && cfg.niveis.length) {
    const semNivel = { query_string: { query: 'ERROR OR FATAL OR CRITICAL OR Exception OR Traceback', default_field: c.mensagem } };
    bool.should = [
      { terms: { [c.nivel]: variants(cfg.niveis) } },
      { terms: { [`${c.nivel}.keyword`]: variants(cfg.niveis) } },
      { bool: { must_not: { exists: { field: c.nivel } }, must: semNivel } },
    ];
    bool.minimum_should_match = 1;
  }
  return { size: opts.max, track_total_hits: true, sort: [{ [c.timestamp]: 'desc' }], query: { bool } };
}

/** Acha o cliente no inventário: tenant exato, sigla ou nome do ambiente, ou parte do nome do cliente. */
export function findClient(view: ClientsView, termo: string) {
  const t = norm(termo);
  const porAmbiente = (id: string) => view.ambientes.find((a) => norm(a.id) === norm(id) || a.nomes.some((n) => norm(n) === norm(id)));
  const clientes = view.clientes.filter((c) => (c.tenant && norm(c.tenant) === t) || (c.nome && norm(c.nome).includes(t)) || (c.alias && norm(c.alias).includes(t)));
  const ambientes = new Map<string, ClientsView['ambientes'][number]>();
  const direto = porAmbiente(termo);
  if (direto) ambientes.set(direto.id, direto);
  for (const a of view.ambientes) if (norm(a.nome).includes(t) || norm(a.rotulo).includes(t)) ambientes.set(a.id, a);
  for (const c of clientes) {
    const a = porAmbiente(c.ambiente);
    if (a) ambientes.set(a.id, a);
  }
  return { clientes, ambientes: [...ambientes.values()] };
}

/** Executa uma ferramenta de logs. */
export async function callLogsTool(deps: LogsToolDeps, scope: LogsScope, name: string, args: Record<string, unknown>): Promise<McpCallResult> {
  const agora = deps.agora?.() ?? new Date();
  const desdeHora = (horas: number) => new Date(agora.getTime() - horas * H).toISOString().slice(0, 13);
  const cfg = deps.config();
  if (!cfg) throw new LogsToolError('O Kibana ainda não foi cadastrado no AgentOps desta máquina (aba Logs). Siga sem os logs e avise o usuário.');
  const escopo = scope.ambientes?.length ? scope.ambientes : undefined;
  const assinaturaNoEscopo = (id: string, horas: number) => {
    if (!deps.store.hasSignature(id)) throw new LogsToolError(`Assinatura ${id} não encontrada. Use logs_erros para achar o id.`);
    if (escopo && !deps.store.signaturesSince(desdeHora(horas), 2000, { ambientes: escopo }).some((s) => s.id === id)) {
      throw new LogsToolError(`O erro ${id} não aparece nos ambientes deste agente (${escopo.join(', ')}) nessa janela.`);
    }
  };

  switch (name) {
    case 'logs_erros': {
      const horas = clamp(int(args.horas), 1, HORAS_MAX, 24 * 7);
      const max = clamp(int(args.max), 1, 40, 15);
      const ambientes = scopedEnvironments(scope, text(args.ambiente));
      const lista = deps.store.signaturesSince(desdeHora(horas), max, {
        ...(text(args.texto) ? { texto: text(args.texto) } : {}),
        ...(text(args.versao) ? { versao: text(args.versao) } : {}),
        ...(text(args.tenant) ? { tenant: text(args.tenant) } : {}),
        ...(ambientes ? { ambientes } : {}),
      });
      if (!lista.length) return ok(`Nenhum erro coletado com esse filtro nas últimas ${horas} h.${escopo ? ` (Só os ambientes ${escopo.join(', ')}.)` : ''} Tente logs_buscar para procurar ao vivo.`);
      return ok([
        `${lista.length} erro(s) nas últimas ${horas} h (mais frequentes primeiro):`,
        ...lista.map((s) => [
          `- ${s.id} · ${s.tipo}${s.frames[0] ? ` em ${s.frames[0].metodo}` : ''}`,
          `  ${s.n} ocorrências, ${s.ambientes} ambiente(s), ${s.tenants} cliente(s), última em ${fmt(s.ultimaHora)}h UTC${s.severidade ? `, severidade ${s.severidade}` : ''}`,
          s.base === 'mensagem' ? `  ${sanitize(s.mensagem).slice(0, 200)}` : '',
        ].filter(Boolean).join('\n')),
        'Detalhe: logs_erro com a assinatura.',
      ].join('\n'));
    }

    case 'logs_erro': {
      const id = text(args.assinatura);
      if (!id) throw new LogsToolError('Informe a assinatura.');
      const horas = clamp(int(args.horas), 1, HORAS_MAX, 24 * 7);
      assinaturaNoEscopo(id, horas);
      const brief = signatureBrief(deps.store, id, horas, agora, clamp(int(args.amostras), 0, 6, 3), escopo);
      return ok(brief || `Sem ocorrências do erro ${id} nas últimas ${horas} h.`);
    }

    case 'logs_abrangencia': {
      const id = text(args.assinatura);
      if (!id) throw new LogsToolError('Informe a assinatura.');
      const horas = clamp(int(args.horas), 1, HORAS_MAX, 24 * 7);
      assinaturaNoEscopo(id, horas);
      const ini = desdeHora(horas);
      const alcance = deps.store.reach(id, ini, escopo);
      const bloco = (titulo: string, campo: 'ambiente' | 'versao' | 'tenant' | 'host') => {
        const linhas = deps.store.distribution(id, campo, ini, 25, escopo).filter((d) => d.chave && d.chave !== 'N/A');
        if (!linhas.length) return '';
        return [`## ${titulo}`, ...linhas.map((d) => `- ${d.ambiente && campo === 'tenant' ? `${d.ambiente} / ` : ''}${d.chave}: ${d.n} (de ${fmt(d.primeira)}h a ${fmt(d.ultima)}h UTC)`)].join('\n');
      };
      return ok([
        `Erro ${id}, últimas ${horas} h: ${alcance.ambientes} ambiente(s), ${alcance.tenants} cliente(s), ${alcance.versoes} versão(ões), ${alcance.hosts} servidor(es).`,
        bloco('Ambientes', 'ambiente'), bloco('Versões', 'versao'), bloco('Clientes (tenant)', 'tenant'), bloco('Servidores', 'host'),
      ].filter(Boolean).join('\n\n'));
    }

    case 'logs_buscar': {
      const consulta = text(args.consulta) ?? '';
      const problema = consulta ? checkQuery(consulta) : undefined;
      if (problema) throw new LogsToolError(`Consulta inválida: ${problema}`);
      const horas = clamp(int(args.horas), 1, HORAS_MAX, 24);
      const max = clamp(int(args.max), 1, BUSCA_MAX, BUSCA_PADRAO);
      const ambientes = scopedEnvironments(scope, text(args.ambiente));
      const todosNiveis = args.todos_niveis === true || args.todos_niveis === 'true';
      const de = new Date(agora.getTime() - horas * H);
      const fontes = cfg.fontes.filter((f) => f.ativo);
      if (!fontes.length) throw new LogsToolError('Nenhuma fonte de logs ativa no AgentOps desta máquina.');
      const con = deps.connection(cfg);
      const corpo = liveQuery(cfg, de, agora, { consulta, ambientes, max, todosNiveis });
      const lidos = await Promise.all(fontes.map(async (f) => {
        try {
          const r = await search(con, indicesFor(f.indice, de, agora), corpo, 60);
          const total = typeof r?.hits?.total === 'object' ? Number(r.hits.total.value) : Number(r?.hits?.total ?? 0);
          const hits = Array.isArray(r?.hits?.hits) ? r.hits.hits : [];
          return { fonte: f.nome, total, linhas: hits.map((h: unknown) => hitLines(h, cfg.campos, f.nome)) };
        } catch (e) {
          return { fonte: f.nome, total: 0, linhas: [], erro: (e as Error).message };
        }
      }));
      const linhas = lidos.flatMap((l) => l.linhas).sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, max);
      const total = lidos.reduce((s, l) => s + l.total, 0);
      const falhas = lidos.filter((l) => l.erro).map((l) => `- ${l.fonte}: ${l.erro}`);
      const cab = `${total} registro(s) nas últimas ${horas} h${consulta ? ` para "${consulta}"` : ''}${todosNiveis ? '' : ' (só erros)'}${ambientes ? `, ambientes ${ambientes.join(', ')}` : ''}. Mostrando ${linhas.length}, do mais novo.`;
      return ok([cab, falhas.length ? ['Fontes com falha:', ...falhas].join('\n') : '', ...linhas.map((l) => l.texto)].filter(Boolean).join('\n\n'));
    }

    case 'versao_cliente': {
      const termo = text(args.cliente);
      if (!termo) throw new LogsToolError('Informe o cliente (nome, sigla do ambiente ou tenant).');
      const view = deps.clients(24 * 7);
      let { clientes, ambientes } = findClient(view, termo);
      if (escopo) {
        const dentro = (nome: string) => escopo.some((e) => norm(e) === norm(nome));
        ambientes = ambientes.filter((a) => dentro(a.id) || a.nomes.some(dentro));
        clientes = clientes.filter((c) => ambientes.some((a) => norm(a.id) === norm(c.ambiente) || a.nomes.some((n) => norm(n) === norm(c.ambiente))));
      }
      const aviso = `Fonte: inventário dos logs${view.inventarioEm ? ` lido em ${fmt(view.inventarioEm)} UTC` : ''}. Ambiente sem log recente não aparece: confira com a fonte oficial de versões quando houver.`;
      if (!ambientes.length) return ok(`Nenhum ambiente encontrado para "${termo}".\n${aviso}`);
      const blocos = ambientes.slice(0, 8).map((a) => [
        `## ${a.rotulo || a.nome}${a.homologacao ? ' (homologação)' : ''}`,
        ...a.versoes.map((v) => `- ${v.fonte}: ${v.versao ?? 'sem versão nos logs'}${v.desde ? ` desde ${fmt(v.desde)} UTC${v.desdeAntes ? ' ou antes' : ''}` : ''}${v.outras.length ? `; outras: ${v.outras.map((o) => `${o.tipo || 'sem tipo'} ${o.versao}`).join(', ')}` : ''}`),
        a.ultima ? `- Último log: ${fmt(a.ultima)} UTC` : '',
      ].filter(Boolean).join('\n'));
      const quem = clientes.slice(0, 10).map((c) => `${c.nome ?? c.alias ?? ''}${c.tenant ? ` (tenant ${c.tenant})` : ''} em ${c.ambiente}`).filter((s) => s.trim());
      return ok([quem.length ? `Clientes: ${quem.join('; ')}` : '', ...blocos, aviso].filter(Boolean).join('\n\n'));
    }
  }
  throw new LogsToolError(`Ferramenta desconhecida: ${name}`);
}
