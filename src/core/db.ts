// Dados locais do AgentOps (nunca versionados): projetos, chats, mensagens, sessões dos CLIs e ajustes.
// SQLite pelo módulo nativo do Node (node:sqlite), que o Electron também traz.

import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { EngineName, PermissionLevel, SubagentActivity } from '../engine/types.ts';
import type { FileChange } from './changes.ts';
import type { Question } from './question.ts';
import type { Proposal } from './planner.ts';
import type { Agent, Workflow } from './config.ts';
import type { Vars } from './workflow.ts';
import type { AgentBrowser } from '../shared/browser.ts';
import type { AgentLogs } from '../shared/logs.ts';

export interface Project {
  id: string;
  nome: string;
  pasta: string;
  criadoEm: number;
}

/** `pasta`: pasta de agentes onde procurar primeiro (nomes podem se repetir entre pastas). */
export type ChatTarget =
  | { tipo: 'agente'; nome: string; pasta?: string }
  | { tipo: 'workflow'; nome: string; pasta?: string }
  | { tipo: 'direto'; motor: EngineName }
  | { tipo: 'planejar'; motor: EngineName };

export interface Chat {
  id: string;
  projetoId?: string;
  /** Pasta de agentes do agente, numa conversa aberta pela aba Agentes (sem projeto). */
  repoAgente?: string;
  titulo: string;
  alvo: ChatTarget;
  /** Modelo escolhido no chat (vale para agente chamado direto e para o modo direto). */
  modelo?: string;
  /** Esforço escolhido no chat. */
  esforco?: string;
  /** Conta (do motor do chat) escolhida para este chat; vazio = automática (padrão e troca por limite). */
  conta?: string;
  criadoEm: number;
  atualizadoEm: number;
  /** Começo da última mensagem, para a lista. */
  previa?: string;
  /** Fixada no topo da lista. */
  fixado?: boolean;
  aguardando?: boolean;
}

/** info: aviso do AgentOps na conversa (ex.: passo de workflow pulado). */
export type MessageRole = 'user' | 'assistant' | 'error' | 'info';

export interface ToolUse {
  name: string;
  detail?: string;
}

/** Tarefa da lista que o agente monta para o turno (TodoWrite do Claude Code). */
export interface TaskItem {
  texto: string;
  estado: 'pendente' | 'andamento' | 'feita';
  /** Forma "fazendo": o que aparece enquanto a tarefa está em andamento. */
  ativo?: string;
}

export interface Message {
  id: string;
  chatId: string;
  papel: MessageRole;
  /** Quem respondeu: nome do agente, ou o motor no modo direto. */
  autor?: string;
  motor?: EngineName;
  interrompido?: boolean;
  texto: string;
  /** Passo do workflow (1-based) e total, quando veio de um workflow. */
  passo?: number;
  totalPassos?: number;
  workflow?: string;
  modelo?: string;
  esforco?: string;
  /** Nível de permissão com que o turno rodou. */
  permissao?: PermissionLevel;
  ferramentas?: ToolUse[];
  subagentes?: SubagentActivity[];
  /** Última versão da lista de tarefas do agente neste turno. */
  tarefas?: TaskItem[];
  /** Respostas estruturadas que o passo devolveu (campo → valor). */
  respostas?: Record<string, string | number | boolean>;
  pergunta?: Question;
  proposta?: Proposal;
  respostaPara?: string;
  /** Tipo do aviso (papel 'info'): passo pulado, refazer a partir de um passo, troca de conta. */
  evento?: 'pulado' | 'refazer' | 'conta' | 'encerrado';
  /** Arquivos que o agente mexeu neste turno (pasta do projeto no Git). */
  arquivos?: FileChange[];
  /** Tokens do turno, como o CLI informou (contexto = entrada + cache lida + cache criada). */
  uso?: MessageUsage;
  criadoEm: number;
}

export interface MessageUsage {
  entrada?: number;
  saida?: number;
  cacheLida?: number;
  cacheCriada?: number;
  /** Ações (ferramentas) do agente principal no turno. */
  acoes?: number;
}

