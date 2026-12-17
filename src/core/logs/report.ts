// Visões prontas para as telas (Logs, Ambientes) e o contexto que os agentes recebem.

import { baseVersion, compareVersions } from './detectors.ts';
import { sanitize } from './signature.ts';
import { hourOf, type LogStore } from './store.ts';
import type {
  AgentLogs, EnvironmentView, Inventory, LogsConfig, LogsFilter, LogsOverview, LogsState, SignatureDetail, StoredFinding,
} from './types.ts';
import { DETECTOR_LABEL } from './types.ts';
import { CATEGORY_INFO } from '../../shared/category.ts';
import { SEVERITY_LABEL } from '../../shared/severity.ts';

const H = 3600e3;
const desde = (agora: Date, horas: number) => hourOf(new Date(agora.getTime() - horas * H).toISOString());

/** Série com as horas sem erro preenchidas com zero. */
export function fillHours(rows: { hora: string; n: number }[], inicioHora: string, agora: Date): { hora: string; n: number }[] {
  const mapa = new Map(rows.map((r) => [r.hora, r.n]));
  const out: { hora: string; n: number }[] = [];
  const fim = Date.parse(`${hourOf(agora.toISOString())}:00:00Z`);
  for (let t = Date.parse(`${inicioHora}:00:00Z`); t <= fim; t += H) {
    const h = hourOf(new Date(t).toISOString());
    out.push({ hora: h, n: mapa.get(h) ?? 0 });
  }
  return out;
}

/** Junta horas em blocos (para sparklines curtas). */
function buckets(serie: { n: number }[], quantos: number): number[] {
  if (!serie.length) return [];
  const tam = Math.max(1, Math.ceil(serie.length / quantos));
  const out: number[] = [];
  for (let i = 0; i < serie.length; i += tam) out.push(serie.slice(i, i + tam).reduce((s, x) => s + x.n, 0));
  return out;
}

/** Filtro da tela já limpo: textos aparados e curtos, valores fora da lista descartados. */
export function cleanFilter(f: unknown): LogsFilter {
  const o = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
  const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
  const out: LogsFilter = {};
  for (const k of ['texto', 'ambiente', 'versao', 'tenant', 'host', 'fonte'] as const) { const v = txt(o[k]); if (v) out[k] = v; }
  if (o.base === 'stack' || o.base === 'mensagem') out.base = o.base;
  if (o.novos === true) out.novos = true;
  return out;
}

export function overview(store: LogStore, cfg: LogsConfig, estado: LogsState, horas: number, avisos: string[], agora = new Date(), filtroBruto: LogsFilter = {}): LogsOverview {
  const ini = desde(agora, horas);
  const filtro = cleanFilter(filtroBruto);
  const { novos, ...resto } = filtro;
  const sql = { ...resto, ...(novos ? { novosDesde: ini } : {}) };
  const assinaturas = store.signaturesSince(ini, 300, sql);
  const totais = store.totalsSince(ini, sql);
  const ruido = store.noiseSince(ini).map((r) => ({ ...r, motivo: cfg.ruido.find((x) => x.id === r.regra)?.motivo ?? 'Regra removida' }));
  const achados = store.findings(new Date(agora.getTime() - Math.max(horas, 24 * 7) * H).toISOString());
  const nomeFonte = (id: string) => cfg.fontes.find((f) => f.id === id)?.nome ?? id;
  return {
    estado,
    horas,
    filtro,
    opcoes: {
      ambientes: store.valuesSince(ini, 'ambiente', 300),
      versoes: store.valuesSince(ini, 'versao', 60),
      fontes: store.sourcesSince(ini).map((x) => ({ ...x, nome: nomeFonte(x.chave) })),
      categorias: [],
    },
    totais: {
      erros: totais.n,
      assinaturas: totais.assinaturas,
      ambientes: totais.ambientes,
      suprimidos: ruido.reduce((s, r) => s + r.n, 0),
    },
    serie: fillHours(store.hourly(ini, sql), ini, agora),
    achados,
    assinaturas,
    avisos,
    ruido,
  };
}

/** Detalhe de um erro. Com `ambientes`, tudo (série, distribuições, amostras e achados) fica só nesses ambientes. */
export function signatureDetail(store: LogStore, id: string, horas: number, agora = new Date(), ambientes?: string[]): SignatureDetail | undefined {
  const assinatura = store.signature(id);
  if (!assinatura) return undefined;
  const ini = desde(agora, horas);
  const noEscopo = (amb?: string) => !ambientes || !amb || ambientes.includes(amb);
  return {
    assinatura,
    serie: fillHours(store.hourly(ini, { assinatura: id, ...(ambientes ? { ambientes } : {}) }), ini, agora),
    // listas para os cards da tela (com busca) e para as distribuições; o alcance conta todos
    ambientes: store.distribution(id, 'ambiente', ini, 100, ambientes),
    versoes: store.distribution(id, 'versao', ini, 100, ambientes),
    tenants: store.distribution(id, 'tenant', ini, 500, ambientes),
    hosts: store.distribution(id, 'host', ini, 200, ambientes),
    alcance: store.reach(id, ini, ambientes),
    amostras: store.samples(id, 5, ambientes),
    achados: store.findingsOf(id).filter((f) => noEscopo(f.ambiente)),
  };
}

