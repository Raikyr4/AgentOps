// Agendamentos: um agente, workflow ou motor que roda sozinho num projeto, em horários escolhidos.
//
// Regras:
// - Só roda com o AgentOps aberto. Cada execução abre uma conversa nova no projeto, como se o dev tivesse
//   mandado a mensagem; dá para abrir, acompanhar e continuar.
// - Horário perdido com o app fechado roda uma vez ao abrir (se "recuperar" estiver ligado), nunca a fila toda.
// - Se a execução anterior do mesmo agendamento ainda está rodando, a vez é pulada.
// - Os horários são do relógio local desta máquina.
// - Dados locais (SQLite), não vão para o repositório da equipe: horário é de quem usa a máquina.

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ChatTarget } from './db.ts';

import { nextRun, normalizeRule, type ScheduleRule } from '../shared/schedule-rule.ts';

export { describeRule, formatTime, nextRun, normalizeRule, parseTime } from '../shared/schedule-rule.ts';
export type { ScheduleRule, Weekday } from '../shared/schedule-rule.ts';

export type ScheduleTarget = Extract<ChatTarget, { tipo: 'agente' | 'workflow' | 'direto' }>;

export interface Schedule {
  id: string;
  nome: string;
  alvo: ScheduleTarget;
  projetoId: string;
  /** O pedido que vai na conversa, como se o dev tivesse digitado. */
  mensagem: string;
  regra: ScheduleRule;
  ativo: boolean;
  /** Rodar uma vez ao abrir o app se o horário passou com ele fechado. */
  recuperar: boolean;
  modelo?: string;
  proximaEm?: number;
  criadoEm: number;
  atualizadoEm: number;
}

export type RunStatus = 'rodando' | 'ok' | 'erro' | 'pulada';

export interface ScheduleRun {
  id: string;
  agendamentoId: string;
  chatId?: string;
  inicio: number;
  fim?: number;
  status: RunStatus;
  /** Manual ("Rodar agora") ou pelo relógio; "recuperada" quando o horário tinha passado com o app fechado. */
  origem: 'agenda' | 'manual' | 'recuperada';
  detalhe?: string;
}

export type ScheduleInput = Omit<Schedule, 'id' | 'proximaEm' | 'criadoEm' | 'atualizadoEm'>;

const MIN = 60_000;

