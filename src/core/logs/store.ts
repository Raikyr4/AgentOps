// Banco local dos logs (logs.db, separado do banco do app): assinaturas, contagem por hora,
// amostras mascaradas e achados dos detectores. O texto de cada ocorrência não fica guardado,
// só até N amostras por assinatura e dia.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { addDays, isDay, localDayOfUtcHour, localHourStart, localOfUtcHour, localParts, type TimeRange } from '../../shared/period.ts';
import { classifySeverity, severityOf, severityRank, type Severity } from '../../shared/severity.ts';
import { CATEGORY_RULES_VERSION, categoryOf, classifyCategory, type Category } from '../../shared/category.ts';
import type { CleanupKind, CleanupRun, CollectRun, Finding, FindingStatus, Frame, LogDeleteTarget, Occurrence, Sample, Signature, SignatureSummary, StoredFinding, StoredSignature } from './types.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS assinaturas (
  id TEXT PRIMARY KEY,
  fonte TEXT NOT NULL,
  tipo TEXT NOT NULL,
  tipo_raiz TEXT NOT NULL,
  base TEXT NOT NULL,
  chave TEXT NOT NULL,
  frames TEXT NOT NULL,
  mensagem_norm TEXT NOT NULL,
  primeira_vez TEXT NOT NULL,
  ultima_vez TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0
);
-- contagem por hora: base de todos os detectores e telas
CREATE TABLE IF NOT EXISTS contagens (
  assinatura TEXT NOT NULL,
  hora TEXT NOT NULL,          -- AAAA-MM-DDTHH (UTC)
  ambiente TEXT NOT NULL,
  tenant TEXT NOT NULL,
  versao TEXT NOT NULL,
  host TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (assinatura, hora, ambiente, tenant, versao, host)
);
CREATE INDEX IF NOT EXISTS ix_contagens_hora ON contagens(hora);
CREATE INDEX IF NOT EXISTS ix_contagens_ambiente ON contagens(ambiente, hora);
CREATE TABLE IF NOT EXISTS amostras (
  doc_id TEXT PRIMARY KEY,
  assinatura TEXT NOT NULL,
  ts TEXT NOT NULL,
  ambiente TEXT NOT NULL,
  tenant TEXT NOT NULL,
  versao TEXT NOT NULL,
  host TEXT NOT NULL,
  processo TEXT NOT NULL,
  mensagem TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_amostras_assinatura ON amostras(assinatura, ts);
-- ids já contados: permite reler janelas (atraso de ingestão) sem contar duas vezes
CREATE TABLE IF NOT EXISTS docs_vistos (doc_id TEXT PRIMARY KEY, ts TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_docs_vistos_ts ON docs_vistos(ts);
CREATE TABLE IF NOT EXISTS ruido (hora TEXT NOT NULL, regra TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (hora, regra));
CREATE TABLE IF NOT EXISTS cursores (
  fonte TEXT PRIMARY KEY,
  inicio TEXT NOT NULL,        -- começo do histórico coletado
  ate TEXT NOT NULL            -- tudo antes disso já foi coletado
);
CREATE TABLE IF NOT EXISTS achados (
  chave TEXT PRIMARY KEY,
  detector TEXT NOT NULL,
  assinatura TEXT,
  ambiente TEXT,
  pontuacao REAL NOT NULL,
  titulo TEXT NOT NULL,
  detalhe TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'novo'
);
CREATE TABLE IF NOT EXISTS coletas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inicio TEXT NOT NULL,
  fim TEXT,
  documentos INTEGER,
  suprimidos INTEGER,
  novas INTEGER,
  erro TEXT
);
`;

export const hourOf = (iso: string) => iso.slice(0, 13);
const horaUtc = (ms: number) => new Date(ms).toISOString().slice(0, 13);
/** Primeira hora UTC (AAAA-MM-DDTHH) do dia local. */
export const dayStartHour = (dia: string) => horaUtc(localHourStart(dia));

/**
 * Hora UTC do corte da retenção: ficam o dia de hoje e os `dias` dias inteiros anteriores, no fuso de São Paulo.
 * Assim sempre há pelo menos `dias` x 24 h guardados (o que os detectores comparam), e o corte nunca passa
 * de `agora - dias` (o prazo fixo de antes): atualizar com o padrão de 45 dias não apaga nada a mais.
 */
export function retentionCut(dias: number, agora = new Date()): string {
  return dayStartHour(addDays(localOfUtcHour(horaUtc(agora.getTime())).dia, -dias));
}

/** A coleta relê os últimos minutos antes do cursor (documentos que chegam atrasados ao índice). */
export const RELEITURA_MIN = 30;

/** Limites de "tudo": qualquer hora guardada fica entre eles. */
const TUDO_INI = '0000';
const TUDO_FIM = '9999';

/**
 * Confere o que veio da tela antes de apagar. Período inválido é recusado (nunca vira um padrão:
 * um pedido malformado não pode apagar a semana atual por engano).
 */
export function cleanDeleteTarget(x: unknown, agora = new Date()): LogDeleteTarget {
  const a = x as Partial<{ tipo: string; de: string; ate: string }> | undefined;
  if (a?.tipo === 'tudo') return { tipo: 'tudo' };
  if (a?.tipo !== 'periodo') throw new Error('Escolha o que apagar: um período ou tudo.');
  if (!isDay(a.de) || !isDay(a.ate)) throw new Error('Datas do período inválidas.');
  if (a.de > a.ate) throw new Error('A data inicial do período precisa ser antes da final.');
  if (a.ate > localParts(agora.getTime()).dia) throw new Error('O período não pode passar de hoje.');
  return { tipo: 'periodo', de: a.de, ate: a.ate };
}

/** Faixa de horas UTC [início, fim) do alvo: dias inteiros no fuso de São Paulo, ou tudo. */
export function deleteTargetHours(alvo: LogDeleteTarget): [string, string] {
  return alvo.tipo === 'tudo' ? [TUDO_INI, TUDO_FIM] : [dayStartHour(alvo.de), dayStartHour(addDays(alvo.ate, 1))];
}

/**
 * Migrações do logs.db, numeradas pelo `PRAGMA user_version`. Cada uma tem a volta (`down`):
 * descer de versão nunca apaga dado coletado, só o que é derivado (rollup, severidade, índices)
 * e o histórico das limpezas.
 */
interface Migration { versao: number; descricao: string; up: (db: DatabaseSync) => void; down: (db: DatabaseSync) => void }

const RECRIAR_INDICES_V0 = `
CREATE INDEX IF NOT EXISTS ix_contagens_hora ON contagens(hora);
CREATE INDEX IF NOT EXISTS ix_contagens_ambiente ON contagens(ambiente, hora);`;

/** `rollup_desde`: o rollup vale para os dias a partir deste. */
const ROLLUP_COMPLETO = '0000-00-00';
const ROLLUP_NENHUM = '9999-99-99';

export const MIGRACOES: Migration[] = [
  {
    versao: 1,
    descricao: 'rollup diário (dia de São Paulo), severidade das assinaturas, índices de cobertura e registro das limpezas',
    up(db) {
      db.exec(`
        ALTER TABLE assinaturas ADD COLUMN severidade INTEGER NOT NULL DEFAULT 1;
        CREATE INDEX IF NOT EXISTS ix_assinaturas_severidade ON assinaturas(severidade);
        CREATE INDEX IF NOT EXISTS ix_assinaturas_tipo ON assinaturas(tipo_raiz);
        -- mesma contagem somada por dia local: períodos de dias inteiros leem daqui (bem menos linhas)
        CREATE TABLE IF NOT EXISTS contagens_dia (
          assinatura TEXT NOT NULL,
          dia TEXT NOT NULL,           -- AAAA-MM-DD (America/Sao_Paulo)
          ambiente TEXT NOT NULL,
          tenant TEXT NOT NULL,
          versao TEXT NOT NULL,
          host TEXT NOT NULL,
          n INTEGER NOT NULL,
          PRIMARY KEY (dia, assinatura, ambiente, tenant, versao, host)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS ix_dia_ambiente ON contagens_dia(ambiente, dia);
        CREATE INDEX IF NOT EXISTS ix_dia_assinatura ON contagens_dia(assinatura, dia);
        -- índices de cobertura: série por hora, mapa de calor e filtro por ambiente sem ler a tabela
        DROP INDEX IF EXISTS ix_contagens_hora;
        DROP INDEX IF EXISTS ix_contagens_ambiente;
        CREATE INDEX IF NOT EXISTS ix_contagens_hora_n ON contagens(hora, assinatura, n);
        CREATE INDEX IF NOT EXISTS ix_contagens_ambiente_n ON contagens(ambiente, hora, assinatura, n);
        CREATE TABLE IF NOT EXISTS meta (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS limpezas (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          origem TEXT NOT NULL,
          inicio TEXT NOT NULL,
          fim TEXT,
          corte TEXT NOT NULL,
          removidos INTEGER NOT NULL DEFAULT 0,
          detalhe TEXT NOT NULL DEFAULT '{}',
          erro TEXT
        );`);
      // severidade das assinaturas já coletadas (sem o nível do log, que não ficou guardado)
      const upd = db.prepare('UPDATE assinaturas SET severidade = ? WHERE id = ?');
      for (const r of db.prepare('SELECT id, tipo_raiz, mensagem_norm FROM assinaturas').all() as { id: string; tipo_raiz: string; mensagem_norm: string }[]) {
        upd.run(severityRank(classifySeverity({ tipo: r.tipo_raiz, mensagem: r.mensagem_norm })), r.id);
      }
      // com contagens antigas, o rollup é montado aos poucos (do dia mais novo para trás) por `backfillRollupStep`
      const temDados = !!db.prepare('SELECT 1 FROM contagens LIMIT 1').get();
      db.prepare('INSERT OR REPLACE INTO meta(chave, valor) VALUES (?, ?)').run('rollup_desde', temDados ? ROLLUP_NENHUM : ROLLUP_COMPLETO);
    },
    down(db) {
      db.exec(`
        DROP TABLE IF EXISTS contagens_dia;
        DROP TABLE IF EXISTS meta;
        DROP TABLE IF EXISTS limpezas;
        DROP INDEX IF EXISTS ix_contagens_hora_n;
        DROP INDEX IF EXISTS ix_contagens_ambiente_n;
        DROP INDEX IF EXISTS ix_assinaturas_severidade;
        DROP INDEX IF EXISTS ix_assinaturas_tipo;
        ${RECRIAR_INDICES_V0}
        ALTER TABLE assinaturas DROP COLUMN severidade;`);
    },
  },
  {
    versao: 2,
    descricao: 'categoria das assinaturas (banco, rede, permissão, dados...), por regras',
    up(db) {
      db.exec(`
        ALTER TABLE assinaturas ADD COLUMN categoria TEXT NOT NULL DEFAULT 'outros';
        CREATE INDEX IF NOT EXISTS ix_assinaturas_categoria ON assinaturas(categoria);`);
      classifyAllCategories(db);
    },
    down(db) {
      db.exec(`
        DROP INDEX IF EXISTS ix_assinaturas_categoria;
        ALTER TABLE assinaturas DROP COLUMN categoria;
        DELETE FROM meta WHERE chave = 'categoria_regras';`);
    },
  },
  {
    versao: 3,
    descricao: 'tipo de cada limpeza (retenção, período ou tudo) com o fim do período, e índice das amostras por data',
    up(db) {
      db.exec(`
        ALTER TABLE limpezas ADD COLUMN tipo TEXT NOT NULL DEFAULT 'retencao';
        ALTER TABLE limpezas ADD COLUMN ate TEXT;
        CREATE INDEX IF NOT EXISTS ix_amostras_ts ON amostras(ts);`);
    },
    down(db) {
      // a v2 só entende "tudo antes do corte": as exclusões de um período saem do histórico das limpezas
      db.exec(`
        DROP INDEX IF EXISTS ix_amostras_ts;
        DELETE FROM limpezas WHERE tipo = 'periodo';
        ALTER TABLE limpezas DROP COLUMN ate;
        ALTER TABLE limpezas DROP COLUMN tipo;`);
    },
  },
];
export const LOGS_SCHEMA_VERSION = MIGRACOES.at(-1)!.versao;

/** Métodos e arquivos do stack gravado (JSON), em texto, para as regras de categoria. */
function framesText(json: unknown): string {
  try {
    const frames = JSON.parse(String(json ?? '[]')) as Frame[];
    return Array.isArray(frames) ? frames.map((f) => `${f.metodo ?? ''} ${f.arquivo ?? ''}`).join(' ') : '';
  } catch {
    return '';
  }
}

const categoryForRow = (tipo: string, mensagem: string, frames: unknown): Category =>
  classifyCategory({ tipo, mensagem, frames: framesText(frames) });

/** Classifica todas as assinaturas com as regras atuais e guarda a versão das regras em `meta`. */
function classifyAllCategories(db: DatabaseSync) {
  const upd = db.prepare('UPDATE assinaturas SET categoria = ? WHERE id = ? AND categoria <> ?');
  for (const r of db.prepare('SELECT id, tipo_raiz, mensagem_norm, frames FROM assinaturas').all() as { id: string; tipo_raiz: string; mensagem_norm: string; frames: string }[]) {
    const c = categoryForRow(r.tipo_raiz, r.mensagem_norm, r.frames);
    upd.run(c, r.id, c);
  }
  db.prepare('INSERT OR REPLACE INTO meta(chave, valor) VALUES (?, ?)').run('categoria_regras', String(CATEGORY_RULES_VERSION));
}

export interface CountRow {
  assinatura: string;
  hora: string;
  ambiente: string;
  tenant: string;
  versao: string;
  host: string;
  n: number;
}

const toFinding = (r: Record<string, unknown>): StoredFinding => ({
  chave: String(r.chave),
  detector: r.detector as StoredFinding['detector'],
  ...(r.assinatura ? { assinatura: String(r.assinatura) } : {}),
  ...(r.ambiente ? { ambiente: String(r.ambiente) } : {}),
  pontuacao: Number(r.pontuacao),
  titulo: String(r.titulo),
  detalhe: JSON.parse(String(r.detalhe)) as Record<string, unknown>,
  criadoEm: String(r.criado_em),
  atualizadoEm: String(r.atualizado_em),
  status: r.status as FindingStatus,
});

const toSummary = (r: Record<string, unknown>): SignatureSummary => ({
  id: String(r.id),
  fonte: String(r.fonte),
  tipo: String(r.tipo),
  frames: JSON.parse(String(r.frames)) as Frame[],
  mensagem: String(r.mensagem),
  base: r.base as 'stack' | 'mensagem',
  n: Number(r.n),
  ambientes: Number(r.ambientes ?? 0),
  tenants: Number(r.tenants ?? 0),
  hosts: Number(r.hosts ?? 0),
  primeiraVez: String(r.primeiraVez),
  ultimaHora: String(r.ultima ?? ''),
});

export class LogStore {
  db: DatabaseSync;
  /** Comandos já compilados: a ingestão roda os mesmos milhares de vezes. */
  private cache = new Map<string, StatementSync>();
  private st(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) { s = this.db.prepare(sql); this.cache.set(sql, s); }
    return s;
  }

  constructor(arquivo: string) {
    if (arquivo !== ':memory:') fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    this.db = new DatabaseSync(arquivo);
    this.db.exec('PRAGMA journal_mode = WAL;');
    // a coleta grava numa thread à parte com outra conexão: quem chega no meio espera em vez de falhar
    this.db.exec('PRAGMA busy_timeout = 15000;');
    if (this.schemaVersion() === 0) this.db.exec(SCHEMA);
    this.migrateTo(LOGS_SCHEMA_VERSION);
    this.reclassifyCategories();
  }

  /** As regras de categoria mudaram desde a última classificação (ou nunca rodaram): reclassifica tudo, uma vez. */
  reclassifyCategories() {
    if (this.schemaVersion() < 2 || this.meta('categoria_regras') === String(CATEGORY_RULES_VERSION)) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // a outra conexão (a thread da coleta) pode ter feito enquanto esperávamos a trava
      if (this.meta('categoria_regras') !== String(CATEGORY_RULES_VERSION)) classifyAllCategories(this.db);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  schemaVersion(): number {
    return Number((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  }

  /** Sobe ou desce o esquema até a versão dada, uma migração por transação. */
  migrateTo(alvo: number) {
    for (;;) {
      const atual = this.schemaVersion();
      if (atual === alvo) return;
      const subir = atual < alvo;
      const m = MIGRACOES.find((x) => x.versao === (subir ? atual + 1 : atual));
      if (!m) throw new Error(`Migração ${subir ? atual + 1 : atual} do banco de logs não existe.`);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        // outra conexão (a thread da coleta) pode ter migrado enquanto esperávamos a trava
        if (this.schemaVersion() === atual) {
          if (subir) m.up(this.db); else m.down(this.db);
          this.db.exec(`PRAGMA user_version = ${subir ? m.versao : m.versao - 1}`);
        }
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
      this.cache.clear();
    }
  }

  private meta(chave: string): string | undefined {
    return (this.db.prepare('SELECT valor FROM meta WHERE chave = ?').get(chave) as { valor: string } | undefined)?.valor;
  }

  private setMeta(chave: string, valor: string) {
    this.db.prepare('INSERT OR REPLACE INTO meta(chave, valor) VALUES (?, ?)').run(chave, valor);
  }

  /** Primeiro dia (local) que o rollup diário já cobre. */
  rollupFrom(): string {
    return this.meta('rollup_desde') ?? ROLLUP_COMPLETO;
  }

  /**
   * Monta o rollup de um dia (o mais novo que falta), numa transação: apaga o dia no rollup e
   * soma de novo da tabela por hora. Refazer é seguro (a coleta grava as duas tabelas juntas).
   * Devolve o dia montado, ou undefined quando o rollup já cobre tudo.
   */
  backfillRollupStep(): string | undefined {
    const desde = this.rollupFrom();
    if (desde === ROLLUP_COMPLETO) return undefined;
    const limite = desde === ROLLUP_NENHUM ? '9999' : dayStartHour(desde);
    const max = (this.db.prepare('SELECT MAX(hora) AS h FROM contagens WHERE hora < ?').get(limite) as { h: string | null }).h;
    if (!max) { this.setMeta('rollup_desde', ROLLUP_COMPLETO); return undefined; }
    const dia = localDayOfUtcHour(max);
    this.transaction(() => {
      this.db.prepare('DELETE FROM contagens_dia WHERE dia = ?').run(dia);
      this.db.prepare(`INSERT INTO contagens_dia(dia, assinatura, ambiente, tenant, versao, host, n)
        SELECT ?, assinatura, ambiente, tenant, versao, host, SUM(n) FROM contagens WHERE hora >= ? AND hora < ?
        GROUP BY assinatura, ambiente, tenant, versao, host`).run(dia, dayStartHour(dia), dayStartHour(addDays(dia, 1)));
      this.setMeta('rollup_desde', dia);
    });
    return dia;
  }

  close() {
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---------- cursores ----------
  cursor(fonte: string): { inicio: string; ate: string } | undefined {
    return this.db.prepare('SELECT inicio, ate FROM cursores WHERE fonte = ?').get(fonte) as { inicio: string; ate: string } | undefined;
  }

  advanceCursor(fonte: string, inicio: string, ate: string) {
    this.db.prepare(`INSERT INTO cursores(fonte, inicio, ate) VALUES (?, ?, ?)
      ON CONFLICT(fonte) DO UPDATE SET ate = excluded.ate`).run(fonte, inicio, ate);
  }

  private cursors(fontes?: string[]) {
    const rows = this.db.prepare('SELECT fonte, inicio, ate FROM cursores').all() as { fonte: string; inicio: string; ate: string }[];
    return fontes ? rows.filter((r) => fontes.includes(r.fonte)) : rows;
  }

  /** Começo do histórico contínuo comum às fontes (o mais recente dos inícios). */
  historyStart(fontes?: string[]): string | null {
    const rows = this.cursors(fontes);
    return rows.length ? rows.map((r) => r.inicio).sort().at(-1)! : null;
  }

  /** Até onde todas as fontes já foram coletadas (o cursor mais atrasado). */
  historyEnd(fontes?: string[]): string | null {
    const rows = this.cursors(fontes);
    return rows.length ? rows.map((r) => r.ate).sort()[0]! : null;
  }

  /** Esquece uma fonte removida (as assinaturas e contagens dela também). */
  dropSource(fonte: string) {
    this.transaction(() => {
      const ids = (this.db.prepare('SELECT id FROM assinaturas WHERE fonte = ?').all(fonte) as { id: string }[]).map((r) => r.id);
      const del = (sql: string) => { const st = this.db.prepare(sql); for (const id of ids) st.run(id); };
      del('DELETE FROM contagens WHERE assinatura = ?');
      del('DELETE FROM contagens_dia WHERE assinatura = ?');
      del('DELETE FROM amostras WHERE assinatura = ?');
      del('DELETE FROM achados WHERE assinatura = ?');
      this.db.prepare('DELETE FROM assinaturas WHERE fonte = ?').run(fonte);
      this.db.prepare('DELETE FROM cursores WHERE fonte = ?').run(fonte);
    });
  }

  /** Apaga o que for anterior à hora dada (retenção). */
  prune(antesHora: string) {
    this.transaction(() => {
      this.db.prepare('DELETE FROM contagens WHERE hora < ?').run(antesHora);
      this.db.prepare('DELETE FROM contagens_dia WHERE dia < ?').run(localDayOfUtcHour(antesHora));
      this.db.prepare('DELETE FROM ruido WHERE hora < ?').run(antesHora);
      this.db.prepare('DELETE FROM amostras WHERE ts < ?').run(antesHora);
      this.db.prepare('DELETE FROM assinaturas WHERE id NOT IN (SELECT DISTINCT assinatura FROM contagens)').run();
      this.db.prepare(`DELETE FROM achados WHERE atualizado_em < ? AND status IN ('corrigido', 'ignorado', 'visto')`).run(antesHora);
      this.db.prepare('DELETE FROM coletas WHERE id NOT IN (SELECT id FROM coletas ORDER BY id DESC LIMIT 50)').run();
    });
  }

  // ---------- ingestão ----------
  /** Severidade por assinatura e nível (a classificação roda uma vez por par). */
  private catCache = new Map<string, Category>();
  /** Categoria de uma assinatura nova (é fixa: tipo, mensagem e stack não mudam para o mesmo id). */
  private categoryFor(a: Signature): Category {
    let c = this.catCache.get(a.id);
    if (!c) {
      c = classifyCategory({ tipo: a.tipoRaiz, mensagem: a.mensagemNormalizada, frames: a.frames.map((f) => `${f.metodo} ${f.arquivo ?? ''}`).join(' ') });
      if (this.catCache.size > 50_000) this.catCache.clear();
      this.catCache.set(a.id, c);
    }
    return c;
  }

  private sevCache = new Map<string, number>();
  private severityFor(o: Occurrence, a: Signature): number {
    const k = `${a.id}|${o.nivel ?? ''}`;
    let r = this.sevCache.get(k);
    if (r === undefined) {
      r = severityRank(classifySeverity({ nivel: o.nivel, tipo: a.tipoRaiz, mensagem: a.mensagemNormalizada }));
      if (this.sevCache.size > 50_000) this.sevCache.clear();
      this.sevCache.set(k, r);
    }
    return r;
  }

  addOccurrence(o: Occurrence, a: Signature, amostra: string | null) {
    this.st(`INSERT INTO assinaturas(id, fonte, tipo, tipo_raiz, base, chave, frames, mensagem_norm, primeira_vez, ultima_vez, total, severidade, categoria)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        total = total + 1,
        primeira_vez = MIN(primeira_vez, excluded.primeira_vez),
        ultima_vez = MAX(ultima_vez, excluded.ultima_vez),
        severidade = MAX(severidade, excluded.severidade)`)
      .run(a.id, a.fonte, a.tipo, a.tipoRaiz, a.base, a.chave, JSON.stringify(a.frames), a.mensagemNormalizada, o.ts, o.ts, this.severityFor(o, a), this.categoryFor(a));
    const hora = hourOf(o.ts);
    this.st(`INSERT INTO contagens(assinatura, hora, ambiente, tenant, versao, host, n) VALUES (?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT DO UPDATE SET n = n + 1`)
      .run(a.id, hora, o.ambiente, o.tenant, o.versao, o.host);
    this.st(`INSERT INTO contagens_dia(assinatura, dia, ambiente, tenant, versao, host, n) VALUES (?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT DO UPDATE SET n = n + 1`)
      .run(a.id, localDayOfUtcHour(hora), o.ambiente, o.tenant, o.versao, o.host);
    if (amostra != null) {
      this.st(`INSERT OR IGNORE INTO amostras(doc_id, assinatura, ts, ambiente, tenant, versao, host, processo, mensagem)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(o.docId, a.id, o.ts, o.ambiente, o.tenant, o.versao, o.host, o.processo, amostra);
    }
  }

  /** Marca o documento como contado. False se ele já tinha sido contado. */
  markSeen(docId: string, ts: string): boolean {
    return this.st('INSERT OR IGNORE INTO docs_vistos(doc_id, ts) VALUES (?, ?)').run(docId, ts).changes > 0;
  }

  forgetSeen(antesDe: string) {
    this.db.prepare('DELETE FROM docs_vistos WHERE ts < ?').run(antesDe);
  }

  samplesOnDay(assinatura: string, dia: string): number {
    const r = this.st('SELECT COUNT(*) AS n FROM amostras WHERE assinatura = ? AND ts >= ? AND ts < ?')
      .get(assinatura, `${dia}T00`, `${dia}T99`) as { n: number };
    return r.n;
  }

  addNoise(hora: string, regra: string) {
    this.st('INSERT INTO ruido(hora, regra, n) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1').run(hora, regra);
  }

  /** A assinatura já existe? (sem ler e montar a linha inteira) */
  hasSignature(id: string): boolean {
    return !!this.st('SELECT 1 FROM assinaturas WHERE id = ?').get(id);
  }

  // ---------- consultas dos detectores ----------
  countsSince(horaInicio: string, horaFim = '9999'): CountRow[] {
    return this.db.prepare('SELECT * FROM contagens WHERE hora >= ? AND hora < ?').all(horaInicio, horaFim) as unknown as CountRow[];
  }

  signature(id: string): StoredSignature | undefined {
    const r = this.db.prepare('SELECT * FROM assinaturas WHERE id = ?').get(id) as Record<string, string | number> | undefined;
    if (!r) return undefined;
    return {
      id: String(r.id), fonte: String(r.fonte), tipo: String(r.tipo), tipoRaiz: String(r.tipo_raiz), base: r.base as 'stack' | 'mensagem',
      chave: String(r.chave), frames: JSON.parse(String(r.frames)) as Frame[], mensagemNormalizada: String(r.mensagem_norm),
      primeiraVez: String(r.primeira_vez), ultimaVez: String(r.ultima_vez), total: Number(r.total),
      severidade: severityOf(Number(r.severidade ?? 1)),
      categoria: categoryOf(r.categoria),
    };
  }

  /** Primeira hora em que a assinatura apareceu em cada ambiente. */
  firstHourByEnvironment(assinatura: string): Map<string, string> {
    const rows = this.db.prepare('SELECT ambiente, MIN(hora) AS h FROM contagens WHERE assinatura = ? GROUP BY ambiente').all(assinatura) as { ambiente: string; h: string }[];
    return new Map(rows.map((r) => [r.ambiente, r.h]));
  }

  /** Primeira hora em que cada versão apareceu em cada ambiente (estimativa de quando entrou). Chave: ambiente minúsculo|versão sem +build. */
  firstHourByVersion(): Map<string, string> {
    const rows = this.db.prepare(`SELECT ambiente, versao, MIN(hora) AS h FROM contagens WHERE versao <> 'N/A' GROUP BY ambiente, versao`).all() as { ambiente: string; versao: string; h: string }[];
    const out = new Map<string, string>();
    for (const r of rows) {
      const k = `${r.ambiente.toLowerCase()}|${r.versao.split('+')[0]}`;
      const atual = out.get(k);
      if (!atual || r.h < atual) out.set(k, r.h);
    }
    return out;
  }

  /** Primeira hora com erro de cada ambiente (minúsculo). */
  firstHourByEnvironmentAll(): Map<string, string> {
    const rows = this.db.prepare('SELECT ambiente, MIN(hora) AS h FROM contagens GROUP BY ambiente').all() as { ambiente: string; h: string }[];
    return new Map(rows.map((r) => [r.ambiente.toLowerCase(), r.h]));
  }

  /** Versão que o ambiente rodava antes da atual: a outra versão vista por último nos erros dele. */
  previousVersion(ambiente: string, atual: string): string | null {
    const rows = this.db.prepare(`SELECT versao, MAX(hora) AS h FROM contagens WHERE ambiente = ? AND versao <> 'N/A' GROUP BY versao`)
      .all(ambiente) as { versao: string; h: string }[];
    let melhor: { v: string; h: string } | null = null;
    for (const r of rows) {
      const v = r.versao.split('+')[0]!;
      if (v === atual.split('+')[0]) continue;
      if (!melhor || r.h > melhor.h) melhor = { v, h: r.h };
    }
    return melhor ? melhor.v : null;
  }

  // ---------- telas ----------
  samples(assinatura: string, limite = 3, ambientes?: string[]): Sample[] {
    const f = inAmbientes(ambientes, 'ambiente');
    return (this.db.prepare(`SELECT * FROM amostras WHERE assinatura = ? ${f ? `AND ${f.sql}` : ''} ORDER BY ts DESC LIMIT ?`)
      .all(assinatura, ...(f?.args ?? []), limite) as Record<string, string>[])
      .map((r) => ({ docId: r.doc_id!, ts: r.ts!, ambiente: r.ambiente!, tenant: r.tenant!, versao: r.versao!, host: r.host!, processo: r.processo!, mensagem: r.mensagem! }));
  }

  noiseSince(horaInicio: string) {
    return this.db.prepare('SELECT regra, SUM(n) AS n FROM ruido WHERE hora >= ? GROUP BY regra ORDER BY n DESC').all(horaInicio) as { regra: string; n: number }[];
  }

  /** Ocorrências por hora (de uma assinatura, de um ambiente ou de tudo) desde a hora dada. */
  hourly(desdeHora: string, filtro: SignatureFilter & { assinatura?: string } = {}) {
    const f = filterSql(desdeHora, filtro);
    if (filtro.assinatura) { f.where.push('c.assinatura = ?'); f.args.push(filtro.assinatura); }
    return this.db.prepare(`SELECT c.hora AS hora, SUM(c.n) AS n FROM contagens c ${f.join} WHERE ${f.where.join(' AND ')} GROUP BY c.hora ORDER BY c.hora`)
      .all(...f.args) as { hora: string; n: number }[];
  }

  /** Totais da janela com o filtro: ocorrências, tipos de erro e ambientes. */
  totalsSince(desdeHora: string, filtro: SignatureFilter = {}) {
    const f = filterSql(desdeHora, filtro);
    const r = this.db.prepare(`SELECT COALESCE(SUM(c.n), 0) AS n, COUNT(DISTINCT c.assinatura) AS assinaturas, COUNT(DISTINCT c.ambiente) AS ambientes
      FROM contagens c ${f.join} WHERE ${f.where.join(' AND ')}`).get(...f.args) as { n: number; assinaturas: number; ambientes: number };
    return { n: Number(r.n), assinaturas: Number(r.assinaturas), ambientes: Number(r.ambientes) };
  }

  /** Valores de um campo na janela, do mais frequente (para os filtros da tela). */
  valuesSince(desdeHora: string, campo: 'ambiente' | 'versao' | 'tenant' | 'host', limite = 300) {
    return (this.db.prepare(`SELECT ${campo} AS chave, SUM(n) AS n FROM contagens WHERE hora >= ? AND ${campo} <> 'N/A' GROUP BY ${campo} ORDER BY n DESC LIMIT ?`)
      .all(desdeHora, limite) as { chave: string; n: number }[]).map((x) => ({ chave: String(x.chave), n: Number(x.n) }));
  }

  /** Ocorrências por fonte na janela. */
  sourcesSince(desdeHora: string) {
    // soma por assinatura antes de juntar: o SQLite lê só o índice (hora, assinatura, n) em vez de buscar contagem por contagem
    return (this.db.prepare(`SELECT a.fonte AS chave, SUM(x.n) AS n
      FROM (SELECT assinatura, SUM(n) AS n FROM contagens WHERE hora >= ? GROUP BY assinatura) x JOIN assinaturas a ON a.id = x.assinatura GROUP BY a.fonte`)
      .all(desdeHora) as { chave: string; n: number }[]).map((x) => ({ chave: String(x.chave), n: Number(x.n) }));
  }

  /** Distribuição de uma assinatura por ambiente, versão, tenant ou servidor. */
  /** Distribuição de um erro por campo. Tenant sai por ambiente + tenant (o mesmo número em outro ambiente é outro cliente). */
  distribution(assinatura: string, campo: 'ambiente' | 'versao' | 'tenant' | 'host', desdeHora: string, limite = 20, ambientes?: string[]) {
    const f = inAmbientes(ambientes, 'ambiente');
    const grupo = campo === 'tenant' ? 'ambiente, tenant' : campo;
    return this.db.prepare(`SELECT ${campo} AS chave, ${campo === 'tenant' ? 'ambiente, ' : ''}SUM(n) AS n, MIN(hora) AS primeira, MAX(hora) AS ultima FROM contagens
      WHERE assinatura = ? AND hora >= ? ${f ? `AND ${f.sql}` : ''} GROUP BY ${grupo} ORDER BY n DESC LIMIT ?`)
      .all(assinatura, desdeHora, ...(f?.args ?? []), limite) as { chave: string; ambiente?: string; n: number; primeira: string; ultima: string }[];
  }

  /** Alcance de um erro desde a hora dada: ambientes, clientes (ambiente + tenant), versões e servidores distintos, sem "N/A". */
  reach(assinatura: string, desdeHora: string, ambientes?: string[]): { ambientes: number; tenants: number; versoes: number; hosts: number } {
    const f = inAmbientes(ambientes, 'ambiente');
    const r = this.db.prepare(`SELECT COUNT(DISTINCT NULLIF(ambiente, 'N/A')) AS ambientes,
        COUNT(DISTINCT CASE WHEN tenant <> 'N/A' THEN ambiente || '|' || tenant END) AS tenants,
        COUNT(DISTINCT NULLIF(versao, 'N/A')) AS versoes, COUNT(DISTINCT NULLIF(host, 'N/A')) AS hosts
      FROM contagens WHERE assinatura = ? AND hora >= ? ${f ? `AND ${f.sql}` : ''}`)
      .get(assinatura, desdeHora, ...(f?.args ?? [])) as Record<string, number>;
    return { ambientes: Number(r.ambientes ?? 0), tenants: Number(r.tenants ?? 0), versoes: Number(r.versoes ?? 0), hosts: Number(r.hosts ?? 0) };
  }

  /** Assinaturas com ocorrências desde a hora dada, com os totais da janela. */
  signaturesSince(desdeHora: string, limite = 200, filtro: string | SignatureFilter = {}): SignatureSummary[] {
    const f = filterSql(desdeHora, typeof filtro === 'string' ? { ambiente: filtro } : filtro);
    return (this.db.prepare(`SELECT c.assinatura AS id, SUM(c.n) AS n, COUNT(DISTINCT c.ambiente) AS ambientes,
        COUNT(DISTINCT CASE WHEN c.tenant <> 'N/A' THEN c.ambiente || '|' || c.tenant END) AS tenants,
        COUNT(DISTINCT c.host) AS hosts, MAX(c.hora) AS ultima,
        a.tipo_raiz AS tipo, a.frames, a.mensagem_norm AS mensagem, a.fonte, a.base, a.primeira_vez AS primeiraVez
      FROM contagens c JOIN assinaturas a ON a.id = c.assinatura
      WHERE ${f.where.join(' AND ')} GROUP BY c.assinatura ORDER BY n DESC LIMIT ?`)
      .all(...f.args, limite) as Record<string, unknown>[]).map(toSummary);
  }

  /** Por ambiente: totais, fontes e as combinações de versão, servidor e tenant desde a hora dada. */
  environmentsSince(desdeHora: string) {
    // agrega por ambiente e assinatura antes de juntar com as assinaturas (só para a fonte): o índice de cobertura
    // (ambiente, hora, assinatura, n) responde sozinho, sem buscar contagem por contagem
    const totais = this.db.prepare(`SELECT x.ambiente, SUM(x.n) AS n, COUNT(DISTINCT x.assinatura) AS assinaturas,
        GROUP_CONCAT(DISTINCT a.fonte) AS fontes, MIN(x.primeira) AS primeira, MAX(x.ultima) AS ultima
      FROM (SELECT ambiente, assinatura, SUM(n) AS n, MIN(hora) AS primeira, MAX(hora) AS ultima FROM contagens WHERE hora >= ? GROUP BY ambiente, assinatura) x
      JOIN assinaturas a ON a.id = x.assinatura GROUP BY x.ambiente`).all(desdeHora) as
      { ambiente: string; n: number; assinaturas: number; fontes: string; primeira: string; ultima: string }[];
    const versoes = this.db.prepare(`SELECT ambiente, versao, SUM(n) AS n, MIN(hora) AS primeira, MAX(hora) AS ultima FROM contagens
      WHERE hora >= ? GROUP BY ambiente, versao`).all(desdeHora) as { ambiente: string; versao: string; n: number; primeira: string; ultima: string }[];
    const hosts = this.db.prepare(`SELECT ambiente, host, versao, SUM(n) AS n, MAX(hora) AS ultima FROM contagens
      WHERE hora >= ? GROUP BY ambiente, host, versao`).all(desdeHora) as { ambiente: string; host: string; versao: string; n: number; ultima: string }[];
    const tenants = this.db.prepare(`SELECT ambiente, tenant, SUM(n) AS n, MAX(hora) AS ultima FROM contagens
      WHERE hora >= ? GROUP BY ambiente, tenant`).all(desdeHora) as { ambiente: string; tenant: string; n: number; ultima: string }[];
    return { totais, versoes, hosts, tenants };
  }

  /** Arquivos e métodos próprios que mais aparecem nos erros: onde revisar primeiro. */
  hotspots(desdeHora: string, limite = 12, ambientes?: string[]) {
    const f = inAmbientes(ambientes);
    const rows = this.db.prepare(`SELECT a.frames, SUM(c.n) AS n, COUNT(DISTINCT c.ambiente) AS ambientes
      FROM contagens c JOIN assinaturas a ON a.id = c.assinatura WHERE c.hora >= ? AND a.base = 'stack' ${f ? `AND ${f.sql}` : ''} GROUP BY a.id`)
      .all(desdeHora, ...(f?.args ?? [])) as { frames: string; n: number; ambientes: number }[];
    const mapa = new Map<string, { local: string; arquivo?: string; n: number; assinaturas: number; ambientes: number }>();
    for (const r of rows) {
      const frames = JSON.parse(r.frames) as Frame[];
      const vistos = new Set<string>();
      for (const f of frames.slice(0, 3)) {
        const local = f.arquivo ? f.arquivo.replace(/^.*?([^\\/]+[\\/][^\\/]+)$/, '$1') : f.metodo.split('.').slice(0, -1).join('.') || f.metodo;
        if (vistos.has(local)) continue;
        vistos.add(local);
        const h = mapa.get(local) ?? { local, ...(f.arquivo ? { arquivo: f.arquivo } : {}), n: 0, assinaturas: 0, ambientes: 0 };
        h.n += r.n;
        h.assinaturas += 1;
        h.ambientes = Math.max(h.ambientes, r.ambientes);
        mapa.set(local, h);
      }
    }
    return [...mapa.values()].sort((a, b) => b.assinaturas - a.assinaturas || b.n - a.n).slice(0, limite);
  }

  // ---------- painel por período (rollup diário + trechos por hora) ----------
  /** Totais da faixa: ocorrências, tipos de erro, ambientes e clientes (ambiente + tenant). */
  rangeTotals(r: TimeRange, f: SignatureFilter = {}) {
    const q = rangeSql(r, f);
    const row = this.db.prepare(`SELECT COALESCE(SUM(c.n), 0) AS n, COUNT(DISTINCT c.assinatura) AS assinaturas, COUNT(DISTINCT c.ambiente) AS ambientes,
        COUNT(DISTINCT CASE WHEN c.tenant <> 'N/A' THEN c.ambiente || '|' || c.tenant END) AS clientes
      FROM ${q.from} ${q.join ? 'JOIN assinaturas a ON a.id = c.assinatura' : ''} ${where(q)}`).get(...q.args, ...q.whereArgs) as Record<string, number>;
    return { n: Number(row.n), assinaturas: Number(row.assinaturas), ambientes: Number(row.ambientes), clientes: Number(row.clientes) };
  }

  /** Uma página de assinaturas da faixa, por frequência ou por impacto, com o total para paginar. */
  rangeSignatures(r: TimeRange, f: SignatureFilter, opts: { ordem: 'frequencia' | 'impacto'; limite: number; offset: number }) {
    const q = rangeSql(r, f);
    const ordem = opts.ordem === 'impacto'
      ? '(a.severidade + 1) * (x.ambientes + x.tenants) DESC, x.n DESC, x.id'
      : 'x.n DESC, x.id';
    const rows = this.db.prepare(`SELECT x.*, a.tipo_raiz AS tipo, a.frames, a.mensagem_norm AS mensagem, a.fonte, a.base, a.primeira_vez AS primeiraVez,
        a.ultima_vez AS ultimaVez, a.severidade, a.categoria
      FROM (SELECT c.assinatura AS id, SUM(c.n) AS n, COUNT(DISTINCT c.ambiente) AS ambientes,
          COUNT(DISTINCT CASE WHEN c.tenant <> 'N/A' THEN c.ambiente || '|' || c.tenant END) AS tenants, COUNT(DISTINCT c.host) AS hosts
        FROM ${q.from} ${q.join ? 'JOIN assinaturas a ON a.id = c.assinatura' : ''} ${where(q)} GROUP BY c.assinatura) x
      JOIN assinaturas a ON a.id = x.id
      ORDER BY ${ordem} LIMIT ? OFFSET ?`).all(...q.args, ...q.whereArgs, opts.limite, opts.offset) as Record<string, unknown>[];
    return rows.map((row) => ({ ...toSummary({ ...row, ultima: String(row.ultimaVez ?? '').slice(0, 13) }), severidade: severityOf(Number(row.severidade)), categoria: categoryOf(row.categoria) }));
  }

  /** Soma de uma dimensão na faixa (ambiente, versão, tenant, servidor ou fonte), da maior. */
  rangeBy(r: TimeRange, campo: 'ambiente' | 'versao' | 'tenant' | 'host' | 'fonte' | 'severidade', f: SignatureFilter = {}, limite = 300) {
    const q = rangeSql(r, f);
    const porAssinatura = campo === 'fonte' || campo === 'severidade';
    const col = porAssinatura ? `a.${campo}` : `c.${campo}`;
    const w = [...q.where, ...(porAssinatura ? [] : [`c.${campo} <> 'N/A'`])];
    const rows = this.db.prepare(`SELECT ${col} AS chave, SUM(c.n) AS n, COUNT(DISTINCT c.assinatura) AS assinaturas
      FROM ${q.from} ${q.join || porAssinatura ? 'JOIN assinaturas a ON a.id = c.assinatura' : ''} ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
      GROUP BY ${col} ORDER BY n DESC LIMIT ?`).all(...q.args, ...q.whereArgs, limite) as { chave: string | number; n: number; assinaturas: number }[];
    return rows.map((x) => ({ chave: String(x.chave), n: Number(x.n), assinaturas: Number(x.assinaturas) }));
  }

  /**
   * Contagens da faixa somadas por assinatura, ambiente e tenant: uma varredura só, de onde o painel
   * tira totais, clientes, novos, severidade e distribuição por ambiente (somados em memória).
   */
  rangeGroups(r: TimeRange, f: SignatureFilter = {}) {
    const q = rangeSql(r, f);
    return (this.db.prepare(`SELECT c.assinatura AS s, c.ambiente AS amb, c.tenant AS ten, SUM(c.n) AS n
      FROM ${q.from} ${q.join ? 'JOIN assinaturas a ON a.id = c.assinatura' : ''} ${where(q)}
      GROUP BY c.assinatura, c.ambiente, c.tenant`).all(...q.args, ...q.whereArgs) as { s: string; amb: string; ten: string; n: number }[]);
  }

  /** Série por assinatura: por hora UTC (só a tabela por hora) ou por dia local (rollup + trechos por hora). */
  rangeSeries(r: TimeRange, granularidade: 'hora' | 'dia', f: SignatureFilter = {}) {
    const q = rangeSql(r, f, granularidade === 'hora');
    const rows = this.db.prepare(`SELECT c.t AS t, c.assinatura AS s, SUM(c.n) AS n
      FROM ${q.from} ${q.join ? 'JOIN assinaturas a ON a.id = c.assinatura' : ''} ${where(q)}
      GROUP BY c.t, c.assinatura`).all(...q.args, ...q.whereArgs) as { t: string; s: string; n: number }[];
    if (granularidade === 'dia') for (const x of rows) if (x.t.length === 13) x.t = localDayOfUtcHour(x.t);
    return rows;
  }

  /** Ocorrências por hora UTC na faixa de horas (para o mapa de calor de períodos longos). */
  hourTotals(ini: string, fim: string, f: SignatureFilter = {}) {
    const q = rangeSql({ horas: [[ini, fim]] }, f, true);
    return this.db.prepare(`SELECT c.t AS t, SUM(c.n) AS n FROM ${q.from} ${q.join ? 'JOIN assinaturas a ON a.id = c.assinatura' : ''} ${where(q)}
      GROUP BY c.t`).all(...q.args, ...q.whereArgs) as { t: string; n: number }[];
  }

  /** Severidade, categoria, primeira vez e fonte de cada assinatura (o painel junta em memória). */
  signatureMeta(): Map<string, { sev: number; cat: Category; primeira: string; fonte: string }> {
    const out = new Map<string, { sev: number; cat: Category; primeira: string; fonte: string }>();
    for (const r of this.db.prepare('SELECT id, severidade, categoria, primeira_vez, fonte FROM assinaturas').all() as { id: string; severidade: number; categoria: string; primeira_vez: string; fonte: string }[]) {
      out.set(r.id, { sev: Number(r.severidade), cat: categoryOf(r.categoria), primeira: r.primeira_vez, fonte: r.fonte });
    }
    return out;
  }

  /** Ruído suprimido entre duas horas UTC. */
  noiseBetween(ini: string, fim: string) {
    return this.db.prepare('SELECT regra, SUM(n) AS n FROM ruido WHERE hora >= ? AND hora < ? GROUP BY regra ORDER BY n DESC').all(ini, fim) as { regra: string; n: number }[];
  }

  // ---------- retenção ----------
  /** O que uma limpeza com este corte (hora UTC) apagaria. */
  retentionPreview(corteHora: string) {
    const c = this.db.prepare('SELECT COALESCE(SUM(n), 0) AS n, COUNT(*) AS linhas, MIN(hora) AS desde FROM contagens WHERE hora < ?').get(corteHora) as { n: number; linhas: number; desde: string | null };
    const a = this.db.prepare(`SELECT COUNT(*) AS n FROM assinaturas s WHERE NOT EXISTS (SELECT 1 FROM contagens c WHERE c.assinatura = s.id AND c.hora >= ?)`).get(corteHora) as { n: number };
    const m = this.db.prepare('SELECT COUNT(*) AS n FROM amostras WHERE ts < ?').get(corteHora) as { n: number };
    return { ocorrencias: Number(c.n), linhas: Number(c.linhas), assinaturas: Number(a.n), amostras: Number(m.n), ...(c.desde ? { desde: c.desde } : {}) };
  }

  /** Dias locais do dado mais antigo e do mais novo guardados. */
  storedDays(): { desde?: string; ate?: string } {
    const r = this.db.prepare('SELECT MIN(hora) AS a, MAX(hora) AS b FROM contagens').get() as { a: string | null; b: string | null };
    return r.a && r.b ? { desde: localDayOfUtcHour(r.a), ate: localDayOfUtcHour(r.b) } : {};
  }

  /** O que apagar a faixa [ini, fim) de horas UTC tiraria do banco. `tudo`: todos os achados saem junto. */
  deletePreview(ini: string, fim: string, tudo = false) {
    const c = this.db.prepare('SELECT COALESCE(SUM(n), 0) AS n, COUNT(*) AS linhas, MIN(hora) AS desde, MAX(hora) AS ate FROM contagens WHERE hora >= ? AND hora < ?')
      .get(ini, fim) as { n: number; linhas: number; desde: string | null; ate: string | null };
    // some o tipo de erro que não tem nada antes nem depois do trecho (duas buscas pela chave da tabela)
    const fora = (col: string) => `NOT EXISTS (SELECT 1 FROM contagens c WHERE c.assinatura = ${col} AND c.hora < ?)
      AND NOT EXISTS (SELECT 1 FROM contagens c WHERE c.assinatura = ${col} AND c.hora >= ?)`;
    const a = this.db.prepare(`SELECT COUNT(*) AS n FROM assinaturas s WHERE ${fora('s.id')}`).get(ini, fim) as { n: number };
    const m = this.db.prepare('SELECT COUNT(*) AS n FROM amostras WHERE ts >= ? AND ts < ?').get(ini, fim) as { n: number };
    const f = (tudo
      ? this.db.prepare('SELECT COUNT(*) AS n FROM achados').get()
      : this.db.prepare(`SELECT COUNT(*) AS n FROM achados a WHERE a.assinatura IS NOT NULL AND ${fora('a.assinatura')}`).get(ini, fim)) as { n: number };
    return {
      ocorrencias: Number(c.n), linhas: Number(c.linhas), assinaturas: Number(a.n), amostras: Number(m.n), achados: Number(f.n),
      ...(c.desde ? { desde: c.desde } : {}), ...(c.ate ? { ate: c.ate } : {}),
    };
  }

  /** Começo da última limpeza da retenção (as exclusões à mão não adiam a próxima automática). */
  lastRetentionStart(): string | undefined {
    return (this.db.prepare(`SELECT inicio FROM limpezas WHERE tipo = 'retencao' ORDER BY id DESC LIMIT 1`).get() as { inicio: string } | undefined)?.inicio;
  }

  /**
   * Apaga o que for anterior ao corte em lotes pequenos (cada lote é uma transação curta) e
   * devolve a vez entre eles: a coleta e as telas continuam usando o banco. Registra a limpeza.
   */
  cleanup(corteHora: string, opts: { origem: 'auto' | 'manual'; lote?: number; agora?: () => Date; ceder?: () => Promise<void> }): Promise<CleanupRun> {
    return this.apagar('retencao', opts.origem, TUDO_INI, corteHora, opts);
  }

  /**
   * Exclusão à mão: os dias de um período ou tudo, em lotes como a retenção. O cursor da coleta não
   * volta: o que foi apagado não é baixado de novo. O começo do histórico contínuo passa para depois
   * do trecho apagado, para os detectores não verem tudo como novo.
   * Período: os ids já contados (`docs_vistos`) ficam, senão a releitura da coleta contaria de novo
   * o fim da última janela. Tudo: os ids saem também e a releitura recomeça do cursor.
   */
  deleteLogs(alvo: LogDeleteTarget, opts: { lote?: number; agora?: () => Date; ceder?: () => Promise<void> } = {}): Promise<CleanupRun> {
    const [ini, fim] = deleteTargetHours(alvo);
    return this.apagar(alvo.tipo, 'manual', ini, fim, opts);
  }

  private async apagar(tipo: CleanupKind, origem: 'auto' | 'manual', ini: string, fim: string,
    opts: { lote?: number; agora?: () => Date; ceder?: () => Promise<void> }): Promise<CleanupRun> {
    const lote = opts.lote ?? 5000;
    const agora = opts.agora ?? (() => new Date());
    const ceder = opts.ceder ?? (() => new Promise<void>((ok) => setImmediate(ok)));
    const tudo = tipo === 'tudo';
    // retenção e tudo gravam "o que era anterior a" (tudo: a próxima hora); o período grava início e fim
    const corte = tipo === 'periodo' ? ini : tudo ? horaUtc(agora().getTime() + 3600e3) : fim;
    const id = Number(this.db.prepare('INSERT INTO limpezas(origem, tipo, inicio, corte, ate) VALUES (?, ?, ?, ?, ?)')
      .run(origem, tipo, agora().toISOString(), corte, tipo === 'periodo' ? fim : null).lastInsertRowid);
    const detalhe: Record<string, number> = { contagens: 0, contagens_dia: 0, amostras: 0, ruido: 0, assinaturas: 0, achados: 0, ...(tudo ? { docs_vistos: 0 } : {}) };
    const emLotes = async (tabela: string, sql: string, ...args: (string | number)[]) => {
      const st = this.db.prepare(sql);
      for (;;) {
        const n = Number(st.run(...args, lote).changes);
        detalhe[tabela]! += n;
        if (n < lote) return;
        await ceder();
      }
    };
    // período: quanto cada tipo de erro perde (o total dos que ficam encolhe na mesma medida)
    const perdas = tipo === 'periodo'
      ? this.db.prepare('SELECT assinatura, SUM(n) AS n FROM contagens WHERE hora >= ? AND hora < ? GROUP BY assinatura').all(ini, fim) as { assinatura: string; n: number }[]
      : [];
    try {
      if (tudo) {
        // tabela inteira: o SQLite esvazia sem visitar linha por linha (milhões de ids em menos de um segundo),
        // uma tabela por vez, devolvendo a vez entre elas; os ids já vistos só serviam à releitura (ver o cursor abaixo)
        for (const t of ['contagens', 'contagens_dia', 'amostras', 'ruido', 'assinaturas', 'achados', 'docs_vistos']) {
          detalhe[t] = Number(this.db.prepare(`DELETE FROM ${t}`).run().changes);
          await ceder();
        }
      } else {
        await emLotes('contagens', 'DELETE FROM contagens WHERE rowid IN (SELECT rowid FROM contagens WHERE hora >= ? AND hora < ? LIMIT ?)', ini, fim);
        // retenção: tudo o que é anterior ao corte
        const diaIni = ini === TUDO_INI ? TUDO_INI : localDayOfUtcHour(ini);
        const diaFim = localDayOfUtcHour(fim);
        for (const { dia } of this.db.prepare('SELECT DISTINCT dia FROM contagens_dia WHERE dia >= ? AND dia < ?').all(diaIni, diaFim) as { dia: string }[]) {
          detalhe.contagens_dia! += Number(this.db.prepare('DELETE FROM contagens_dia WHERE dia = ?').run(dia).changes);
          await ceder();
        }
        await emLotes('amostras', 'DELETE FROM amostras WHERE rowid IN (SELECT rowid FROM amostras WHERE ts >= ? AND ts < ? LIMIT ?)', ini, fim);
        await emLotes('ruido', 'DELETE FROM ruido WHERE rowid IN (SELECT rowid FROM ruido WHERE hora >= ? AND hora < ? LIMIT ?)', ini, fim);
        await emLotes('assinaturas', `DELETE FROM assinaturas WHERE rowid IN (SELECT s.rowid FROM assinaturas s
          WHERE NOT EXISTS (SELECT 1 FROM contagens c WHERE c.assinatura = s.id) LIMIT ?)`);
        if (tipo === 'retencao') {
          detalhe.achados = Number(this.db.prepare(`DELETE FROM achados WHERE atualizado_em < ? AND status IN ('corrigido', 'ignorado', 'visto')`).run(fim).changes);
        } else {
          detalhe.achados = Number(this.db.prepare(`DELETE FROM achados WHERE assinatura IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM assinaturas s WHERE s.id = achados.assinatura)`).run().changes);
        }
      }
      // os tipos de erro que ficam: total menos o que saiu; a última vez de novo se caía no trecho. A primeira vez
      // fica, como na retenção: um erro que começou no trecho apagado e continuou depois não vira "novo"
      const fimIso = `${fim}:00:00.000Z`;
      const ajustar = this.db.prepare(`UPDATE assinaturas SET total = MAX(0, total - ?),
        ultima_vez = CASE WHEN ultima_vez >= ? AND ultima_vez < ?
          THEN COALESCE((SELECT MAX(hora) FROM contagens c WHERE c.assinatura = assinaturas.id) || ':00:00.000Z', ultima_vez) ELSE ultima_vez END
        WHERE id = ?`);
      for (let i = 0; i < perdas.length; i += 500) {
        this.transaction(() => { for (const p of perdas.slice(i, i + 500)) ajustar.run(Number(p.n), ini, fimIso, p.assinatura); });
        await ceder();
      }
      if (tudo) {
        // sem ids guardados, a releitura recomeça do cursor (sem contar de novo o que já tinha sido visto)
        this.db.prepare('UPDATE cursores SET inicio = ate').run();
      } else if (tipo === 'periodo') {
        // só nas fontes cujo histórico coletado cruza o trecho: o histórico contínuo recomeça depois dele,
        // e perto do cursor a releitura continua valendo
        this.db.prepare(`UPDATE cursores SET inicio = MAX(inicio, MIN(?, strftime('%Y-%m-%dT%H:%M:%fZ', ate, '-${RELEITURA_MIN} minutes')))
          WHERE ? > inicio AND ? < ate`).run(fimIso, fimIso, `${ini}:00:00.000Z`);
      }
      if (tudo) this.setMeta('rollup_desde', ROLLUP_COMPLETO);
      this.db.prepare('DELETE FROM coletas WHERE id NOT IN (SELECT id FROM coletas ORDER BY id DESC LIMIT 50)').run();
      this.db.prepare('DELETE FROM limpezas WHERE id NOT IN (SELECT id FROM limpezas ORDER BY id DESC LIMIT 100)').run();
      const removidos = detalhe.contagens! + detalhe.amostras! + detalhe.assinaturas!;
      this.db.prepare('UPDATE limpezas SET fim = ?, removidos = ?, detalhe = ? WHERE id = ?').run(agora().toISOString(), removidos, JSON.stringify(detalhe), id);
    } catch (e) {
      this.db.prepare('UPDATE limpezas SET fim = ?, detalhe = ?, erro = ? WHERE id = ?').run(agora().toISOString(), JSON.stringify(detalhe), (e as Error).message, id);
      throw e;
    }
    return this.cleanupRuns(1)[0]!;
  }

  /** Devolve ao disco o espaço livre (depois de apagar tudo, o banco quase vazio copia rápido). */
  compact() {
    this.db.exec('VACUUM');
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  cleanupRuns(limite = 10): CleanupRun[] {
    return (this.db.prepare('SELECT * FROM limpezas ORDER BY id DESC LIMIT ?').all(limite) as Record<string, unknown>[]).map((r) => ({
      id: Number(r.id), origem: r.origem as 'auto' | 'manual', tipo: (r.tipo ?? 'retencao') as CleanupKind, inicio: String(r.inicio), ...(r.fim ? { fim: String(r.fim) } : {}),
      corte: String(r.corte), ...(r.ate ? { ate: String(r.ate) } : {}), removidos: Number(r.removidos), detalhe: JSON.parse(String(r.detalhe)) as Record<string, number>,
      ...(r.erro ? { erro: String(r.erro) } : {}),
    }));
  }

  // ---------- achados ----------
  saveFinding(a: Finding, agora: string): 'novo' | 'atualizado' {
    const existe = this.db.prepare('SELECT 1 FROM achados WHERE chave = ?').get(a.chave);
    this.db.prepare(`INSERT INTO achados(chave, detector, assinatura, ambiente, pontuacao, titulo, detalhe, criado_em, atualizado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(chave) DO UPDATE SET pontuacao = excluded.pontuacao, titulo = excluded.titulo, detalhe = excluded.detalhe, atualizado_em = excluded.atualizado_em`)
      .run(a.chave, a.detector, a.assinatura ?? null, a.ambiente ?? null, a.pontuacao, a.titulo, JSON.stringify(a.detalhe), agora, agora);
    return existe ? 'atualizado' : 'novo';
  }

  /** Achados atualizados desde a data (os resolvidos só com `todos`). */
  findings(desdeIso: string, todos = false): StoredFinding[] {
    return (this.db.prepare(`SELECT * FROM achados WHERE atualizado_em >= ? ${todos ? '' : `AND status NOT IN ('ignorado', 'corrigido')`} ORDER BY pontuacao DESC`)
      .all(desdeIso) as Record<string, unknown>[]).map(toFinding);
  }

  findingsOf(assinatura: string): StoredFinding[] {
    return (this.db.prepare('SELECT * FROM achados WHERE assinatura = ? ORDER BY atualizado_em DESC').all(assinatura) as Record<string, unknown>[]).map(toFinding);
  }

  finding(chave: string): StoredFinding | undefined {
    const r = this.db.prepare('SELECT * FROM achados WHERE chave = ?').get(chave) as Record<string, unknown> | undefined;
    return r ? toFinding(r) : undefined;
  }

  setFindingStatus(chave: string, status: FindingStatus): boolean {
    return this.db.prepare('UPDATE achados SET status = ? WHERE chave = ?').run(status, chave).changes > 0;
  }

  // ---------- coletas ----------
  startRun(agora: string): number {
    return Number(this.db.prepare('INSERT INTO coletas(inicio) VALUES (?)').run(agora).lastInsertRowid);
  }

  finishRun(id: number, agora: string, r: { documentos?: number; suprimidos?: number; novas?: number; erro?: string }) {
    this.db.prepare('UPDATE coletas SET fim = ?, documentos = ?, suprimidos = ?, novas = ?, erro = ? WHERE id = ?')
      .run(agora, r.documentos ?? null, r.suprimidos ?? null, r.novas ?? null, r.erro ?? null, id);
  }

  lastRun(): CollectRun | undefined {
    const r = this.db.prepare('SELECT * FROM coletas ORDER BY id DESC LIMIT 1').get() as Record<string, unknown> | undefined;
    if (!r) return undefined;
    return {
      id: Number(r.id), inicio: String(r.inicio),
      ...(r.fim ? { fim: String(r.fim) } : {}),
      ...(r.documentos != null ? { documentos: Number(r.documentos) } : {}),
      ...(r.suprimidos != null ? { suprimidos: Number(r.suprimidos) } : {}),
      ...(r.novas != null ? { novas: Number(r.novas) } : {}),
      ...(r.erro ? { erro: String(r.erro) } : {}),
    };
  }

  /** Coleta que ficou aberta (app fechado no meio): fecha como interrompida. */
  closeOpenRuns(agora: string) {
    this.db.prepare(`UPDATE coletas SET fim = ?, erro = 'Interrompida (o app foi fechado).' WHERE fim IS NULL`).run(agora);
  }
}

/** Filtro das consultas por assinatura (tela de Logs). */
export interface SignatureFilter {
  texto?: string;
  ambiente?: string;
  versao?: string;
  tenant?: string;
  host?: string;
  fonte?: string;
  base?: 'stack' | 'mensagem';
  /** Primeira ocorrência da assinatura a partir deste instante (ISO ou AAAA-MM-DDTHH). */
  novosDesde?: string;
  /** Só estes ambientes (lista do agente). Lista vazia = nenhum. */
  ambientes?: string[];
  severidade?: Severity;
  categoria?: Category;
  /** Só estas horas UTC (clique no mapa de calor). Só vale na tabela por hora. */
  horasLista?: string[];
}

/** Trecho do FROM com as contagens de uma faixa (rollup por dia + trechos por hora), já filtradas pelas dimensões. */
interface RangeSql { from: string; args: (string | number)[]; join: boolean; where: string[]; whereArgs: (string | number)[] }

const where = (q: RangeSql) => (q.where.length ? `WHERE ${q.where.join(' AND ')}` : '');

/**
 * FROM com as contagens de uma faixa: o rollup diário nos dias inteiros e a tabela por hora nos
 * trechos, cada braço já filtrado pelas dimensões (o índice de cada tabela é usado). Os filtros
 * que dependem da assinatura ficam em `where` (com o JOIN em `assinaturas a`).
 */
function rangeSql(r: TimeRange, f: SignatureFilter, soHoras = false): RangeSql {
  const dims: string[] = [];
  const dimArgs: (string | number)[] = [];
  for (const campo of ['ambiente', 'versao', 'tenant', 'host'] as const) {
    if (f[campo]) { dims.push(`${campo} = ?`); dimArgs.push(f[campo]!); }
  }
  const lista = inAmbientes(f.ambientes, 'ambiente');
  if (lista) { dims.push(lista.sql); dimArgs.push(...lista.args); }
  const cols = 'assinatura, ambiente, tenant, versao, host, n';
  const bracos: string[] = [];
  const args: (string | number)[] = [];
  const horasLista = f.horasLista?.length ? f.horasLista.slice(0, 2000) : undefined;
  if (r.dias && !soHoras && !horasLista) {
    bracos.push(`SELECT ${cols}, dia AS t FROM contagens_dia WHERE dia >= ? AND dia <= ?${dims.map((d) => ` AND ${d}`).join('')}`);
    args.push(r.dias[0], r.dias[1], ...dimArgs);
  }
  const trechos = horasLista && r.dias ? [[dayStartHour(r.dias[0]), dayStartHour(addDays(r.dias[1], 1))] as [string, string], ...(r.horas ?? [])] : (r.horas ?? []);
  for (const [ini, fim] of trechos) {
    const extra = horasLista ? ` AND hora IN (${horasLista.map(() => '?').join(', ')})` : '';
    bracos.push(`SELECT ${cols}, hora AS t FROM contagens WHERE hora >= ? AND hora < ?${extra}${dims.map((d) => ` AND ${d}`).join('')}`);
    args.push(ini, fim, ...(horasLista ?? []), ...dimArgs);
  }
  if (!bracos.length) bracos.push(`SELECT ${cols}, '' AS t FROM contagens WHERE 0`);
  const from = bracos.length === 1 ? `(${bracos[0]}) c` : `(${bracos.join(' UNION ALL ')}) c`;
  // `hora`/`dia` do braço viram `c.hora` e `c.dia` nas consultas de série
  const fromComTempo = from.replace(/, dia AS t FROM/g, ', dia AS t, dia FROM').replace(/, hora AS t FROM/g, ', hora AS t, hora FROM');

  const w: string[] = [];
  const wArgs: (string | number)[] = [];
  let join = false;
  if (f.fonte) { w.push('a.fonte = ?'); wArgs.push(f.fonte); join = true; }
  if (f.base) { w.push('a.base = ?'); wArgs.push(f.base); join = true; }
  if (f.severidade) { w.push('a.severidade = ?'); wArgs.push(severityRank(f.severidade)); join = true; }
  if (f.categoria) { w.push('a.categoria = ?'); wArgs.push(f.categoria); join = true; }
  if (f.novosDesde) { w.push('a.primeira_vez >= ?'); wArgs.push(f.novosDesde); join = true; }
  const texto = f.texto?.trim();
  if (texto) {
    for (const palavra of texto.split(/\s+/).slice(0, 6)) {
      const like = `%${semCuringa(palavra)}%`;
      w.push(`(a.tipo_raiz LIKE ? ESCAPE '\\' OR a.tipo LIKE ? ESCAPE '\\' OR a.mensagem_norm LIKE ? ESCAPE '\\' OR a.frames LIKE ? ESCAPE '\\' OR a.id = ?)`);
      wArgs.push(like, like, like, like, palavra);
    }
    join = true;
  }
  return { from: fromComTempo, args, join, where: w, whereArgs: wArgs };
}

/** `c.ambiente IN (...)` da lista; `undefined` = sem filtro. Lista vazia não casa nada. */
function inAmbientes(ambientes: string[] | undefined, coluna = 'c.ambiente'): { sql: string; args: string[] } | undefined {
  if (!ambientes) return undefined;
  if (!ambientes.length) return { sql: '0', args: [] };
  return { sql: `${coluna} IN (${ambientes.map(() => '?').join(', ')})`, args: ambientes };
}

const semCuringa = (t: string) => t.replace(/[\\%_]/g, (x) => `\\${x}`);

/**
 * WHERE das consultas sobre `contagens c`. Com `juntar`, filtros que dependem da assinatura
 * (fonte, texto, base, novos) trazem o JOIN junto; sem ele, a consulta já tem o JOIN.
 */
function filterSql(desdeHora: string, f: SignatureFilter, juntar = false) {
  const where = ['c.hora >= ?'];
  const args: (string | number)[] = [desdeHora];
  for (const campo of ['ambiente', 'versao', 'tenant', 'host'] as const) {
    if (f[campo]) { where.push(`c.${campo} = ?`); args.push(f[campo]!); }
  }
  const lista = inAmbientes(f.ambientes);
  if (lista) { where.push(lista.sql); args.push(...lista.args); }
  let precisaJoin = false;
  if (f.fonte) { where.push('a.fonte = ?'); args.push(f.fonte); precisaJoin = true; }
  if (f.base) { where.push('a.base = ?'); args.push(f.base); precisaJoin = true; }
  if (f.novosDesde) { where.push('a.primeira_vez >= ?'); args.push(f.novosDesde); precisaJoin = true; }
  const texto = f.texto?.trim();
  if (texto) {
    // cada palavra precisa aparecer em algum lugar (tipo, mensagem, stack ou id)
    for (const palavra of texto.split(/\s+/).slice(0, 6)) {
      const like = `%${semCuringa(palavra)}%`;
      where.push(`(a.tipo_raiz LIKE ? ESCAPE '\\' OR a.tipo LIKE ? ESCAPE '\\' OR a.mensagem_norm LIKE ? ESCAPE '\\' OR a.frames LIKE ? ESCAPE '\\' OR a.id = ?)`);
      args.push(like, like, like, like, palavra);
    }
    precisaJoin = true;
  }
  return { where, args, join: juntar || precisaJoin ? 'JOIN assinaturas a ON a.id = c.assinatura' : '' };
}
