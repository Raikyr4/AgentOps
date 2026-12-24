// Banco do servidor do hub (SQLite do Node): pastas de produto, agentes e skills publicados (uma tabela, com o tipo)
// e as versões de cada um, notas, comentários e instalações. Roda fora do Electron: só node:sqlite e as regras de src/shared/hub.ts.

import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  HUB_PRODUTOS_INICIAIS, isScript, itemId, packageBytes, skillKey, slugify, sortItems, tipoOfId,
  type HubAgentMeta, type HubComment, type HubFile, type HubHighlights, type HubItemDetail, type HubItemQuery, type HubItemSummary,
  type HubLook, type HubProduct, type HubProductCount, type HubPublishInput, type HubPublishResult, type HubRelated, type HubSkillMeta,
  type HubTipo, type HubVersion,
} from '../shared/hub.ts';

type Row = Record<string, unknown>;

/** Versão do esquema (PRAGMA user_version). Ao mudar as tabelas, suba e escreva a migração em `abrir`. */
const ESQUEMA_VERSAO = 2;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS produtos (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  descricao TEXT,
  ordem INTEGER NOT NULL DEFAULT 0,
  criado_em INTEGER NOT NULL,
  criado_por TEXT
);
CREATE TABLE IF NOT EXISTS itens (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('agente', 'skill')),
  produto TEXT NOT NULL REFERENCES produtos(id),
  nome TEXT NOT NULL,
  autor TEXT NOT NULL,
  autor_nome TEXT NOT NULL,
  resumo TEXT NOT NULL,
  sobre TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  versao INTEGER NOT NULL,
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL,
  UNIQUE (tipo, produto, nome)
);
CREATE INDEX IF NOT EXISTS itens_tipo ON itens(tipo, produto);
CREATE TABLE IF NOT EXISTS versoes (
  item TEXT NOT NULL REFERENCES itens(id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  meta TEXT NOT NULL,
  notas TEXT,
  arquivos TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  qtd INTEGER NOT NULL,
  scripts INTEGER NOT NULL DEFAULT 0,
  criado_em INTEGER NOT NULL,
  PRIMARY KEY (item, numero)
);
CREATE TABLE IF NOT EXISTS avaliacoes (
  item TEXT NOT NULL REFERENCES itens(id) ON DELETE CASCADE,
  usuario TEXT NOT NULL,
  nota INTEGER NOT NULL,
  em INTEGER NOT NULL,
  PRIMARY KEY (item, usuario)
);
CREATE TABLE IF NOT EXISTS comentarios (
  id TEXT PRIMARY KEY,
  item TEXT NOT NULL REFERENCES itens(id) ON DELETE CASCADE,
  usuario TEXT NOT NULL,
  nome TEXT NOT NULL,
  texto TEXT NOT NULL,
  versao INTEGER,
  resposta_a TEXT,
  criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comentarios_item ON comentarios(item, criado_em);
CREATE TABLE IF NOT EXISTS instalacoes (
  item TEXT NOT NULL REFERENCES itens(id) ON DELETE CASCADE,
  versao INTEGER NOT NULL,
  usuario TEXT NOT NULL,
  em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS instalacoes_item ON instalacoes(item, em);
`;

const SEMANA = 7 * 86400e3;
const NOME_TIPO: Record<HubTipo, { este: string; um: string }> = {
  agente: { este: 'Este agente', um: 'agente' },
  skill: { este: 'Esta skill', um: 'skill' },
};

/** Erro com o código HTTP que o servidor devolve. */
export class HubError extends Error {
  status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}

export interface Usuario {
  login: string;
  nome: string;
}

const json = <T>(v: unknown, padrao: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : padrao;
  } catch {
    return padrao;
  }
};

export class HubStore {
  db: DatabaseSync;
  agora: () => number;

  constructor(arquivo: string, agora: () => number = Date.now) {
    if (arquivo !== ':memory:') mkdirSync(dirname(arquivo), { recursive: true });
    this.db = new DatabaseSync(arquivo);
    this.agora = agora;
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.abrir(arquivo);
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM produtos').get() as Row).n;
    if (!Number(n)) {
      const ins = this.db.prepare('INSERT INTO produtos (id, nome, descricao, ordem, criado_em) VALUES (?, ?, ?, ?, ?)');
      HUB_PRODUTOS_INICIAIS.forEach((p, i) => ins.run(p.id, p.nome, p.descricao, i, this.agora()));
    }
  }

  /** Cria as tabelas num banco novo; recusa o de uma versão de testes anterior (só agentes) e o de uma versão mais nova. */
  private abrir(arquivo: string): void {
    const versao = Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version);
    if (versao > ESQUEMA_VERSAO) {
      this.db.close();
      throw new Error(`O banco do hub em ${arquivo} é de uma versão mais nova do servidor. Atualize o AgentOps desta máquina.`);
    }
    if (versao < ESQUEMA_VERSAO && this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agentes'").get()) {
      this.db.close();
      throw new Error(`O banco do hub em ${arquivo} é de uma versão de testes, anterior às skills. Apague a pasta dos dados (HUB_DADOS) ou aponte outra, e suba de novo.`);
    }
    this.db.exec(SCHEMA);
    this.db.exec(`PRAGMA user_version = ${ESQUEMA_VERSAO}`);
  }

  close(): void {
    this.db.close();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  counts(): { produtos: number; agentes: number; skills: number } {
    const n = (sql: string, ...p: string[]) => Number((this.db.prepare(sql).get(...p) as Row).n);
    return {
      produtos: n('SELECT COUNT(*) AS n FROM produtos'),
      agentes: n('SELECT COUNT(*) AS n FROM itens WHERE tipo = ?', 'agente'),
      skills: n('SELECT COUNT(*) AS n FROM itens WHERE tipo = ?', 'skill'),
    };
  }

  // ---------- produtos ----------

  products(): HubProduct[] {
    const rows = this.db.prepare(`
      SELECT p.id, p.nome, p.descricao, (SELECT MAX(atualizado_em) FROM itens a WHERE a.produto = p.id) AS atualizado
      FROM produtos p ORDER BY p.ordem, p.nome COLLATE NOCASE`).all() as Row[];
    const contagem = this.db.prepare(`
      SELECT (SELECT COUNT(*) FROM itens a WHERE a.produto = ? AND a.tipo = ?) AS itens,
        (SELECT COUNT(*) FROM instalacoes i JOIN itens a ON a.id = i.item WHERE a.produto = ? AND a.tipo = ?) AS instalacoes`);
    const destaque = this.db.prepare(`
      SELECT a.nome, v.meta FROM itens a JOIN versoes v ON v.item = a.id AND v.numero = a.versao
      WHERE a.produto = ? AND a.tipo = ? ORDER BY (SELECT COUNT(*) FROM instalacoes i WHERE i.item = a.id) DESC, a.atualizado_em DESC LIMIT 5`);
    const por = (id: string, tipo: HubTipo): HubProductCount => {
      const c = contagem.get(id, tipo, id, tipo) as Row;
      return {
        itens: Number(c.itens),
        instalacoes: Number(c.instalacoes),
        destaque: (destaque.all(id, tipo) as Row[]).map((x) => {
          const meta = json<Partial<HubAgentMeta & HubSkillMeta>>(x.meta, {});
          return tipo === 'agente' ? lookOf(String(x.nome), meta) : { nome: meta.nome ?? String(x.nome) };
        }),
      };
    };
    return rows.map((r) => ({
      id: String(r.id),
      nome: String(r.nome),
      ...(r.descricao ? { descricao: String(r.descricao) } : {}),
      por: { agente: por(String(r.id), 'agente'), skill: por(String(r.id), 'skill') },
      ...(r.atualizado ? { atualizadoEm: Number(r.atualizado) } : {}),
    }));
  }

  createProduct(u: Usuario, nome: string, descricao?: string): HubProduct {
    const n = nome.trim();
    const id = slugify(n);
    if (!id) throw new HubError(400, 'Dê um nome à pasta do produto.');
    if (this.db.prepare('SELECT 1 FROM produtos WHERE id = ? OR nome = ? COLLATE NOCASE').get(id, n)) throw new HubError(409, `Já existe a pasta "${n}".`);
    const ordem = Number((this.db.prepare('SELECT COALESCE(MAX(ordem), 0) + 1 AS o FROM produtos').get() as Row).o);
    this.db.prepare('INSERT INTO produtos (id, nome, descricao, ordem, criado_em, criado_por) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, n, descricao?.trim() || null, ordem, this.agora(), u.login);
    return this.products().find((p) => p.id === id)!;
  }

  // ---------- agentes e skills ----------

  private summaries(where = '', ...params: (string | number)[]): HubItemSummary[] {
    const desde = this.agora() - SEMANA;
    const rows = this.db.prepare(`
      SELECT a.*, v.meta, v.scripts,
        (SELECT COUNT(*) FROM instalacoes i WHERE i.item = a.id) AS inst,
        (SELECT COUNT(*) FROM instalacoes i WHERE i.item = a.id AND i.em >= ${desde}) AS inst7,
        (SELECT COUNT(*) FROM comentarios c WHERE c.item = a.id) AS coment,
        (SELECT AVG(nota) FROM avaliacoes r WHERE r.item = a.id) AS media,
        (SELECT COUNT(*) FROM avaliacoes r WHERE r.item = a.id) AS votos
      FROM itens a JOIN versoes v ON v.item = a.id AND v.numero = a.versao ${where}`).all(...params) as Row[];
    return rows.map(toSummary);
  }

  items(tipo: HubTipo, q: HubItemQuery = {}): HubItemSummary[] {
    const conds = ['a.tipo = ?'];
    const params: string[] = [tipo];
    if (q.produto) { conds.push('a.produto = ?'); params.push(q.produto); }
    if (q.autor) { conds.push('a.autor = ?'); params.push(q.autor); }
    let lista = this.summaries(`WHERE ${conds.join(' AND ')}`, ...params);
    if (q.motor && tipo === 'agente') lista = lista.filter((a) => a.tipo === 'agente' && a.motor === q.motor);
    const termo = norm(q.q?.trim());
    if (termo) {
      const partes = termo.split(/\s+/);
      lista = lista.filter((a) => {
        const proprio = a.tipo === 'agente' ? a.skills : [a.descricao ?? '', a.grupo ?? ''];
        const texto = norm([a.nome, a.titulo, a.resumo, a.autorNome, a.produto, ...a.tags, ...proprio].join(' '));
        return partes.every((p) => texto.includes(p));
      });
    }
    const ordenada = sortItems(lista, q.ordem, this.agora());
    return q.limite ? ordenada.slice(0, Math.max(1, Math.min(q.limite, 200))) : ordenada;
  }

  highlights(tipo: HubTipo): HubHighlights {
    const todos = this.summaries('WHERE a.tipo = ?', tipo);
    const agora = this.agora();
    return {
      emAlta: sortItems(todos.filter((a) => a.instalacoes > 0 || a.votos > 0), 'em-alta', agora).slice(0, 6),
      melhores: sortItems(todos.filter((a) => a.votos > 0), 'nota', agora).slice(0, 6),
      recentes: sortItems(todos, 'recentes', agora).slice(0, 6),
    };
  }

  /** O item, conferindo o tipo quando a rota diz qual é (um id de skill em /api/agentes não existe). */
  private requireItem(id: string, tipo?: HubTipo): Row {
    const t = tipoOfId(id);
    const r = (!tipo || tipo === t) ? this.db.prepare('SELECT * FROM itens WHERE id = ?').get(id) as Row | undefined : undefined;
    if (!r) throw new HubError(404, `${NOME_TIPO[tipo ?? t].este} não está mais no hub.`);
    return r;
  }

  item(id: string, u?: Usuario, tipo?: HubTipo): HubItemDetail {
    const row = this.requireItem(id, tipo);
    const base = this.summaries('WHERE a.id = ?', id)[0]!;
    const versoes = (this.db.prepare(`
      SELECT v.numero, v.notas, v.criado_em, v.bytes, v.qtd,
        (SELECT COUNT(*) FROM instalacoes i WHERE i.item = v.item AND i.versao = v.numero) AS inst
      FROM versoes v WHERE v.item = ? ORDER BY v.numero DESC`).all(id) as Row[]).map((v): HubVersion => ({
      numero: Number(v.numero),
      ...(v.notas ? { notas: String(v.notas) } : {}),
      criadoEm: Number(v.criado_em),
      bytes: Number(v.bytes),
      arquivos: Number(v.qtd),
      instalacoes: Number(v.inst),
    }));
    const dist: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    for (const r of this.db.prepare('SELECT nota, COUNT(*) AS n FROM avaliacoes WHERE item = ? GROUP BY nota').all(id) as Row[]) {
      const k = Number(r.nota) - 1;
      if (k >= 0 && k < 5) dist[k] = Number(r.n);
    }
    const minha = u ? (this.db.prepare('SELECT nota FROM avaliacoes WHERE item = ? AND usuario = ?').get(id, u.login) as Row | undefined) : undefined;
    return {
      ...base,
      ...(row.sobre ? { sobre: String(row.sobre) } : {}),
      versoes,
      distribuicao: dist,
      minhaNota: minha ? Number(minha.nota) : 0,
      meu: !!u && u.login === base.autor,
      relacionados: this.related(base),
    } as HubItemDetail;
  }

  /**
   * Ligações entre os tipos: as skills publicadas que o agente usa (pelo nome) e os agentes publicados que usam a skill.
   * Primeiro os da mesma pasta de produto; o mesmo nome em outra pasta só entra se não houver na mesma.
   */
  private related(a: HubItemSummary): HubRelated[] {
    const mesmo = (x: HubItemSummary) => (x.produto === a.produto ? 0 : 1);
    const comoLigado = (x: HubItemSummary): HubRelated => ({
      id: x.id, tipo: x.tipo, nome: x.nome, produto: x.produto, ...(x.titulo ? { titulo: x.titulo } : {}),
      ...(x.tipo === 'agente' ? { ...(x.rosto ? { rosto: x.rosto } : {}), ...(x.cor ? { cor: x.cor } : {}), ...(x.humor ? { humor: x.humor } : {}) } : {}),
    });
    if (a.tipo === 'agente') {
      const usadas = new Set(a.skills);
      const vistos = new Set<string>();
      return this.summaries('WHERE a.tipo = ?', 'skill').filter((k) => usadas.has(k.nome)).sort((x, y) => mesmo(x) - mesmo(y))
        .filter((k) => !vistos.has(k.nome) && !!vistos.add(k.nome)).map(comoLigado);
    }
    return this.summaries('WHERE a.tipo = ?', 'agente').filter((g) => g.tipo === 'agente' && g.skills.includes(a.nome))
      .sort((x, y) => mesmo(x) - mesmo(y) || y.instalacoes - x.instalacoes).slice(0, 12).map(comoLigado);
  }

  /** Arquivos de uma versão (a atual sem `versao`). */
  files(id: string, versao?: number, tipo?: HubTipo): { versao: number; arquivos: HubFile[] } {
    const row = this.requireItem(id, tipo);
    const n = versao ?? Number(row.versao);
    const v = this.db.prepare('SELECT arquivos FROM versoes WHERE item = ? AND numero = ?').get(id, n) as Row | undefined;
    if (!v) throw new HubError(404, `A versão ${n} não existe.`);
    return { versao: n, arquivos: json<HubFile[]>(v.arquivos, []) };
  }

  /**
   * Publica: agente ou skill nova na pasta do produto, ou versão nova de um que já é de quem publica.
   * Mesmo nome (do mesmo tipo) de outra pessoa na mesma pasta é recusado: o dono das versões é quem publicou primeiro.
   * Uma skill pode ter o nome de um agente: os ids e as chaves são de tipos diferentes.
   */
  publish(u: Usuario, tipo: HubTipo, p: HubPublishInput): HubPublishResult {
    if (!this.db.prepare('SELECT 1 FROM produtos WHERE id = ?').get(p.produto)) throw new HubError(400, 'Essa pasta de produto não existe no hub.');
    const chave = tipo === 'skill' ? skillKey(p.meta.nome) : p.meta.nome;
    const id = itemId(tipo, p.produto, chave);
    const agora = this.agora();
    const bytes = packageBytes(p.arquivos);
    const scripts = p.arquivos.some((f) => isScript(f.caminho)) ? 1 : 0;
    return this.tx(() => {
      const atual = this.db.prepare('SELECT autor, versao FROM itens WHERE id = ?').get(id) as Row | undefined;
      if (atual && String(atual.autor) !== u.login) {
        throw new HubError(409, `Já existe ${tipo === 'skill' ? 'a skill' : 'o agente'} "${p.meta.nome}" nesta pasta, publicado por outra pessoa. Publique com outro nome ou peça a ela para atualizar.`);
      }
      const versao = atual ? Number(atual.versao) + 1 : 1;
      if (atual) {
        this.db.prepare('UPDATE itens SET autor_nome = ?, resumo = ?, sobre = ?, tags = ?, versao = ?, atualizado_em = ? WHERE id = ?')
          .run(u.nome, p.resumo, p.sobre ?? null, JSON.stringify(p.tags), versao, agora, id);
      } else {
        this.db.prepare(`INSERT INTO itens (id, tipo, produto, nome, autor, autor_nome, resumo, sobre, tags, versao, criado_em, atualizado_em)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, tipo, p.produto, chave, u.login, u.nome, p.resumo, p.sobre ?? null, JSON.stringify(p.tags), versao, agora, agora);
      }
      this.db.prepare('INSERT INTO versoes (item, numero, meta, notas, arquivos, bytes, qtd, scripts, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, versao, JSON.stringify(p.meta), p.notas ?? null, JSON.stringify(p.arquivos), bytes, p.arquivos.length, scripts, agora);
      return { id, versao, novo: !atual };
    });
  }

  unpublish(u: Usuario, id: string, tipo?: HubTipo): void {
    const row = this.requireItem(id, tipo);
    if (String(row.autor) !== u.login) throw new HubError(403, 'Só quem publicou pode tirar do hub.');
    this.db.prepare('DELETE FROM itens WHERE id = ?').run(id);
  }

  /** Nota de 1 a 5 (uma por pessoa; votar de novo troca). 0 apaga. */
  rate(u: Usuario, id: string, nota: number, tipo?: HubTipo): HubItemDetail {
    this.requireItem(id, tipo);
    if (nota === 0) this.db.prepare('DELETE FROM avaliacoes WHERE item = ? AND usuario = ?').run(id, u.login);
    else {
      this.db.prepare(`INSERT INTO avaliacoes (item, usuario, nota, em) VALUES (?, ?, ?, ?)
        ON CONFLICT(item, usuario) DO UPDATE SET nota = excluded.nota, em = excluded.em`).run(id, u.login, nota, this.agora());
    }
    return this.item(id, u);
  }

  /** Conta uma instalação (a mesma pessoa reinstalando a mesma versão no mesmo dia conta uma vez). */
  install(u: Usuario, id: string, versao: number, tipo?: HubTipo): void {
    this.requireItem(id, tipo);
    if (!this.db.prepare('SELECT 1 FROM versoes WHERE item = ? AND numero = ?').get(id, versao)) throw new HubError(404, `A versão ${versao} não existe.`);
    const dia = this.agora() - 86400e3;
    if (this.db.prepare('SELECT 1 FROM instalacoes WHERE item = ? AND versao = ? AND usuario = ? AND em >= ?').get(id, versao, u.login, dia)) return;
    this.db.prepare('INSERT INTO instalacoes (item, versao, usuario, em) VALUES (?, ?, ?, ?)').run(id, versao, u.login, this.agora());
  }

  // ---------- comentários ----------

  comments(id: string, u?: Usuario, tipo?: HubTipo): HubComment[] {
    const row = this.requireItem(id, tipo);
    return (this.db.prepare('SELECT * FROM comentarios WHERE item = ? ORDER BY criado_em').all(id) as Row[]).map((c) => ({
      id: String(c.id),
      item: id,
      autor: String(c.usuario),
      autorNome: String(c.nome),
      texto: String(c.texto),
      ...(c.versao != null ? { versao: Number(c.versao) } : {}),
      ...(c.resposta_a ? { respostaA: String(c.resposta_a) } : {}),
      criadoEm: Number(c.criado_em),
      meu: !!u && u.login === String(c.usuario),
      doAutor: String(c.usuario) === String(row.autor),
    }));
  }

  comment(u: Usuario, id: string, texto: string, respostaA?: string, versao?: number, tipo?: HubTipo): HubComment {
    this.requireItem(id, tipo);
    let pai: string | undefined;
    if (respostaA) {
      const p = this.db.prepare('SELECT id, resposta_a FROM comentarios WHERE id = ? AND item = ?').get(respostaA, id) as Row | undefined;
      if (!p) throw new HubError(404, 'O comentário respondido não existe mais.');
      // Um nível só: responder uma resposta vira resposta ao mesmo comentário de cima.
      pai = p.resposta_a ? String(p.resposta_a) : String(p.id);
    }
    const cid = randomUUID();
    this.db.prepare('INSERT INTO comentarios (id, item, usuario, nome, texto, versao, resposta_a, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, id, u.login, u.nome, texto, versao ?? null, pai ?? null, this.agora());
    return this.comments(id, u).find((c) => c.id === cid)!;
  }

  deleteComment(u: Usuario, cid: string): void {
    const c = this.db.prepare('SELECT usuario FROM comentarios WHERE id = ?').get(cid) as Row | undefined;
    if (!c) return;
    if (String(c.usuario) !== u.login) throw new HubError(403, 'Só quem escreveu pode apagar o comentário.');
    this.tx(() => {
      this.db.prepare('DELETE FROM comentarios WHERE resposta_a = ?').run(cid);
      this.db.prepare('DELETE FROM comentarios WHERE id = ?').run(cid);
    });
  }
}

