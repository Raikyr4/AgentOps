// Clientes, ambientes e versões no estilo de um painel de versões: o inventário lido do Kibana
// (qualquer log), o cadastro local opcional (nomes, tipos e clientes que ainda não logaram)
// e os erros coletados, juntos numa visão só.

import { baseVersion, compareVersions } from './detectors.ts';
import { hourOf, type LogStore } from './store.ts';
import type {
  Catalog, CatalogClient, CatalogEnvironment, ClientEnvironment, ClientEnvVersion, ClientRow, ClientServer, ClientsView,
  Inventory, InventoryClient, InventoryHost, LogsConfig,
} from './types.ts';

const H = 3600e3;
const DIA = 24 * H;
/** Servidor sem log há mais que isso não conta para a versão do ambiente. */
export const HORAS_SERVIDOR_ATIVO = 48;
/** Servidor que sumiu continua listado (como inativo) por este tempo. */
const DIAS_GUARDAR_SERVIDOR = 7;
/** Cliente que sumiu continua listado por este tempo. */
const DIAS_GUARDAR_CLIENTE = 60;

// ---------- tipos de servidor ----------

export interface ServerTypeRule {
  tipo: string;
  re: RegExp;
}

/** Lê as regras `TIPO = regex` (uma por linha; `#` comenta). Regex inválida é apontada no erro. */
export function parseServerTypes(texto: string): { regras: ServerTypeRule[]; erros: string[] } {
  const regras: ServerTypeRule[] = [];
  const erros: string[] = [];
  for (const [i, bruta] of (texto ?? '').split(/\r?\n/).entries()) {
    const linha = bruta.trim();
    if (!linha || linha.startsWith('#')) continue;
    const m = /^([^=:]+?)\s*[=:]\s*(.+)$/.exec(linha);
    if (!m) { erros.push(`Linha ${i + 1}: use TIPO = regex.`); continue; }
    try {
      regras.push({ tipo: m[1]!.trim(), re: new RegExp(m[2]!.trim(), 'i') });
    } catch {
      erros.push(`Linha ${i + 1}: regex inválida.`);
    }
  }
  return { regras, erros };
}

/** Tipo do servidor pela primeira regra que casa com o nome; vazio quando nenhuma casa. */
export function serverType(regras: ServerTypeRule[], host: string): string {
  return regras.find((r) => r.re.test(host))?.tipo ?? '';
}

const ignorado = (tipo: string) => tipo.toLowerCase() === 'ignorar';

// ---------- inventário acumulado ----------

const chaveHost = (h: InventoryHost) => `${h.fontes[0] ?? ''}\n${h.ambiente}\n${h.host}`;
const chaveCliente = (c: InventoryClient) => (c.tenant ? `${c.ambiente}\n#${c.tenant}` : `${c.ambiente}\n@${(c.nome ?? '').toLowerCase()}`);

/**
 * Junta a leitura nova com a anterior: a data em que cada servidor passou para a versão atual
 * sobrevive entre leituras (a leitura só olha 24 h), servidores e clientes que sumiram ficam
 * mais um tempo, para aparecerem como inativos em vez de desaparecer.
 */
export function mergeInventory(
  anterior: Inventory | null | undefined, hosts: InventoryHost[], clientes: InventoryClient[], agora = new Date(),
): { hosts: InventoryHost[]; clientes: InventoryClient[] } {
  const antes = new Map((anterior?.hosts ?? []).map((h) => [chaveHost(h), h]));
  const out = new Map<string, InventoryHost>();
  for (const h of hosts) {
    const k = chaveHost(h);
    const p = antes.get(k);
    const n: InventoryHost = { ...h };
    if (p?.versao && n.versao && baseVersion(p.versao) === baseVersion(n.versao) && p.desde && (!n.desde || p.desde < n.desde)) {
      n.desde = p.desde;
      if (p.desdeAntes) n.desdeAntes = true; else delete n.desdeAntes;
    }
    out.set(k, n);
  }
  const limiteHost = new Date(agora.getTime() - DIAS_GUARDAR_SERVIDOR * DIA).toISOString();
  for (const [k, p] of antes) if (!out.has(k) && p.ultima >= limiteHost) out.set(k, p);

  const cli = new Map((anterior?.clientes ?? []).map((c) => [chaveCliente(c), { ...c }]));
  for (const c of clientes) {
    const k = chaveCliente(c);
    const p = cli.get(k);
    if (!p) { cli.set(k, { ...c }); continue; }
    if (c.nome) p.nome = c.nome;
    if (c.primeira && (!p.primeira || c.primeira < p.primeira)) p.primeira = c.primeira;
    if (c.ultima > p.ultima) p.ultima = c.ultima;
  }
  const limiteCliente = new Date(agora.getTime() - DIAS_GUARDAR_CLIENTE * DIA).toISOString();
  return { hosts: [...out.values()], clientes: [...cli.values()].filter((c) => c.ultima >= limiteCliente) };
}

