import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describeRule, nextRun, normalizeRule, Scheduler, ScheduleStore, type ScheduleInput } from '../src/core/schedule.ts';

// Datas locais: o agendamento segue o relógio da máquina.
const local = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
// 2026-12-14 é uma segunda-feira.
const SEG = (h: number, mi = 0) => local(2026, 12, 14, h, mi);

test('horários fixos: mesmo dia, dia seguinte e só dias úteis', () => {
  const r = { tipo: 'horarios' as const, horarios: ['14:00', '09:00'], dias: [] };
  assert.equal(nextRun(r, SEG(8)), SEG(9));
  assert.equal(nextRun(r, SEG(9)), SEG(14), 'estritamente depois');
  assert.equal(nextRun(r, SEG(15)), local(2026, 12, 15, 9));
  // Sexta 18/12 depois das 9: próximo dia útil é segunda 21/12.
  const uteis = { tipo: 'horarios' as const, horarios: ['09:00'], dias: [1, 2, 3, 4, 5] as const };
  assert.equal(nextRun({ ...uteis, dias: [...uteis.dias] }, local(2026, 12, 18, 10)), local(2026, 12, 21, 9));
});

test('intervalo com faixa do dia', () => {
  const r = { tipo: 'intervalo' as const, minutos: 120, dias: [], de: '08:00', ate: '18:00' };
  assert.equal(nextRun(r, SEG(7)), SEG(8));
  assert.equal(nextRun(r, SEG(8, 1)), SEG(10));
  assert.equal(nextRun(r, SEG(18)), local(2026, 12, 15, 8), 'depois da faixa, amanhã cedo');
  assert.equal(nextRun({ tipo: 'intervalo', minutos: 30, dias: [] }, SEG(23, 45)), local(2026, 12, 15, 0));
});

test('regra: normaliza, recusa o inválido e descreve em português', () => {
  assert.deepEqual(normalizeRule({ tipo: 'horarios', horarios: ['9:00', '09:00', '13:30'], dias: [5, 1, 1] }), { tipo: 'horarios', horarios: ['09:00', '13:30'], dias: [1, 5] });
  assert.throws(() => normalizeRule({ tipo: 'horarios', horarios: ['25:00'], dias: [] }), /Horário inválido/);
  assert.throws(() => normalizeRule({ tipo: 'horarios', horarios: [], dias: [] }), /pelo menos um/);
  assert.throws(() => normalizeRule({ tipo: 'intervalo', minutos: 2, dias: [] }), /5 minutos/);
  assert.throws(() => normalizeRule({ tipo: 'intervalo', minutos: 60, dias: [], de: '18:00', ate: '08:00' }), /depois do começo/);
  assert.equal(describeRule({ tipo: 'horarios', horarios: ['09:00', '14:00'], dias: [1, 2, 3, 4, 5] }), 'seg a sex às 09:00 e 14:00');
  assert.equal(describeRule({ tipo: 'intervalo', minutos: 120, dias: [], de: '08:00', ate: '18:00' }), 'a cada 2 h, das 08:00 às 18:00, todo dia');
  assert.equal(describeRule({ tipo: 'horarios', horarios: ['07:30'], dias: [3] }), 'toda quarta às 07:30');
});

function setup(now: { t: number }) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON; CREATE TABLE projects (id TEXT PRIMARY KEY); INSERT INTO projects VALUES (\'p1\');');
  const store = new ScheduleStore(db);
  const chats: { id: string; titulo: string }[] = [];
  const enviados: string[] = [];
  const rodando = new Set<string>();
  const sched = new Scheduler({
    store,
    now: () => now.t,
    createChat: (_s, titulo) => { const c = { id: `c${chats.length + 1}`, titulo }; chats.push(c); return c; },
    submit: async (chatId, texto) => { enviados.push(`${chatId}:${texto}`); rodando.add(chatId); },
    isRunning: (id) => rodando.has(id),
  });
  const input: ScheduleInput = {
    nome: 'Caça diária', alvo: { tipo: 'agente', nome: 'cacador' }, projetoId: 'p1', mensagem: 'Analise os erros novos.',
    regra: { tipo: 'horarios', horarios: ['09:00'], dias: [] }, ativo: true, recuperar: true,
  };
  return { store, sched, chats, enviados, rodando, input };
}

test('relógio: dispara na hora, abre conversa, fecha a execução no fim do turno', () => {
  const now = { t: SEG(8) };
  const { store, sched, chats, enviados, rodando, input } = setup(now);
  const s = store.save(input, undefined, now.t);
  assert.equal(s.proximaEm, SEG(9));
  sched.tick();
  assert.equal(chats.length, 0, 'antes da hora nada roda');
  now.t = SEG(9, 0) + 20_000;
  sched.tick();
  assert.equal(chats.length, 1);
  assert.match(chats[0]!.titulo, /^Caça diária · /);
  assert.deepEqual(enviados, ['c1:Analise os erros novos.']);
  assert.equal(store.get(s.id)!.proximaEm, local(2026, 12, 15, 9));
  assert.equal(store.runs(s.id)[0]!.status, 'rodando');
  rodando.delete('c1');
  sched.onEvent({ tipo: 'mensagem', chatId: 'c1', mensagem: { papel: 'error' } });
  sched.onEvent({ tipo: 'fim', chatId: 'c1' });
  assert.equal(store.runs(s.id)[0]!.status, 'erro');
});

test('relógio: horário perdido com o app fechado roda uma vez só; sem recuperar, fica como pulada', () => {
  const now = { t: SEG(8) };
  const { store, sched, chats, input } = setup(now);
  const a = store.save(input, undefined, now.t);
  const b = store.save({ ...input, nome: 'Sem recuperar', recuperar: false }, undefined, now.t);
  // App fechado por três dias.
  now.t = local(2026, 12, 17, 12);
  sched.tick();
  assert.equal(chats.length, 1, 'um disparo, não três');
  assert.equal(store.runs(a.id)[0]!.origem, 'recuperada');
  assert.equal(store.runs(b.id)[0]!.status, 'pulada');
  assert.equal(store.get(a.id)!.proximaEm, local(2026, 12, 18, 9));
  sched.tick();
  assert.equal(chats.length, 1);
});

test('relógio: pula a vez se a execução anterior ainda roda; desligado não roda', () => {
  const now = { t: SEG(8) };
  const { store, sched, chats, input } = setup(now);
  const s = store.save({ ...input, regra: { tipo: 'intervalo', minutos: 30, dias: [] } }, undefined, now.t);
  now.t = SEG(8, 30) + 1000;
  sched.tick();
  now.t = SEG(9) + 1000;
  sched.tick();
  assert.equal(chats.length, 1);
  assert.equal(store.runs(s.id)[0]!.status, 'pulada');
  store.save({ ...input, ativo: false }, s.id, now.t);
  assert.equal(store.get(s.id)!.proximaEm, undefined);
  now.t = SEG(12);
  sched.tick();
  assert.equal(chats.length, 1);
});
