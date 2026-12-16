// IPC e relógio dos agendamentos. Regras em src/core/schedule.ts.

import type { Config } from '../core/config.ts';
import { samePath } from '../core/library.ts';
import type { Store } from '../core/db.ts';
import type { Runner } from '../core/runner.ts';
import { Scheduler, ScheduleStore, type ScheduleInput } from '../core/schedule.ts';

export function scheduleModule(deps: {
  store: Store;
  runner: Runner;
  config: () => Config;
  /** Avisa a interface que a agenda mudou. */
  notify: () => void;
}) {
  const { store, runner } = deps;
  const schedules = new ScheduleStore(store.db);
  const scheduler = new Scheduler({
    store: schedules,
    createChat: (s, titulo) => {
      if (!store.getProject(s.projetoId)) throw new Error('O projeto do agendamento não existe mais.');
      const alvo = s.alvo;
      if (alvo.tipo !== 'direto') {
        const cfg = deps.config();
        const lista: { nome: string; origem?: string }[] = alvo.tipo === 'agente' ? cfg.agents : cfg.workflows;
        const existe = lista.some((i) => i.nome === alvo.nome && (!alvo.pasta || samePath(i.origem, alvo.pasta)));
        if (!existe) throw new Error(`${alvo.tipo === 'agente' ? 'O agente' : 'O workflow'} "${alvo.nome}" não está nas pastas de agentes.`);
      }
      const chat = store.createChat(s.projetoId, s.alvo, s.modelo);
      return store.updateChat(chat.id, { titulo });
    },
    submit: (chatId, texto) => runner.submit(chatId, texto),
    isRunning: (chatId) => runner.isRunning(chatId),
    paused: (chatId) => !!store.getPause(chatId),
    changed: deps.notify,
  });

  return {
    scheduler,
    handlers: {
      schedules: () => ({ lista: schedules.list(), ultimas: schedules.lastRuns() }),
      scheduleRuns: (id: string) => schedules.runs(String(id)),
      saveSchedule: (input: ScheduleInput, id?: string) => {
        if (!store.getProject(input?.projetoId)) throw new Error('Escolha o projeto onde o agente vai rodar.');
        const s = schedules.save(input, id || undefined, Date.now());
        deps.notify();
        return s;
      },
      deleteSchedule: (id: string) => {
        schedules.delete(String(id));
        deps.notify();
      },
      runSchedule: (id: string) => {
        const s = schedules.get(String(id));
        if (!s) throw new Error('Agendamento não encontrado.');
        return scheduler.fire(s, 'manual');
      },
    },
  };
}