const norm = (s?: string) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function lookOf(nome: string, m: Partial<HubAgentMeta>): HubLook {
  return { nome, ...(m.rosto ? { rosto: m.rosto } : {}), ...(m.cor ? { cor: m.cor } : {}), ...(m.humor ? { humor: m.humor } : {}) };
}

function toSummary(r: Row): HubItemSummary {
  const base = {
    id: String(r.id),
    produto: String(r.produto),
    resumo: String(r.resumo),
    tags: json<string[]>(r.tags, []),
    autor: String(r.autor),
    autorNome: String(r.autor_nome),
    versao: Number(r.versao),
    criadoEm: Number(r.criado_em),
    atualizadoEm: Number(r.atualizado_em),
    nota: r.media == null ? 0 : Math.round(Number(r.media) * 100) / 100,
    votos: Number(r.votos ?? 0),
    instalacoes: Number(r.inst ?? 0),
    instalacoes7d: Number(r.inst7 ?? 0),
    comentarios: Number(r.coment ?? 0),
    scripts: !!Number(r.scripts ?? 0),
  };
  if (r.tipo === 'skill') {
    const meta = json<Partial<HubSkillMeta>>(r.meta, {});
    return {
      ...base,
      tipo: 'skill',
      nome: meta.nome || String(r.nome),
      ...(meta.titulo ? { titulo: meta.titulo } : {}),
      ...(meta.descricao ? { descricao: meta.descricao } : {}),
      ...(meta.grupo ? { grupo: meta.grupo } : {}),
    };
  }
  const meta = json<Partial<HubAgentMeta>>(r.meta, {});
  return {
    ...base,
    tipo: 'agente',
    ...lookOf(String(r.nome), meta),
    ...(meta.titulo ? { titulo: meta.titulo } : {}),
    motor: meta.motor === 'codex' ? 'codex' : 'claude',
    ...(meta.modelo ? { modelo: meta.modelo } : {}),
    ...(meta.esforco ? { esforco: meta.esforco } : {}),
    skills: Array.isArray(meta.skills) ? meta.skills : [],
    recursos: Array.isArray(meta.recursos) ? meta.recursos : [],
  };
}