/**
 * Ambientes da janela. Os números de erro saem da coleta; com o inventário (qualquer log, lido
 * direto do Kibana) entram também os ambientes e servidores sem erro, e a versão de cada servidor
 * passa a ser a última que ele registrou.
 */
export function environments(store: LogStore, cfg: LogsConfig, horas: number, agora = new Date(), inventario?: Inventory | null): EnvironmentView[] {
  const ini = desde(agora, horas);
  const { totais, versoes, hosts, tenants } = store.environmentsSince(ini);
  let homolog: RegExp;
  try { homolog = new RegExp(cfg.padraoHomologacao || '(?!)', 'i'); } catch { homolog = /(?!)/; }
  const nomeFonte = (id: string) => cfg.fontes.find((f) => f.id === id)?.nome ?? id;
  const lista: EnvironmentView[] = totais.map((t) => {
    const vs = versoes.filter((v) => v.ambiente === t.ambiente && v.versao !== 'N/A')
      .map((v) => ({ versao: v.versao, n: v.n, primeira: v.primeira, ultima: v.ultima }))
      .sort((a, b) => compareVersions(b.versao, a.versao));
    // versão de cada servidor = a predominante nos erros dele
    const porHost = new Map<string, { n: number; ultima: string; versoes: Map<string, number> }>();
    for (const h of hosts.filter((x) => x.ambiente === t.ambiente)) {
      const e = porHost.get(h.host) ?? { n: 0, ultima: '', versoes: new Map<string, number>() };
      e.n += h.n;
      if (h.ultima > e.ultima) e.ultima = h.ultima;
      if (h.versao !== 'N/A') e.versoes.set(baseVersion(h.versao), (e.versoes.get(baseVersion(h.versao)) ?? 0) + h.n);
      porHost.set(h.host, e);
    }
    const servidores = [...porHost].map(([host, e]) => {
      const versao = [...e.versoes].sort((a, b) => b[1] - a[1])[0]?.[0];
      return { host, ...(versao ? { versao } : {}), n: e.n, ultima: e.ultima };
    }).sort((a, b) => b.n - a.n);
    const versoesServidores = new Set(servidores.map((s) => s.versao).filter(Boolean));
    const recente = [...vs].sort((a, b) => (b.ultima.localeCompare(a.ultima)) || b.n - a.n)[0]?.versao;
    return {
      ambiente: t.ambiente,
      homologacao: homolog.test(t.ambiente),
      erros: t.n,
      assinaturas: t.assinaturas,
      fontes: (t.fontes ?? '').split(',').filter(Boolean).map(nomeFonte),
      primeira: t.primeira,
      ultima: t.ultima,
      ...(recente ? { versao: recente } : {}),
      versoes: vs,
      servidores,
      tenants: tenants.filter((x) => x.ambiente === t.ambiente && x.tenant !== 'N/A')
        .map((x) => ({ tenant: x.tenant, n: x.n, ultima: x.ultima })).sort((a, b) => b.n - a.n),
      divergente: versoesServidores.size > 1,
      serie: buckets(fillHours(store.hourly(ini, { ambiente: t.ambiente }), ini, agora), 24),
    };
  });
  if (inventario?.hosts.length) {
    const porNome = new Map(lista.map((v) => [v.ambiente, v]));
    for (const h of inventario.hosts) {
      let v = porNome.get(h.ambiente);
      if (!v) {
        v = {
          ambiente: h.ambiente, homologacao: homolog.test(h.ambiente), erros: 0, assinaturas: 0, fontes: [],
          primeira: h.ultima, ultima: h.ultima, versoes: [], servidores: [], tenants: [], divergente: false,
          serie: buckets(fillHours([], ini, agora), 24),
        };
        porNome.set(h.ambiente, v);
        lista.push(v);
      }
      for (const f of h.fontes) if (!v.fontes.includes(f)) v.fontes.push(f);
      if (!h.host) continue;
      const versao = h.versao ? baseVersion(h.versao) : undefined;
      const s = v.servidores.find((x) => x.host === h.host);
      if (s) { if (versao) s.versao = versao; }
      else v.servidores.push({ host: h.host, ...(versao ? { versao } : {}), n: 0, ultima: h.ultima });
    }
    for (const v of lista) {
      const vistas = new Set(v.servidores.map((s) => s.versao).filter(Boolean));
      v.divergente = vistas.size > 1;
      if (!v.versao) {
        const recente = [...v.servidores].filter((s) => s.versao).sort((a, b) => b.ultima.localeCompare(a.ultima))[0];
        if (recente?.versao) v.versao = recente.versao;
      }
    }
  }
  return lista.sort((a, b) => b.erros - a.erros || a.ambiente.localeCompare(b.ambiente));
}