/** O que o agente leva para o turno além das instruções e do navegador. */
export interface AgentExtras {
  /** Ferramentas de logs, com o escopo de ambientes do agente. */
  logs?: Pick<AgentLogs, 'ambientes'>;
  /** Raiz da pasta de agentes onde fica a base de casos. */
  casos?: string;
  /** Teto de ações do agente principal no turno. */
  limite?: number;
  /** Pastas das skills do agente (e a pasta de skills da pasta dele), liberadas no CLI. */
  pastas?: string[];
  /** Claude in Chrome (`chrome: sim`). */
  chrome?: true;
}

/** Mensagem encontrada na busca: o chat e um trecho em volta do termo. */
export interface MessageHit extends Pick<Chat, 'projetoId' | 'alvo'> {
  chatId: string;
  titulo: string;
  trecho: string;
  criadoEm: number;
}

export interface SessionRow {
  sessionId: string;
  motor: EngineName;
  conta: string;
}

export interface Pause {
  mensagemId: string;
  pergunta: Question;
  sessao: Omit<SessionRow, 'sessionId'> & { sessionId?: string };
  pedido: string;
  prompt: string;
  autor: string;
  chave?: string;
  modelo?: string;
  esforco?: string;
  instrucoes?: string;
  permissao: PermissionLevel;
  /** Navegador embutido do agente que perguntou: a resposta retoma com o mesmo acesso. */
  navegador?: AgentBrowser;
  /** Ferramentas do AgentOps e teto de ações do agente que perguntou. */
  extras?: AgentExtras;
  workflow?: {
    definicao: Workflow;
    agentes: (Pick<Agent, 'nome' | 'motor' | 'modelo' | 'esforco' | 'instrucoes'> & { navegador?: AgentBrowser; extras?: AgentExtras })[];
    passo: number;
    vars: Vars;
    anterior?: { agente: string; saida: string };
  };
}

const CHAT_COLUMNS = `(
  id TEXT PRIMARY KEY,
  projeto_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  repo_agente TEXT,
  titulo TEXT NOT NULL,
  alvo TEXT NOT NULL,
  modelo TEXT,
  esforco TEXT,
  fixado INTEGER NOT NULL DEFAULT 0,
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL,
  CHECK ((projeto_id IS NOT NULL AND repo_agente IS NULL) OR
    (projeto_id IS NULL AND repo_agente IS NOT NULL AND json_extract(alvo, '$.tipo') IS 'agente'))
)`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, pasta TEXT NOT NULL, criado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats ${CHAT_COLUMNS};
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  papel TEXT NOT NULL,
  autor TEXT,
  texto TEXT NOT NULL,
  meta TEXT,
  criado_em INTEGER NOT NULL,
  seq INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, seq);