// ---------- cadastro local ----------

const textoOuVazio = (v: unknown) => (v == null ? '' : String(v).trim());

/**
 * Lê o cadastro importado (JSON). Formato:
 * `{ "ambientes": [{ "id", "nome"?, "tipo"?, "nomes": [] }], "clientes": [{ "ambiente", "tenant"?, "nome", "alias"? }] }`.
 */
export function parseCatalog(texto: string, agora = new Date()): Catalog {
  let raw: any;
  try { raw = JSON.parse(texto.replace(/^\uFEFF/, '')); } catch { throw new Error('O arquivo não é um JSON válido.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Esperado um objeto com "ambientes" e/ou "clientes".');
  const ambientesRaw: unknown[] = Array.isArray(raw.ambientes) ? raw.ambientes : [];
  const clientesRaw: unknown[] = Array.isArray(raw.clientes) ? raw.clientes : [];
  if (!ambientesRaw.length && !clientesRaw.length) throw new Error('Nenhum ambiente nem cliente no arquivo.');
  if (ambientesRaw.length > 5000 || clientesRaw.length > 100000) throw new Error('Cadastro grande demais.');

  const ambientes = new Map<string, CatalogEnvironment>();
  for (const [i, a] of ambientesRaw.entries()) {
    const o = (a ?? {}) as Record<string, unknown>;
    const id = textoOuVazio(o.id);
    if (!id) throw new Error(`Ambiente ${i + 1} sem "id".`);
    if (ambientes.has(id.toLowerCase())) continue;
    const nomes = [...new Set([id, ...(Array.isArray(o.nomes) ? o.nomes.map(textoOuVazio) : [])].filter(Boolean))];
    ambientes.set(id.toLowerCase(), {
      id, nomes,
      ...(textoOuVazio(o.nome) ? { nome: textoOuVazio(o.nome) } : {}),
      ...(textoOuVazio(o.tipo) ? { tipo: textoOuVazio(o.tipo) } : {}),
    });
  }
  const clientes: CatalogClient[] = [];
  const vistos = new Set<string>();
  for (const [i, c] of clientesRaw.entries()) {
    const o = (c ?? {}) as Record<string, unknown>;
    const ambiente = textoOuVazio(o.ambiente);
    const nome = textoOuVazio(o.nome);
    if (!ambiente || !nome) throw new Error(`Cliente ${i + 1} precisa de "ambiente" e "nome".`);
    const tenant = textoOuVazio(o.tenant);
    const k = `${ambiente.toLowerCase()}\n${tenant || nome.toLowerCase()}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    clientes.push({ ambiente, nome, ...(tenant ? { tenant } : {}), ...(textoOuVazio(o.alias) ? { alias: textoOuVazio(o.alias) } : {}) });
  }
  return { em: agora.toISOString(), ambientes: [...ambientes.values()], clientes };
}

// ---------- rótulos ----------

/**
 * Como um ambiente aparece nas listas: com um cliente principal, o nome real dele, a sigla e o
 * tenant ("LOJAS AURORA - AURORA - tenant 2"); com vários, o nome do ambiente e a sigla.
 * Principal = o único do cadastro; sem cadastro, o único com nome.
 */
export function environmentLabel(sigla: string, nome: string | undefined, clientes: { nome?: string; tenant?: string; cadastro?: boolean }[]): string {
  const comNome = clientes.filter((c) => c.nome);
  const doCadastro = comNome.filter((c) => c.cadastro);
  const principal = doCadastro.length === 1 ? doCadastro[0] : !doCadastro.length && comNome.length === 1 ? comNome[0] : undefined;
  if (principal) {
    const c = principal;
    return [c.nome, sigla, c.tenant ? `tenant ${c.tenant}` : ''].filter(Boolean).join(' - ');
  }
  return nome && nome.toLowerCase() !== sigla.toLowerCase() ? `${nome} - ${sigla}` : sigla;
}

/** Rótulo de cada nome de ambiente dos logs, pelo cadastro (nome dos logs que não está no cadastro fica sem). */
export function logEnvironmentLabels(catalogo: Catalog | null | undefined, nomes: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!catalogo?.ambientes.length) return out;
  for (const nomeLog of nomes) {
    const k = nomeLog.toLowerCase();
    const envs = catalogo.ambientes.filter((a) => a.nomes.some((n) => n.toLowerCase() === k));
    if (!envs.length) continue;
    out.set(nomeLog, envs.map((a) => {
      const ids = new Set([a.id.toLowerCase(), ...a.nomes.map((n) => n.toLowerCase())]);
      return environmentLabel(nomeLog, a.nome, catalogo.clientes.filter((c) => ids.has(c.ambiente.toLowerCase())).map((c) => ({ ...c, cadastro: true })));
    }).join(' / '));
  }
  return out;
}

/** Tenant para comparar: número sem zeros à esquerda; texto em minúsculas. */
const tenantChave = (t: string) => (/^\d+$/.test(t.trim()) ? String(Number(t.trim())) : t.trim().toLowerCase());

/**
 * Nome do cliente de cada par ambiente (nome nos logs) + tenant: primeiro o cadastro, depois o nome
 * que os próprios logs trazem (inventário), também de outro nome do mesmo ambiente no cadastro.
 * Chave do mapa: `ambiente\ntenant`, como vieram nos pares.
 */
export function tenantNames(
  catalogo: Catalog | null | undefined, inventario: Inventory | null | undefined, pares: { ambiente: string; tenant: string }[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const { ambiente, tenant } of pares) {
    if (!ambiente || !tenant || tenant === 'N/A') continue;
    const k = ambiente.toLowerCase();
    const t = tenantChave(tenant);
    // ids e nomes do cadastro que correspondem a esse nome de ambiente dos logs
    const ids = new Set([k]);
    for (const a of catalogo?.ambientes ?? []) {
      if (a.id.toLowerCase() === k || a.nomes.some((n) => n.toLowerCase() === k)) {
        ids.add(a.id.toLowerCase());
        for (const n of a.nomes) ids.add(n.toLowerCase());
      }
    }
    const doCadastro = catalogo?.clientes.find((c) => c.tenant && tenantChave(c.tenant) === t && ids.has(c.ambiente.toLowerCase()));
    // nos logs: o mesmo nome de ambiente primeiro, depois os outros nomes do mesmo ambiente do cadastro
    // (uma fonte pode gravar o nome do cliente e a outra só o tenant)
    const doTenant = inventario?.clientes?.filter((c) => c.nome && c.tenant && tenantChave(c.tenant) === t) ?? [];
    const dosLogs = doTenant.find((c) => c.ambiente.toLowerCase() === k) ?? doTenant.find((c) => ids.has(c.ambiente.toLowerCase()));
    const nome = doCadastro?.nome || dosLogs?.nome;
    if (nome) out.set(`${ambiente}\n${tenant}`, nome);
  }
  return out;
}

// ---------- visão ----------

/** Primeiros três números da versão: 2026.3.0.15 -> 2026.3.0. */
export function versionLine(v: string | undefined): string | undefined {
  const m = /^(\d+\.\d+\.\d+)/.exec(v ?? '');
  return m ? m[1] : undefined;
}

interface Grupo {
  id: string;
  nome: string;
  tipo?: string;
  nomes: Set<string>;
  servidores: ClientServer[];
  erros: number;
}

/**
 * Ambientes e clientes para a tela de Clientes. Sem cadastro, cada nome de ambiente dos logs é um
 * ambiente (maiúsculas não importam) e os clientes são os tenants e nomes vistos nos logs.
 */
export function clientsView(
  store: LogStore, cfg: LogsConfig, catalogo: Catalog | null | undefined, inventario: Inventory | null | undefined,
  horas: number, agora = new Date(),
): ClientsView {
  let homolog: RegExp;
  try { homolog = new RegExp(cfg.padraoHomologacao || '(?!)', 'i'); } catch { homolog = /(?!)/; }
  const { regras } = parseServerTypes(cfg.tiposServidor);
  const ordemTipos = [...new Set(regras.map((r) => r.tipo).filter((t) => !ignorado(t)))];
  const ordemFontes = cfg.fontes.map((f) => f.nome);
  const ativoDesde = new Date(agora.getTime() - HORAS_SERVIDOR_ATIVO * H).toISOString();

  // ambientes: os do cadastro primeiro; um nome dos logs pode pertencer a mais de um
  const grupos = new Map<string, Grupo>();
  const porNome = new Map<string, Grupo[]>();
  const ligar = (nome: string, g: Grupo) => {
    const k = nome.toLowerCase();
    const l = porNome.get(k) ?? [];
    if (!l.includes(g)) l.push(g);
    porNome.set(k, l);
  };
  for (const a of catalogo?.ambientes ?? []) {
    const g: Grupo = { id: a.id, nome: a.nome || a.id, ...(a.tipo ? { tipo: a.tipo } : {}), nomes: new Set(), servidores: [], erros: 0 };
    grupos.set(a.id.toLowerCase(), g);
    ligar(a.id, g);
    for (const n of a.nomes) ligar(n, g);
  }
  const gruposDe = (nomeLog: string): Grupo[] => {
    const l = porNome.get(nomeLog.toLowerCase());
    if (l?.length) { for (const g of l) g.nomes.add(nomeLog); return l; }
    const g: Grupo = { id: nomeLog, nome: nomeLog, nomes: new Set([nomeLog]), servidores: [], erros: 0 };
    grupos.set(nomeLog.toLowerCase(), g);
    ligar(nomeLog, g);
    return [g];
  };

  for (const h of inventario?.hosts ?? []) {
    if (!h.host || h.ambiente === 'N/A') { if (h.ambiente !== 'N/A') gruposDe(h.ambiente); continue; }
    const tipo = serverType(regras, h.host);
    if (ignorado(tipo)) continue;
    const s: ClientServer = {
      host: h.host, tipo, fonte: h.fontes[0] ?? '', ultima: h.ultima, ativo: h.ultima >= ativoDesde,
      ...(h.versao ? { versao: baseVersion(h.versao) } : {}),
      ...(h.desde ? { desde: h.desde, ...(h.desdeAntes ? { desdeAntes: true } : {}) } : {}),
    };
    for (const g of gruposDe(h.ambiente)) g.servidores.push(s);
  }

  // erros coletados na janela
  const ini = hourOf(new Date(agora.getTime() - horas * H).toISOString());
  const erros = store.environmentsSince(ini);
  for (const t of erros.totais) if (t.ambiente !== 'N/A') for (const g of gruposDe(t.ambiente)) g.erros += t.n;
  const errosTenant = new Map<string, number>();
  for (const t of erros.tenants) {
    if (t.ambiente === 'N/A' || t.tenant === 'N/A') continue;
    const tenant = /^\d+$/.test(t.tenant) ? String(Number(t.tenant)) : t.tenant;
    for (const g of gruposDe(t.ambiente)) errosTenant.set(`${g.id}\n${tenant}`, (errosTenant.get(`${g.id}\n${tenant}`) ?? 0) + t.n);
  }

  // clientes: cadastro, depois os vistos nos logs (que completam o cadastro quando batem)
  const clientes = new Map<string, ClientRow>();
  const ultimaPorGrupo = new Map<string, string>();
  const grupoDoCadastro = (ambiente: string): Grupo => grupos.get(ambiente.toLowerCase()) ?? gruposDe(ambiente)[0]!;
  for (const c of catalogo?.clientes ?? []) {
    const g = grupoDoCadastro(c.ambiente);
    const tenant = c.tenant && /^\d+$/.test(c.tenant) ? String(Number(c.tenant)) : c.tenant;
    const chave = tenant ? `${g.id}\n#${tenant}` : `${g.id}\n@${c.nome.toLowerCase()}`;
    clientes.set(chave, { chave, ambiente: g.id, nome: c.nome, origem: 'cadastro', erros: 0, ...(tenant ? { tenant } : {}), ...(c.alias ? { alias: c.alias } : {}) });
  }
  for (const c of inventario?.clientes ?? []) {
    const gs = gruposDe(c.ambiente);
    const achar = (g: Grupo) => clientes.get(c.tenant ? `${g.id}\n#${c.tenant}` : `${g.id}\n@${(c.nome ?? '').toLowerCase()}`);
    const g = gs.find((x) => achar(x)) ?? gs[0]!;
    const atual = achar(g);
    if (c.ultima > (ultimaPorGrupo.get(g.id) ?? '')) ultimaPorGrupo.set(g.id, c.ultima);
    if (atual) {
      if (atual.origem === 'cadastro') atual.origem = 'ambos';
      if (!atual.nome && c.nome) atual.nome = c.nome;
      if (!atual.ultima || c.ultima > atual.ultima) atual.ultima = c.ultima;
      continue;
    }
    const chave = c.tenant ? `${g.id}\n#${c.tenant}` : `${g.id}\n@${(c.nome ?? '').toLowerCase()}`;
    clientes.set(chave, { chave, ambiente: g.id, origem: 'logs', erros: 0, ultima: c.ultima, ...(c.tenant ? { tenant: c.tenant } : {}), ...(c.nome ? { nome: c.nome } : {}) });
  }
  const porGrupo = new Map<string, number>();
  for (const c of clientes.values()) {
    if (c.tenant) c.erros = errosTenant.get(`${c.ambiente}\n${c.tenant}`) ?? 0;
    porGrupo.set(c.ambiente, (porGrupo.get(c.ambiente) ?? 0) + 1);
  }

  const ambientes: ClientEnvironment[] = [...grupos.values()].map((g) => {
    const versoes = environmentVersions(g.servidores, ordemTipos, ordemFontes);
    const principal = versoes[0];
    const ultimaServ = g.servidores.reduce((m, s) => (s.ultima > m ? s.ultima : m), '');
    const ultima = [ultimaServ, ultimaPorGrupo.get(g.id) ?? ''].sort().at(-1) || undefined;
    const ativos = g.servidores.filter((s) => s.ativo && (!principal || s.fonte === principal.fonte));
    const divergente = !!principal?.versao && ativos.some((s) => s.versao && (!principal.tipoPrincipal || s.tipo === principal.tipoPrincipal) && s.versao !== principal.versao);
    const status = !ultima ? 'sem-log' : ultima < ativoDesde ? 'sem-atividade' : divergente ? 'divergente' : 'ok';
    const doGrupo = [...clientes.values()].filter((c) => c.ambiente === g.id);
    return {
      id: g.id,
      nome: g.nome,
      rotulo: environmentLabel(g.id, g.nome, doGrupo.map((c) => ({ ...c, cadastro: c.origem !== 'logs' }))),
      ...(g.tipo ? { tipo: g.tipo } : {}),
      homologacao: homolog.test(g.id) || homolog.test(g.nome) || (!!g.tipo && homolog.test(g.tipo)),
      nomes: [...g.nomes].sort(),
      versoes,
      servidores: [...g.servidores].sort((a, b) => ordem(ordemFontes, a.fonte) - ordem(ordemFontes, b.fonte) || ordem(ordemTipos, a.tipo) - ordem(ordemTipos, b.tipo) || a.host.localeCompare(b.host)),
      status,
      ...(ultima ? { ultima } : {}),
      erros: g.erros,
      clientes: porGrupo.get(g.id) ?? 0,
    } satisfies ClientEnvironment;
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  const tipos = [...new Set((catalogo?.ambientes ?? []).map((a) => a.tipo).filter(Boolean))] as string[];
  const linhas = [...new Set(ambientes.map((a) => a.versoes[0]?.linha).filter(Boolean))] as string[];
  return {
    horas,
    ...(inventario?.em ? { inventarioEm: inventario.em } : {}),
    ...(catalogo?.em ? { catalogoEm: catalogo.em } : {}),
    ...((inventario?.clientes ?? []).length ? { clientesDesde: inventario!.clientes!.reduce((m, c) => (c.primeira && c.primeira < m ? c.primeira : m), inventario!.clientes![0]!.primeira) } : {}),
    ambientes,
    // com nome primeiro, em ordem alfabética; só com tenant no fim, pelo número
    clientes: [...clientes.values()].sort((a, b) => Number(!a.nome) - Number(!b.nome)
      || (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR') || (a.tenant ?? '').localeCompare(b.tenant ?? '', 'pt-BR', { numeric: true }) || a.ambiente.localeCompare(b.ambiente)),
    tipos,
    linhas: linhas.sort((a, b) => compareVersions(b, a)),
  };
}

const ordem = (lista: string[], x: string) => { const i = lista.indexOf(x); return i < 0 ? lista.length : i; };

/**
 * Versão de um ambiente por fonte: a mais comum entre os servidores ativos do primeiro tipo
 * (na ordem das regras) que existir; sem servidor ativo, entre todos. Empate fica com a mais nova.
 */
export function environmentVersions(servidores: ClientServer[], ordemTipos: string[], ordemFontes: string[]): ClientEnvVersion[] {
  const fontes = [...new Set(servidores.map((s) => s.fonte))].sort((a, b) => ordem(ordemFontes, a) - ordem(ordemFontes, b));
  const out: ClientEnvVersion[] = [];
  for (const fonte of fontes) {
    const todos = servidores.filter((s) => s.fonte === fonte && s.versao);
    if (!todos.length) continue;
    const ativos = todos.filter((s) => s.ativo);
    const base = ativos.length ? ativos : todos;
    const tipoPrincipal = ordemTipos.find((t) => base.some((s) => s.tipo === t)) ?? '';
    const doTipo = base.filter((s) => !tipoPrincipal || s.tipo === tipoPrincipal);
    const cont = new Map<string, number>();
    for (const s of doTipo) cont.set(s.versao!, (cont.get(s.versao!) ?? 0) + 1);
    const versao = [...cont].sort((a, b) => b[1] - a[1] || compareVersions(b[0], a[0]))[0]?.[0];
    const comVersao = doTipo.filter((s) => s.versao === versao && s.desde).sort((a, b) => a.desde!.localeCompare(b.desde!));
    const outras = new Map<string, { tipo: string; versao: string; hosts: string[] }>();
    for (const s of base) {
      if (s.versao === versao && (!tipoPrincipal || s.tipo === tipoPrincipal)) continue;
      const k = `${s.tipo}\n${s.versao}`;
      const e = outras.get(k) ?? { tipo: s.tipo, versao: s.versao!, hosts: [] };
      e.hosts.push(s.host);
      outras.set(k, e);
    }
    out.push({
      fonte,
      ...(versao ? { versao, ...(versionLine(versao) ? { linha: versionLine(versao) } : {}) } : {}),
      ...(comVersao[0]?.desde ? { desde: comVersao[0].desde, ...(comVersao[0].desdeAntes ? { desdeAntes: true } : {}) } : {}),
      ...(tipoPrincipal ? { tipoPrincipal } : {}),
      outras: [...outras.values()].sort((a, b) => ordem(ordemTipos, a.tipo) - ordem(ordemTipos, b.tipo) || compareVersions(b.versao, a.versao)),
    });
  }
  return out;
}