/** Ambientes com erro na janela (padrão 30 dias), do que mais aparece: as opções do agente. */
export function environmentOptions(store: LogStore, horas = 24 * 30, agora = new Date()): { chave: string; n: number; rotulo?: string }[] {
  return store.valuesSince(desde(agora, horas), 'ambiente', 500);
}

// ---------- contexto dos agentes ----------

const fmtHora = (h: string) => `${h.slice(8, 10)}/${h.slice(5, 7)} ${h.slice(11, 13)}h UTC`;

function findingLines(f: StoredFinding, ambientes?: string[]): string[] {
  const d = f.detalhe as Record<string, any>;
  const linhas = [`- Detector: ${DETECTOR_LABEL[f.detector]} (pontuação ${f.pontuacao})`];
  if (Array.isArray(d.regressoes)) {
    for (const r of d.regressoes.filter((x: { ambiente?: string }) => !ambientes || ambientes.includes(String(x.ambiente)))) linhas.push(`- Regressão em ${r.ambiente}: versão ${r.versao}${r.versaoAnterior ? ` (antes ${r.versaoAnterior}; investigue \`git log ${r.versaoAnterior}..${r.versao}\`)` : ''}`);
  }
  if (d.recente != null) linhas.push(`- Pico: ${d.recente} ocorrências contra mediana ${d.medianaBase}`);
  const novos = Array.isArray(d.ambientesNovos) ? (d.ambientesNovos as string[]).filter((x) => !ambientes || ambientes.includes(x)) : [];
  if (novos.length) linhas.push(`- Ambientes novos: ${novos.join(', ')}`);
  return linhas;
}

/** Um erro completo (assinatura, distribuição e amostras mascaradas), pronto para o agente. */
export function signatureBrief(store: LogStore, id: string, horas: number, agora = new Date(), amostras = 2, ambientes?: string[]): string {
  const det = signatureDetail(store, id, horas, agora, ambientes);
  if (!det) return '';
  const a = det.assinatura;
  const total = det.serie.reduce((s, x) => s + x.n, 0);
  const out = [
    `### ${a.tipoRaiz}${a.frames[0] ? ` em ${a.frames[0].metodo}` : ''}`,
    `- Assinatura: ${a.id} (fonte ${a.fonte}); ${total} ocorrências nas últimas ${horas} h; visto pela primeira vez em ${a.primeiraVez.slice(0, 16).replace('T', ' ')} UTC`,
    a.tipo !== a.tipoRaiz ? `- Exceção externa: ${a.tipo}` : '',
    a.categoria || a.severidade ? `- Classificação: ${[a.categoria && a.categoria !== 'outros' ? `categoria ${CATEGORY_INFO[a.categoria].rotulo.toLowerCase()}` : '', a.severidade ? `severidade ${SEVERITY_LABEL[a.severidade].toLowerCase()}` : ''].filter(Boolean).join(', ')}` : '',
    det.ambientes.length ? `- Ambientes: ${det.ambientes.slice(0, 8).map((x) => `${x.chave} (${x.n})`).join(', ')}` : '',
    det.versoes.length ? `- Versões: ${det.versoes.slice(0, 5).map((x) => `${x.chave} (${x.n})`).join(', ')}` : '',
    det.alcance.tenants ? `- Clientes afetados: ${det.alcance.tenants}` : '',
    det.serie.length ? `- Última ocorrência: ${fmtHora([...det.serie].reverse().find((x) => x.n > 0)?.hora ?? det.serie.at(-1)!.hora)}` : '',
    ...det.achados.filter((f) => f.status !== 'ignorado').slice(0, 2).flatMap((f) => findingLines(f, ambientes)),
    a.frames.length ? ['- Código próprio no stack:', ...a.frames.map((f) => `  - ${f.metodo}${f.arquivo ? ` (${f.arquivo}${f.linha ? `:${f.linha}` : ''})` : ''}`)].join('\n') : `- Mensagem normalizada: ${a.mensagemNormalizada}`,
  ].filter(Boolean);
  for (const s of det.amostras.slice(0, amostras)) {
    out.push(`- Amostra (${s.ambiente}, versão ${s.versao}, ${s.ts.slice(0, 16).replace('T', ' ')} UTC):`, '```', sanitize(s.mensagem).slice(0, 2500), '```');
  }
  return out.join('\n');
}

/**
 * Os erros que mais pedem atenção: achados abertos primeiro, depois os mais frequentes.
 * Com `ambientes`, só entram erros com ocorrência nesses ambientes na janela.
 */
function prioritized(store: LogStore, horas: number, max: number, agora: Date, ambientes?: string[]): string[] {
  const ini = desde(agora, horas);
  const ids: string[] = [];
  const noEscopo = ambientes ? new Set(store.signaturesSince(ini, 2000, { ambientes }).map((s) => s.id)) : undefined;
  for (const f of store.findings(new Date(agora.getTime() - Math.max(horas, 48) * H).toISOString())) {
    if (!f.assinatura || f.status === 'corrigido' || ids.includes(f.assinatura)) continue;
    if (noEscopo && (!noEscopo.has(f.assinatura) || (f.ambiente && !ambientes!.includes(f.ambiente)))) continue;
    ids.push(f.assinatura);
  }
  for (const s of store.signaturesSince(ini, max * 2, ambientes ? { ambientes } : {})) if (!ids.includes(s.id)) ids.push(s.id);
  return ids.slice(0, max);
}

const REGRAS_ERROS = `Como trabalhar:
- Os erros vêm dos logs de produção, agrupados por assinatura (mesma exceção raiz no mesmo ponto do código). Dados pessoais já vêm mascarados.
- Para cada erro relevante: ache o código no projeto (pelos frames e arquivos), explique a causa provável, proponha a correção (diff ou passos) e diga como testar.
- Diga a confiança (alta, média, baixa) e separe o que confirmou no código do que é hipótese.
- Erro que não é do código deste projeto (infraestrutura, cliente, rede): diga isso em uma linha e siga.
- Comece pelos de maior impacto: regressão, erro novo, muitos clientes.`;

const REGRAS_PREVENCAO = `Como trabalhar (prevenção):
- Use os pontos quentes e os erros abaixo como mapa de risco, não como lista de tarefas: revise os fluxos que passam por esses arquivos e procure o que AINDA não quebrou.
- Procure: null/undefined sem checagem, conversão de dados de entrada, datas e fuso, concorrência e transações, retries sem idempotência, exceções engolidas, limites (listas vazias, divisão por zero, paginação), validações só no front.
- Para cada achado: arquivo e trecho, o cenário que quebraria, a gravidade e a correção sugerida (com teste).
- Priorize código mexido recentemente (git log) e o que aparece em mais de um erro.`;

/** Contexto dos logs para o agente, no modo pedido. Vazio quando não há nada coletado. */
export function agentBrief(store: LogStore, cfg: LogsConfig, opcoes: AgentLogs, agora = new Date()): string {
  const horas = Math.min(Math.max(opcoes.horas ?? 24, 1), 24 * 30);
  const max = Math.min(Math.max(opcoes.max ?? 8, 1), 25);
  const ini = desde(agora, horas);
  const ambientes = opcoes.ambientes?.length ? opcoes.ambientes : undefined;
  const fim = store.historyEnd(cfg.fontes.filter((f) => f.ativo).map((f) => f.id));
  const escopo = ambientes ? `, ambientes: ${ambientes.join(', ')}` : '';
  const cabecalho = `# Logs de produção (coletados pelo AgentOps, últimas ${horas} h${escopo}${fim ? `, até ${fim.slice(0, 16).replace('T', ' ')} UTC` : ''})`;
  const ids = prioritized(store, horas, max, agora, ambientes);
  if (!ids.length) {
    const vazio = ambientes
      ? `Nenhum erro nos ambientes ${ambientes.join(', ')} nessa janela (os outros ambientes ficam de fora de propósito). Diga isso e, se fizer sentido, siga o pedido revisando o código.`
      : 'Nenhum erro coletado nessa janela. Diga isso e, se fizer sentido, siga o pedido revisando o código.';
    return [cabecalho, vazio].join('\n\n');
  }

  const blocos: string[] = [cabecalho];
  if (opcoes.modo === 'prevencao') {
    const hs = store.hotspots(ini, 12, ambientes);
    blocos.push(REGRAS_PREVENCAO);
    if (hs.length) {
      blocos.push(['## Pontos quentes (código próprio que mais aparece nos erros)', ...hs.map((h) => `- ${h.arquivo ?? h.local}: ${h.assinaturas} tipos de erro, ${h.n} ocorrências, ${h.ambientes} ambiente(s)`)].join('\n'));
    }
    blocos.push('## Erros que motivaram os pontos quentes', ...ids.slice(0, Math.min(max, 5)).map((id) => signatureBrief(store, id, horas, agora, 1, ambientes)));
  } else {
    blocos.push(REGRAS_ERROS, '## Erros', ...ids.map((id) => signatureBrief(store, id, horas, agora, 2, ambientes)));
  }
  return blocos.join('\n\n');
}