CREATE TABLE IF NOT EXISTS sessions (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  chave TEXT NOT NULL,
  motor TEXT NOT NULL,
  conta TEXT NOT NULL,
  session_id TEXT NOT NULL,
  atualizado_em INTEGER NOT NULL,
  PRIMARY KEY (chat_id, chave)
);
CREATE TABLE IF NOT EXISTS pausas (
  chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  dados TEXT NOT NULL
);
`;

type Row = Record<string, unknown>;

export class Store {
  readonly db: DatabaseSync;
  private seq = 0;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    // Bancos criados antes da coluna de esforço.
    const cols = (this.db.prepare('PRAGMA table_info(chats)').all() as Row[]).map((c) => String(c.name));
    if (!cols.includes('esforco')) this.db.exec('ALTER TABLE chats ADD COLUMN esforco TEXT');
    if (!cols.includes('fixado')) this.db.exec('ALTER TABLE chats ADD COLUMN fixado INTEGER NOT NULL DEFAULT 0');
    if (!cols.includes('repo_agente')) this.migrateChats();
    if (!(this.db.prepare('PRAGMA table_info(chats)').all() as Row[]).some((c) => c.name === 'conta')) this.db.exec('ALTER TABLE chats ADD COLUMN conta TEXT');
    this.db.exec(`CREATE INDEX IF NOT EXISTS chats_projeto ON chats(projeto_id, atualizado_em DESC);
      CREATE INDEX IF NOT EXISTS chats_repo_agente ON chats(repo_agente, atualizado_em DESC) WHERE repo_agente IS NOT NULL;`);
    const r = this.db.prepare('SELECT MAX(seq) AS s FROM messages').get() as Row | undefined;
    this.seq = Number(r?.s ?? 0);
  }

  close(): void {
    this.db.close();
  }

  private migrateChats(): void {
    // Filhos continuam referenciando `chats`. Desligar as FKs evita a cascata durante a troca da tabela.
    this.db.exec('PRAGMA foreign_keys = OFF; BEGIN;');
    try {
      const cols = 'id, projeto_id, titulo, alvo, modelo, esforco, fixado, criado_em, atualizado_em';
      this.db.exec(`CREATE TABLE chats_new ${CHAT_COLUMNS};
        INSERT INTO chats_new (${cols}) SELECT ${cols} FROM chats;
        DROP TABLE chats;
        ALTER TABLE chats_new RENAME TO chats;
        COMMIT;`);
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Ajustes ------------------------------------------------------------------

  getSetting<T>(key: string): T | undefined {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
    return r ? (JSON.parse(String(r.value)) as T) : undefined;
  }

  setSetting(key: string, value: unknown): void {
    if (value === undefined) {
      this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
      return;
    }
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  // Projetos -----------------------------------------------------------------

  listProjects(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY nome COLLATE NOCASE').all() as Row[]).map(toProject);
  }

  getProject(id: string): Project | undefined {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined;
    return r && toProject(r);
  }

  /** Projeto da pasta (a mesma pasta não vira dois projetos). */
  findProjectByFolder(pasta: string): Project | undefined {
    const norm = (x: string) => x.replace(/[\\/]+$/, '').toLowerCase();
    return this.listProjects().find((p) => norm(p.pasta) === norm(pasta));
  }

  addProject(nome: string, pasta: string): Project {
    const p: Project = { id: randomUUID(), nome: nome.trim() || pasta, pasta, criadoEm: Date.now() };
    this.db.prepare('INSERT INTO projects (id, nome, pasta, criado_em) VALUES (?, ?, ?, ?)').run(p.id, p.nome, p.pasta, p.criadoEm);
    return p;
  }

  renameProject(id: string, nome: string): void {
    this.db.prepare('UPDATE projects SET nome = ? WHERE id = ?').run(nome.trim(), id);
  }

  deleteProject(id: string): void {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }

  // Chats --------------------------------------------------------------------

  listChats(projetoId: string): Chat[] {
    return this.listChatsBy('projeto_id', projetoId);
  }

  listAgentChats(repoAgente: string): Chat[] {
    return this.listChatsBy('repo_agente', repoAgente);
  }

  private listChatsBy(col: 'projeto_id' | 'repo_agente', id: string): Chat[] {
    return (this.db.prepare(`SELECT c.*,
      (SELECT substr(m.texto, 1, 160) FROM messages m WHERE m.chat_id = c.id ORDER BY m.seq DESC LIMIT 1) AS previa,
      EXISTS(SELECT 1 FROM pausas p WHERE p.chat_id = c.id) AS aguardando
      FROM chats c WHERE c.${col} = ? ORDER BY c.atualizado_em DESC`).all(id) as Row[]).map(toChat);
  }

  getChat(id: string): Chat | undefined {
    const r = this.db.prepare('SELECT * FROM chats WHERE id = ?').get(id) as Row | undefined;
    return r && toChat(r);
  }

  createChat(projetoId: string, alvo: ChatTarget, modelo?: string): Chat {
    return this.insertChat({ projetoId, alvo, modelo });
  }

  createAgentChat(repoAgente: string, nome: string, modelo?: string, esforco?: string): Chat {
    return this.insertChat({ repoAgente, alvo: { tipo: 'agente', nome, pasta: repoAgente }, modelo, esforco });
  }

  /** Troca a chave das conversas de agente (o repositório antigo virou uma pasta de agentes). */
  moveAgentChats(de: string, para: string): void {
    this.db.prepare('UPDATE chats SET repo_agente = ? WHERE repo_agente = ?').run(para, de);
  }

  renameChatAgent(repoAgente: string, de: string, para: string): void {
    this.db.prepare(`UPDATE chats SET alvo = json_set(alvo, '$.nome', ?)
      WHERE repo_agente = ? AND json_extract(alvo, '$.nome') = ?`).run(para, repoAgente, de);
  }

  /**
   * Conta renomeada: os chats que fixaram o nome antigo passam a usar o novo. Chats de outro motor
   * ficam como estão. Chats de agente e workflow não guardam o motor: só entram com `semMotor`
   * (quem chama passa false quando o outro motor tem uma conta com o mesmo nome).
   */
  renameChatAccount(motor: EngineName, de: string, para: string, semMotor = true): void {
    this.db.prepare(`UPDATE chats SET conta = ?
      WHERE conta = ? AND (json_extract(alvo, '$.motor') = ? OR (? AND json_extract(alvo, '$.motor') IS NULL))`)
      .run(para, de, motor, semMotor ? 1 : 0);
  }

  private insertChat(fields: Pick<Chat, 'projetoId' | 'repoAgente' | 'alvo' | 'modelo' | 'esforco'>): Chat {
    const now = Date.now();
    const c: Chat = { ...fields, id: randomUUID(), titulo: 'Nova conversa', criadoEm: now, atualizadoEm: now };
    this.db.prepare('INSERT INTO chats (id, projeto_id, repo_agente, titulo, alvo, modelo, esforco, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(c.id, c.projetoId ?? null, c.repoAgente ?? null, c.titulo, JSON.stringify(c.alvo), c.modelo ?? null, c.esforco ?? null, now, now);
    return c;
  }

  updateChat(id: string, patch: Partial<Pick<Chat, 'titulo' | 'alvo' | 'modelo' | 'esforco' | 'conta' | 'fixado'>>): Chat {
    const c = this.getChat(id);
    if (!c) throw new Error('Chat não encontrado.');
    if (c.repoAgente && patch.alvo) throw new Error('Esta conversa pertence ao agente que a iniciou.');
    const next = { ...c, ...patch };
    this.db.prepare('UPDATE chats SET titulo = ?, alvo = ?, modelo = ?, esforco = ?, conta = ?, fixado = ? WHERE id = ?')
      .run(next.titulo.trim() || c.titulo, JSON.stringify(next.alvo), next.modelo || null, next.esforco || null, next.conta || null, next.fixado ? 1 : 0, id);
    next.titulo = next.titulo.trim() || c.titulo;
    return { ...next, modelo: next.modelo || undefined, esforco: next.esforco || undefined, conta: next.conta || undefined };
  }

  touchChat(id: string): void {
    this.db.prepare('UPDATE chats SET atualizado_em = ? WHERE id = ?').run(Date.now(), id);
  }

  deleteChat(id: string): void {
    this.db.prepare('DELETE FROM chats WHERE id = ?').run(id);
  }

  // Mensagens ----------------------------------------------------------------

  listMessages(chatId: string): Message[] {
    return (this.db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY seq').all(chatId) as Row[]).map(toMessage);
  }

  addMessage(m: Omit<Message, 'id' | 'criadoEm'>, pausa?: Omit<Pause, 'mensagemId'> | null): Message {
    const msg: Message = { ...m, id: randomUUID(), criadoEm: Date.now() };
    const { id, chatId, papel, autor, texto, criadoEm, ...meta } = msg;
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT INTO messages (id, chat_id, papel, autor, texto, meta, criado_em, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, chatId, papel, autor ?? null, texto, JSON.stringify(meta), criadoEm, ++this.seq);
      if (pausa) {
        this.db.prepare('INSERT INTO pausas (chat_id, dados) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET dados = excluded.dados')
          .run(chatId, JSON.stringify({ ...pausa, mensagemId: id }));
      } else if (pausa === null) this.clearPause(chatId);
      this.touchChat(chatId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return msg;
  }

  getPause(chatId: string): Pause | undefined {
    const r = this.db.prepare('SELECT dados FROM pausas WHERE chat_id = ?').get(chatId) as Row | undefined;
    return r && JSON.parse(String(r.dados)) as Pause;
  }

  clearPause(chatId: string): void {
    this.db.prepare('DELETE FROM pausas WHERE chat_id = ?').run(chatId);
  }

  /** Busca no texto das mensagens (a mais nova de cada chat primeiro). */
  searchMessages(termo: string, limite = 40, repoAgente?: string | string[]): MessageHit[] {
    const repos = repoAgente === undefined ? [] : Array.isArray(repoAgente) ? repoAgente : [repoAgente];
    const t = termo.trim();
    if (!t) return [];
    const like = `%${t.replace(/[!%_]/g, (c) => `!${c}`)}%`;
    const rows = this.db.prepare(`SELECT m.chat_id, m.texto, m.criado_em, c.projeto_id, c.alvo, c.titulo FROM messages m
      JOIN chats c ON c.id = m.chat_id
      WHERE m.papel IN ('user', 'assistant') AND m.texto LIKE ? ESCAPE '!'
        AND (c.projeto_id IS NOT NULL OR c.repo_agente IN (SELECT value FROM json_each(?)))
      ORDER BY m.seq DESC LIMIT ?`).all(like, JSON.stringify(repos), limite * 5) as Row[];
    const out: MessageHit[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      const chatId = String(r.chat_id);
      if (seen.has(chatId)) continue;
      seen.add(chatId);
      out.push({ chatId, ...chatLocation(r), titulo: String(r.titulo), trecho: snippet(String(r.texto), t), criadoEm: Number(r.criado_em) });
      if (out.length >= limite) break;
    }
    return out;
  }

  // Sessões dos CLIs ---------------------------------------------------------

  getSession(chatId: string, chave: string): SessionRow | undefined {
    const r = this.db.prepare('SELECT * FROM sessions WHERE chat_id = ? AND chave = ?').get(chatId, chave) as Row | undefined;
    return r && { sessionId: String(r.session_id), motor: r.motor as EngineName, conta: String(r.conta) };
  }

  setSession(chatId: string, chave: string, s: SessionRow): void {
    this.db.prepare(`INSERT INTO sessions (chat_id, chave, motor, conta, session_id, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(chat_id, chave) DO UPDATE SET motor = excluded.motor, conta = excluded.conta,
      session_id = excluded.session_id, atualizado_em = excluded.atualizado_em`)
      .run(chatId, chave, s.motor, s.conta, s.sessionId, Date.now());
  }

  clearSession(chatId: string, chave: string): void {
    this.db.prepare('DELETE FROM sessions WHERE chat_id = ? AND chave = ?').run(chatId, chave);
  }
}

/** Trecho de ~120 caracteres em volta do termo, numa linha só. */
export function snippet(texto: string, termo: string): string {
  const flat = texto.replace(/\s+/g, ' ').trim();
  const i = flat.toLowerCase().indexOf(termo.toLowerCase());
  if (i < 0) return flat.slice(0, 120);
  const ini = Math.max(0, i - 40);
  const fim = Math.min(flat.length, i + termo.length + 80);
  return `${ini > 0 ? '…' : ''}${flat.slice(ini, fim)}${fim < flat.length ? '…' : ''}`;
}

function toProject(r: Row): Project {
  return { id: String(r.id), nome: String(r.nome), pasta: String(r.pasta), criadoEm: Number(r.criado_em) };
}

function toChat(r: Row): Chat {
  return {
    id: String(r.id),
    ...chatLocation(r),
    ...(r.repo_agente ? { repoAgente: String(r.repo_agente) } : {}),
    titulo: String(r.titulo),
    modelo: r.modelo ? String(r.modelo) : undefined,
    esforco: r.esforco ? String(r.esforco) : undefined,
    conta: r.conta ? String(r.conta) : undefined,
    criadoEm: Number(r.criado_em),
    atualizadoEm: Number(r.atualizado_em),
    ...(Number(r.fixado) ? { fixado: true } : {}),
    ...(Number(r.aguardando) ? { aguardando: true } : {}),
    ...(r.previa ? { previa: String(r.previa).replace(/\s+/g, ' ').trim() } : {}),
  };
}

function chatLocation(r: Row): Pick<Chat, 'projetoId' | 'alvo'> {
  return { ...(r.projeto_id ? { projetoId: String(r.projeto_id) } : {}), alvo: JSON.parse(String(r.alvo)) as ChatTarget };
}

function toMessage(r: Row): Message {
  const meta = r.meta ? (JSON.parse(String(r.meta)) as Partial<Message>) : {};
  return {
    ...meta,
    id: String(r.id),
    chatId: String(r.chat_id),
    papel: r.papel as MessageRole,
    autor: r.autor ? String(r.autor) : undefined,
    texto: String(r.texto),
    criadoEm: Number(r.criado_em),
  };
}
