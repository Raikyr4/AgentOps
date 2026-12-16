// Cópia local do que o SonarQube analisou (sonar.db, separado do banco do app): resumo de cada projeto,
// apontamentos abertos, hotspots e os arquivos com mais linhas sem teste. A tela e os agentes leem daqui,
// sem ir ao Sonar a cada clique. Cada projeto é trocado inteiro numa transação quando a análise muda.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type {
  QualityGate, SonarCondition, SonarFile, SonarHotspot, SonarIssue, SonarIssueFilter, SonarMeasures, SonarSeverity, SonarType,
} from '../../shared/sonar.ts';
import { severityRank, SONAR_SEVERITIES, SONAR_TYPES } from '../../shared/sonar.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projetos (
  chave TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  analise TEXT,
  versao TEXT,
  gate TEXT NOT NULL DEFAULT 'NONE',
  condicoes TEXT NOT NULL DEFAULT '[]',
  medidas TEXT NOT NULL DEFAULT '{}',
  sincronizado TEXT,
  erro TEXT
);
CREATE TABLE IF NOT EXISTS issues (
  chave TEXT PRIMARY KEY,
  projeto TEXT NOT NULL,
  tipo TEXT NOT NULL,
  severidade TEXT NOT NULL,
  grav INTEGER NOT NULL,
  regra TEXT NOT NULL,
  mensagem TEXT NOT NULL,
  arquivo TEXT,
  linha INTEGER,
  esforco TEXT,
  criado TEXT,
  tags TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS ix_issues_projeto ON issues(projeto, grav DESC);
CREATE INDEX IF NOT EXISTS ix_issues_arquivo ON issues(projeto, arquivo);
CREATE TABLE IF NOT EXISTS hotspots (
  chave TEXT PRIMARY KEY,
  projeto TEXT NOT NULL,
  categoria TEXT NOT NULL,
  probabilidade TEXT NOT NULL,
  mensagem TEXT NOT NULL,
  arquivo TEXT,
  linha INTEGER,
  regra TEXT
);
CREATE INDEX IF NOT EXISTS ix_hotspots_projeto ON hotspots(projeto);
CREATE TABLE IF NOT EXISTS arquivos (
  projeto TEXT NOT NULL,
  arquivo TEXT NOT NULL,
  cobertura REAL,
  descobertas INTEGER,
  ncloc INTEGER,
  bugs INTEGER,
  vulns INTEGER,
  smells INTEGER,
  PRIMARY KEY (projeto, arquivo)
);
`;

export interface StoredProject {
  chave: string;
  nome: string;
  analise?: string;
  versao?: string;
  gate: QualityGate;
  condicoes: SonarCondition[];
  medidas: SonarMeasures;
  sincronizado?: string;
  erro?: string;
}

export interface ProjectSnapshot {
  chave: string;
  nome: string;
  analise?: string;
  versao?: string;
  gate: QualityGate;
  condicoes: SonarCondition[];
  medidas: SonarMeasures;
  issues: SonarIssue[];
  hotspots: SonarHotspot[];
  arquivos: SonarFile[];
}

const semCuringa = (t: string) => t.replace(/[\\%_]/g, (x) => `\\${x}`);
const opt = <T>(v: T | null | undefined) => (v === null || v === undefined ? undefined : v);

export class SonarStore {
  private db: DatabaseSync;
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
    this.db.exec(SCHEMA);
  }

  close() {
    this.db.close();
  }

  private transaction<T>(fn: () => T): T {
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

  /** Troca tudo o que o projeto tem pela análise nova. */
  replaceProject(s: ProjectSnapshot, agora = new Date()): void {
    this.transaction(() => {
      for (const t of ['issues', 'hotspots', 'arquivos']) this.st(`DELETE FROM ${t} WHERE projeto = ?`).run(s.chave);
      this.st(`INSERT INTO projetos(chave, nome, analise, versao, gate, condicoes, medidas, sincronizado, erro) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(chave) DO UPDATE SET nome = excluded.nome, analise = excluded.analise, versao = excluded.versao, gate = excluded.gate,
          condicoes = excluded.condicoes, medidas = excluded.medidas, sincronizado = excluded.sincronizado, erro = NULL`)
        .run(s.chave, s.nome, s.analise ?? null, s.versao ?? null, s.gate, JSON.stringify(s.condicoes), JSON.stringify(s.medidas), agora.toISOString());
      const ins = this.st(`INSERT OR REPLACE INTO issues(chave, projeto, tipo, severidade, grav, regra, mensagem, arquivo, linha, esforco, criado, tags)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const i of s.issues) {
        ins.run(i.chave, s.chave, i.tipo, i.severidade, severityRank(i.severidade), i.regra, i.mensagem, i.arquivo ?? null, i.linha ?? null,
          i.esforco ?? null, i.criado ?? null, JSON.stringify(i.tags));
      }
      const hs = this.st(`INSERT OR REPLACE INTO hotspots(chave, projeto, categoria, probabilidade, mensagem, arquivo, linha, regra) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const h of s.hotspots) hs.run(h.chave, s.chave, h.categoria, h.probabilidade, h.mensagem, h.arquivo ?? null, h.linha ?? null, h.regra ?? null);
      const fs = this.st(`INSERT OR REPLACE INTO arquivos(projeto, arquivo, cobertura, descobertas, ncloc, bugs, vulns, smells) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const f of s.arquivos) {
        fs.run(s.chave, f.arquivo, f.cobertura ?? null, f.linhasDescobertas ?? null, f.ncloc ?? null, f.bugs ?? null, f.vulnerabilidades ?? null, f.smells ?? null);
      }
    });
  }

  /** A análise não mudou: só marca que conferiu agora. */
  touch(chave: string, agora = new Date()): void {
    this.st('UPDATE projetos SET sincronizado = ?, erro = NULL WHERE chave = ?').run(agora.toISOString(), chave);
  }

  setError(chave: string, nome: string, erro: string, agora = new Date()): void {
    this.st(`INSERT INTO projetos(chave, nome, erro, sincronizado) VALUES (?, ?, ?, ?)
      ON CONFLICT(chave) DO UPDATE SET erro = excluded.erro`).run(chave, nome, erro.slice(0, 500), agora.toISOString());
  }

  /** Tira do banco os projetos que saíram da lista. */
  keepOnly(chaves: string[]): void {
    const todos = (this.st('SELECT chave FROM projetos').all() as { chave: string }[]).map((r) => r.chave);
    const sair = todos.filter((c) => !chaves.includes(c));
    if (!sair.length) return;
    this.transaction(() => {
      for (const c of sair) for (const t of ['issues', 'hotspots', 'arquivos']) this.st(`DELETE FROM ${t} WHERE projeto = ?`).run(c);
      for (const c of sair) this.st('DELETE FROM projetos WHERE chave = ?').run(c);
    });
  }

  project(chave: string): StoredProject | undefined {
    const r = this.st('SELECT * FROM projetos WHERE chave = ?').get(chave) as Record<string, unknown> | undefined;
    return r ? toProject(r) : undefined;
  }

  projects(): StoredProject[] {
    return (this.st('SELECT * FROM projetos ORDER BY nome').all() as Record<string, unknown>[]).map(toProject);
  }

  /** Apontamentos copiados por tipo, de cada projeto. */
  issueCounts(): Map<string, Record<SonarType, number>> {
    const out = new Map<string, Record<SonarType, number>>();
    for (const r of this.st('SELECT projeto, tipo, COUNT(*) AS n FROM issues GROUP BY projeto, tipo').all() as { projeto: string; tipo: SonarType; n: number }[]) {
      const m = out.get(r.projeto) ?? { BUG: 0, VULNERABILITY: 0, CODE_SMELL: 0 };
      m[r.tipo] = Number(r.n);
      out.set(r.projeto, m);
    }
    return out;
  }

  hotspotCounts(): Map<string, number> {
    return new Map((this.st('SELECT projeto, COUNT(*) AS n FROM hotspots GROUP BY projeto').all() as { projeto: string; n: number }[]).map((r) => [r.projeto, Number(r.n)]));
  }

  private issueWhere(projeto: string, f: SonarIssueFilter) {
    const where = ['projeto = ?'];
    const args: (string | number)[] = [projeto];
    if (f.tipo) { where.push('tipo = ?'); args.push(f.tipo); }
    if (f.severidade) { where.push('grav >= ?'); args.push(severityRank(f.severidade)); }
    for (const palavra of (f.texto ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
      const like = `%${semCuringa(palavra)}%`;
      where.push(`(mensagem LIKE ? ESCAPE '\\' OR regra LIKE ? ESCAPE '\\' OR arquivo LIKE ? ESCAPE '\\')`);
      args.push(like, like, like);
    }
    return { where: where.join(' AND '), args };
  }

  /** Apontamentos do filtro, os mais graves primeiro (e, na mesma gravidade, bug antes de smell). */
  issues(projeto: string, f: SonarIssueFilter = {}, tipos?: SonarType[]): { lista: SonarIssue[]; total: number } {
    const w = this.issueWhere(projeto, f);
    let where = w.where;
    const args = [...w.args];
    if (tipos?.length) { where += ` AND tipo IN (${tipos.map(() => '?').join(', ')})`; args.push(...tipos); }
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM issues WHERE ${where}`).get(...args) as { n: number }).n);
    const lista = (this.db.prepare(`SELECT * FROM issues WHERE ${where}
      ORDER BY grav DESC, CASE tipo WHEN 'VULNERABILITY' THEN 0 WHEN 'BUG' THEN 1 ELSE 2 END, arquivo, linha LIMIT ?`)
      .all(...args, Math.min(Math.max(f.limite ?? 200, 1), 2000)) as Record<string, unknown>[]).map(toIssue);
    return { lista, total };
  }

  /** Contagem por tipo e por gravidade com o filtro de texto (para os chips da tela). */
  issueFacets(projeto: string, texto?: string): { porTipo: Record<SonarType, number>; porSeveridade: Record<SonarSeverity, number> } {
    const w = this.issueWhere(projeto, { ...(texto ? { texto } : {}) });
    const porTipo = Object.fromEntries(SONAR_TYPES.map((t) => [t, 0])) as Record<SonarType, number>;
    const porSeveridade = Object.fromEntries(SONAR_SEVERITIES.map((s) => [s, 0])) as Record<SonarSeverity, number>;
    for (const r of this.db.prepare(`SELECT tipo, severidade, COUNT(*) AS n FROM issues WHERE ${w.where} GROUP BY tipo, severidade`).all(...w.args) as { tipo: SonarType; severidade: SonarSeverity; n: number }[]) {
      porTipo[r.tipo] = (porTipo[r.tipo] ?? 0) + Number(r.n);
      porSeveridade[r.severidade] = (porSeveridade[r.severidade] ?? 0) + Number(r.n);
    }
    return { porTipo, porSeveridade };
  }

  topRules(projeto: string, limite = 8): { regra: string; n: number }[] {
    return (this.st('SELECT regra, COUNT(*) AS n FROM issues WHERE projeto = ? GROUP BY regra ORDER BY n DESC LIMIT ?').all(projeto, limite) as { regra: string; n: number }[])
      .map((r) => ({ regra: String(r.regra), n: Number(r.n) }));
  }

  hotspots(projeto: string, limite = 200): SonarHotspot[] {
    return (this.st(`SELECT * FROM hotspots WHERE projeto = ? ORDER BY CASE probabilidade WHEN 'HIGH' THEN 0 WHEN 'MEDIUM' THEN 1 ELSE 2 END, arquivo LIMIT ?`)
      .all(projeto, limite) as Record<string, unknown>[]).map((r) => ({
      chave: String(r.chave), categoria: String(r.categoria), probabilidade: r.probabilidade as SonarHotspot['probabilidade'], mensagem: String(r.mensagem),
      ...(opt(r.arquivo) ? { arquivo: String(r.arquivo) } : {}), ...(opt(r.linha) ? { linha: Number(r.linha) } : {}), ...(opt(r.regra) ? { regra: String(r.regra) } : {}),
    }));
  }

  files(projeto: string, limite = 300): SonarFile[] {
    return (this.st('SELECT * FROM arquivos WHERE projeto = ? ORDER BY descobertas DESC LIMIT ?').all(projeto, limite) as Record<string, unknown>[]).map(toFile);
  }

  /** Por arquivo: apontamentos, hotspots e cobertura. A base do risco combinado. */
  fileIndex(projeto: string): Map<string, { bugs: number; vulnerabilidades: number; smells: number; hotspots: number; graves: number; cobertura?: number }> {
    const out = new Map<string, { bugs: number; vulnerabilidades: number; smells: number; hotspots: number; graves: number; cobertura?: number }>();
    const de = (a: string) => {
      let x = out.get(a);
      if (!x) { x = { bugs: 0, vulnerabilidades: 0, smells: 0, hotspots: 0, graves: 0 }; out.set(a, x); }
      return x;
    };
    for (const r of this.st(`SELECT arquivo, tipo, SUM(CASE WHEN grav >= 4 THEN 1 ELSE 0 END) AS graves, COUNT(*) AS n FROM issues
        WHERE projeto = ? AND arquivo IS NOT NULL GROUP BY arquivo, tipo`).all(projeto) as { arquivo: string; tipo: SonarType; graves: number; n: number }[]) {
      const x = de(r.arquivo);
      if (r.tipo === 'BUG') x.bugs += Number(r.n); else if (r.tipo === 'VULNERABILITY') x.vulnerabilidades += Number(r.n); else x.smells += Number(r.n);
      x.graves += Number(r.graves);
    }
    for (const r of this.st('SELECT arquivo, COUNT(*) AS n FROM hotspots WHERE projeto = ? AND arquivo IS NOT NULL GROUP BY arquivo').all(projeto) as { arquivo: string; n: number }[]) {
      de(r.arquivo).hotspots += Number(r.n);
    }
    for (const r of this.st('SELECT arquivo, cobertura FROM arquivos WHERE projeto = ?').all(projeto) as { arquivo: string; cobertura: number | null }[]) {
      const x = de(r.arquivo);
      if (r.cobertura !== null) x.cobertura = Number(r.cobertura);
    }
    return out;
  }
}

function toProject(r: Record<string, unknown>): StoredProject {
  return {
    chave: String(r.chave),
    nome: String(r.nome),
    ...(opt(r.analise) ? { analise: String(r.analise) } : {}),
    ...(opt(r.versao) ? { versao: String(r.versao) } : {}),
    gate: (r.gate as QualityGate) ?? 'NONE',
    condicoes: JSON.parse(String(r.condicoes ?? '[]')),
    medidas: JSON.parse(String(r.medidas ?? '{}')),
    ...(opt(r.sincronizado) ? { sincronizado: String(r.sincronizado) } : {}),
    ...(opt(r.erro) ? { erro: String(r.erro) } : {}),
  };
}

function toIssue(r: Record<string, unknown>): SonarIssue {
  return {
    chave: String(r.chave),
    tipo: r.tipo as SonarType,
    severidade: r.severidade as SonarSeverity,
    regra: String(r.regra),
    mensagem: String(r.mensagem),
    ...(opt(r.arquivo) ? { arquivo: String(r.arquivo) } : {}),
    ...(opt(r.linha) ? { linha: Number(r.linha) } : {}),
    ...(opt(r.esforco) ? { esforco: String(r.esforco) } : {}),
    ...(opt(r.criado) ? { criado: String(r.criado) } : {}),
    tags: JSON.parse(String(r.tags ?? '[]')),
  };
}

function toFile(r: Record<string, unknown>): SonarFile {
  const f: SonarFile = { arquivo: String(r.arquivo) };
  if (opt(r.cobertura) !== undefined) f.cobertura = Number(r.cobertura);
  if (opt(r.descobertas) !== undefined) f.linhasDescobertas = Number(r.descobertas);
  if (opt(r.ncloc) !== undefined) f.ncloc = Number(r.ncloc);
  if (opt(r.bugs) !== undefined) f.bugs = Number(r.bugs);
  if (opt(r.vulns) !== undefined) f.vulnerabilidades = Number(r.vulns);
  if (opt(r.smells) !== undefined) f.smells = Number(r.smells);
  return f;
}