// ---------------------------------------------------------------------------------- banco

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agendamentos (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  alvo TEXT NOT NULL,
  projeto_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  mensagem TEXT NOT NULL,
  regra TEXT NOT NULL,
  ativo INTEGER NOT NULL DEFAULT 1,
  recuperar INTEGER NOT NULL DEFAULT 1,
  modelo TEXT,
  proxima_em INTEGER,
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agendamento_execucoes (
  id TEXT PRIMARY KEY,
  agendamento_id TEXT NOT NULL REFERENCES agendamentos(id) ON DELETE CASCADE,
  chat_id TEXT,
  inicio INTEGER NOT NULL,
  fim INTEGER,
  status TEXT NOT NULL,
  origem TEXT NOT NULL,
  detalhe TEXT
);
CREATE INDEX IF NOT EXISTS agendamento_execucoes_ag ON agendamento_execucoes(agendamento_id, inicio DESC);
`;

type Row = Record<string, unknown>;

const toSchedule = (r: Row): Schedule => ({
  id: String(r.id),
  nome: String(r.nome),
  alvo: JSON.parse(String(r.alvo)) as ScheduleTarget,
  projetoId: String(r.projeto_id),
  mensagem: String(r.mensagem),
  regra: JSON.parse(String(r.regra)) as ScheduleRule,
  ativo: !!r.ativo,
  recuperar: !!r.recuperar,
  modelo: r.modelo ? String(r.modelo) : undefined,
  proximaEm: r.proxima_em == null ? undefined : Number(r.proxima_em),
  criadoEm: Number(r.criado_em),
  atualizadoEm: Number(r.atualizado_em),
});

const toRun = (r: Row): ScheduleRun => ({
  id: String(r.id),
  agendamentoId: String(r.agendamento_id),
  chatId: r.chat_id ? String(r.chat_id) : undefined,
  inicio: Number(r.inicio),
  fim: r.fim == null ? undefined : Number(r.fim),
  status: String(r.status) as RunStatus,
  origem: String(r.origem) as ScheduleRun['origem'],
  detalhe: r.detalhe ? String(r.detalhe) : undefined,
});

export class ScheduleStore {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(SCHEMA);
  }

  list(): Schedule[] {
    return (this.db.prepare('SELECT * FROM agendamentos ORDER BY nome COLLATE NOCASE').all() as Row[]).map(toSchedule);
  }

  get(id: string): Schedule | undefined {
    const r = this.db.prepare('SELECT * FROM agendamentos WHERE id = ?').get(id) as Row | undefined;
    return r && toSchedule(r);
  }

  save(input: ScheduleInput, id: string | undefined, now: number): Schedule {
    const nome = input.nome.trim();
    if (!nome) throw new Error('Dê um nome ao agendamento.');
    if (!input.mensagem.trim()) throw new Error('Escreva o pedido que o agente vai receber.');
    if (!input.alvo || !['agente', 'workflow', 'direto'].includes(input.alvo.tipo)) throw new Error('Escolha quem responde.');
    const regra = normalizeRule(input.regra);
    const atual = id ? this.get(id) : undefined;
    if (id && !atual) throw new Error('Agendamento não encontrado.');
    // Regra ou ativação mudou: recalcula a próxima a partir de agora (sem disparar o que "passou").
    const mudou = !atual || !atual.ativo || JSON.stringify(atual.regra) !== JSON.stringify(regra);
    const proxima = input.ativo ? (mudou ? nextRun(regra, now) : atual!.proximaEm ?? nextRun(regra, now)) : undefined;
    const novoId = id ?? randomUUID();
    this.db.prepare(`INSERT INTO agendamentos (id, nome, alvo, projeto_id, mensagem, regra, ativo, recuperar, modelo, proxima_em, criado_em, atualizado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, alvo = excluded.alvo, projeto_id = excluded.projeto_id, mensagem = excluded.mensagem,
        regra = excluded.regra, ativo = excluded.ativo, recuperar = excluded.recuperar, modelo = excluded.modelo,
        proxima_em = excluded.proxima_em, atualizado_em = excluded.atualizado_em`)
      .run(novoId, nome, JSON.stringify(input.alvo), input.projetoId, input.mensagem, JSON.stringify(regra), input.ativo ? 1 : 0,
        input.recuperar ? 1 : 0, input.modelo || null, proxima ?? null, atual?.criadoEm ?? now, now);
    return this.get(novoId)!;
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM agendamentos WHERE id = ?').run(id);
  }

  setNext(id: string, proximaEm: number | undefined): void {
    this.db.prepare('UPDATE agendamentos SET proxima_em = ? WHERE id = ?').run(proximaEm ?? null, id);
  }

  addRun(r: Omit<ScheduleRun, 'id'>): ScheduleRun {
    const id = randomUUID();
    this.db.prepare('INSERT INTO agendamento_execucoes (id, agendamento_id, chat_id, inicio, fim, status, origem, detalhe) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, r.agendamentoId, r.chatId ?? null, r.inicio, r.fim ?? null, r.status, r.origem, r.detalhe ?? null);
    // Guarda as 50 últimas de cada agendamento.
    this.db.prepare(`DELETE FROM agendamento_execucoes WHERE agendamento_id = ? AND id NOT IN
      (SELECT id FROM agendamento_execucoes WHERE agendamento_id = ? ORDER BY inicio DESC LIMIT 50)`).run(r.agendamentoId, r.agendamentoId);
    return { ...r, id };
  }

  finishRun(id: string, status: RunStatus, fim: number, detalhe?: string): void {
    this.db.prepare('UPDATE agendamento_execucoes SET status = ?, fim = ?, detalhe = COALESCE(?, detalhe) WHERE id = ?').run(status, fim, detalhe ?? null, id);
  }

  runs(agendamentoId: string, limite = 20): ScheduleRun[] {
    return (this.db.prepare('SELECT * FROM agendamento_execucoes WHERE agendamento_id = ? ORDER BY inicio DESC LIMIT ?').all(agendamentoId, limite) as Row[]).map(toRun);
  }

  lastRuns(): Record<string, ScheduleRun> {
    const rows = this.db.prepare(`SELECT e.* FROM agendamento_execucoes e
      JOIN (SELECT agendamento_id, MAX(inicio) AS m FROM agendamento_execucoes GROUP BY agendamento_id) u
      ON u.agendamento_id = e.agendamento_id AND u.m = e.inicio`).all() as Row[];
    return Object.fromEntries(rows.map((r) => [String(r.agendamento_id), toRun(r)]));
  }

  /** Execuções que ficaram "rodando" quando o app fechou. */
  interruptOpen(now: number): void {
    this.db.prepare(`UPDATE agendamento_execucoes SET status = 'erro', fim = ?, detalhe = 'O AgentOps fechou durante a execução.' WHERE status = 'rodando'`).run(now);
  }
}

// ---------------------------------------------------------------------------------- relógio

export interface SchedulerDeps {
  store: ScheduleStore;
  now?: () => number;
  /** Cria a conversa da execução no projeto (título com o nome e a hora). */
  createChat: (s: Schedule, titulo: string) => { id: string };
  /** Manda o pedido na conversa (não espera a resposta). */
  submit: (chatId: string, texto: string) => Promise<void>;
  isRunning: (chatId: string) => boolean;
  /** A conversa parou numa pergunta do agente (espera o dev responder). */
  paused?: (chatId: string) => boolean;
  /** Avisa a interface que a lista mudou. */
  changed?: () => void;
}

/** Tolerância para considerar o horário "na hora" (o relógio confere a cada 20 s). */
const ATRASO_NORMAL = 2 * MIN;

export class Scheduler {
  private timer?: ReturnType<typeof setInterval>;
  /** Execução aberta por conversa, para fechar quando o turno terminar. */
  private abertas = new Map<string, { runId: string; falhou: boolean }>();
  private now: () => number;
  private deps: SchedulerDeps;

  constructor(deps: SchedulerDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  start(intervaloMs = 20_000): void {
    this.deps.store.interruptOpen(this.now());
    this.tick();
    this.timer = setInterval(() => this.tick(), intervaloMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Confere os agendamentos vencidos. Público para os testes. */
  tick(): void {
    const agora = this.now();
    for (const s of this.deps.store.list()) {
      if (!s.ativo || s.proximaEm === undefined || s.proximaEm > agora) continue;
      const proxima = nextRun(s.regra, agora);
      this.deps.store.setNext(s.id, proxima);
      const atrasada = agora - s.proximaEm > ATRASO_NORMAL;
      if (atrasada && !s.recuperar) {
        this.deps.store.addRun({ agendamentoId: s.id, inicio: agora, fim: agora, status: 'pulada', origem: 'recuperada', detalhe: 'Horário perdido com o AgentOps fechado.' });
        continue;
      }
      this.fire(s, atrasada ? 'recuperada' : 'agenda');
    }
    this.deps.changed?.();
  }

  /** Dispara agora (botão "Rodar agora" ou relógio). */
  fire(s: Schedule, origem: ScheduleRun['origem']): ScheduleRun {
    const agora = this.now();
    const anterior = this.deps.store.runs(s.id, 1)[0];
    if (anterior?.status === 'rodando' && anterior.chatId && this.deps.isRunning(anterior.chatId)) {
      return this.deps.store.addRun({ agendamentoId: s.id, inicio: agora, fim: agora, status: 'pulada', origem, detalhe: 'A execução anterior ainda estava rodando.' });
    }
    const quando = new Date(agora).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    let chatId: string | undefined;
    try {
      chatId = this.deps.createChat(s, `${s.nome} · ${quando}`).id;
    } catch (err) {
      return this.deps.store.addRun({ agendamentoId: s.id, inicio: agora, fim: agora, status: 'erro', origem, detalhe: (err as Error).message });
    }
    const run = this.deps.store.addRun({ agendamentoId: s.id, chatId, inicio: agora, status: 'rodando', origem });
    this.abertas.set(chatId, { runId: run.id, falhou: false });
    void this.deps.submit(chatId, s.mensagem).catch((err) => {
      this.abertas.delete(chatId!);
      this.deps.store.finishRun(run.id, 'erro', this.now(), (err as Error).message);
      this.deps.changed?.();
    });
    this.deps.changed?.();
    return run;
  }

  /** Eventos das conversas: fecha a execução quando o turno termina (erro se houve mensagem de erro). */
  onEvent(ev: { tipo: string; chatId: string; mensagem?: { papel: string; texto?: string } }): void {
    const aberta = this.abertas.get(ev.chatId);
    if (!aberta) return;
    if (ev.tipo === 'mensagem' && ev.mensagem?.papel === 'error') aberta.falhou = true;
    if (ev.tipo !== 'fim') return;
    this.abertas.delete(ev.chatId);
    const pergunta = !aberta.falhou && this.deps.paused?.(ev.chatId);
    this.deps.store.finishRun(aberta.runId, aberta.falhou ? 'erro' : 'ok', this.now(), pergunta ? 'Parou numa pergunta: responda na conversa.' : undefined);
    this.deps.changed?.();
  }
}
