import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/db.ts';
import { extractQuestion } from '../src/core/question.ts';
import { Runner, buildInstructions } from '../src/core/runner.ts';
import type { RunEvent, RunnerDeps } from '../src/core/runner.ts';
import type { Config } from '../src/core/config.ts';
import type { EngineEvent, RunOptions } from '../src/engine/types.ts';

const pasta = mkdtempSync(join(tmpdir(), 'agentops-proj-'));

const question = 'Preciso do ambiente.\n\n```pergunta\n{"pergunta":"Qual ambiente?","opcoes":["Teste","Homologação"]}\n```';

test('lê pergunta final e mantém bloco inválido ou fora do fim como texto', () => {
  assert.deepEqual(extractQuestion(question), { texto: 'Preciso do ambiente.', pergunta: { pergunta: 'Qual ambiente?', opcoes: ['Teste', 'Homologação'] } });
  assert.deepEqual(extractQuestion(question + '\nMais texto'), { texto: question + '\nMais texto' });
  const invalida = '```pergunta\n{"pergunta":"", "opcoes":[42]}\n```';
  assert.deepEqual(extractQuestion(invalida), { texto: invalida });
});

const config: Config = {
  agents: [
    { nome: 'backend', motor: 'claude', modelo: 'opus', skills: ['api'], instrucoes: 'Cuide da API.', arquivo: 'agents/backend.md' },
    { nome: 'qa', motor: 'codex', modelo: 'gpt-5', skills: [], instrucoes: 'Teste.', arquivo: 'agents/qa.md' },
    { nome: 'cacador', motor: 'claude', skills: [], logs: { modo: 'erros' }, instrucoes: 'Ache bugs.', arquivo: 'agents/cacador.md' },
  ],
  skills: [{ nome: 'api', descricao: 'REST', conteudo: 'Use JSON.', pasta: '/skills/api', arquivo: 'skills/api/SKILL.md' }],
  workflows: [
    { nome: 'corrigir', passos: [{ agente: 'backend' }, { agente: 'qa', modelo: 'sonnet' }], arquivo: 'workflows/corrigir.yaml' },
    { nome: 'caca', passos: [{ agente: 'cacador' }, { agente: 'qa' }], arquivo: 'workflows/caca.yaml' },
  ],
  problemas: [],
};

function setup(script: (opts: RunOptions, n: number) => EngineEvent[], extra: Partial<RunnerDeps> = {}) {
  const store = new Store(':memory:');
  const calls: RunOptions[] = [];
  const events: RunEvent[] = [];
  const runner = new Runner({
    store,
    agentChatDir: (chat) => {
      const dir = join(pasta, 'agent-chats', chat.id);
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    config: () => config,
    accountDir: async (m) => (m === 'claude' ? '/contas/c1' : undefined),
    emit: (e) => events.push(e),
    runTurn: async function* (opts) {
      calls.push(opts);
      for (const e of script(opts, calls.length)) yield e;
    },
    ...extra,
  });
  const proj = store.addProject('api', pasta);
  return { store, runner, calls, events, proj };
}

test('atividade de subagente é atualizada ao vivo e preservada no histórico do chat', async () => {
  const activity = { id: 'child', motor: 'codex', nome: 'Subagente Codex', tarefa: 'Revisar diff', status: 'running' } as const;
  const { store, runner, events, proj } = setup(() => [
    { type: 'subagent', activity },
    { type: 'subagent', activity: { id: 'child', motor: 'codex', status: 'completed' } },
    { type: 'done', text: 'Pronto' },
  ]);
  try {
    const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'codex' });
    await runner.send(chat.id, 'Pedido');
    const completed = { ...activity, status: 'completed' };
    assert.deepEqual(events.filter((ev) => ev.tipo === 'subagente').map((ev) => [ev.indice, ev.atividade]), [[0, activity], [0, completed]]);
    assert.deepEqual(store.listMessages(chat.id).at(-1)?.subagentes, [completed]);
    assert.equal(store.listMessages(chat.id).at(-1)?.motor, 'codex');
    assert.equal(runner.liveState(chat.id), undefined);
  } finally {
    store.close();
  }
});

test('modo direto mantém um bloco pergunta como texto do CLI', async () => {
  const { store, runner, calls, proj } = setup(() => [{ type: 'done', text: question }]);
  const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'claude' });
  await runner.send(chat.id, 'Pedido');
  assert.equal(calls[0]?.instructions, undefined);
  assert.equal(store.listMessages(chat.id).at(-1)?.texto, question);
  assert.equal(store.getPause(chat.id), undefined);
  store.close();
});

for (const motor of ['claude', 'codex'] as const) {
  test(`workflow de ${motor} retoma a conta e a definição gravadas após reabrir o banco`, async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'agentops-pausa-')), 'agentops.db');
    const calls: RunOptions[] = [];
    let conta = '/primeira';
    const cfg = structuredClone(config);
    cfg.agents[0]!.motor = motor;
    const original = cfg.workflows[0]!;
    const deps = {
      config: () => cfg,
      accountDir: async () => conta,
      emit: () => {},
      runTurn: async function* (opts: RunOptions): AsyncGenerator<EngineEvent> {
        calls.push(opts);
        if (calls.length === 1) yield { type: 'done', sessionId: 'pausada', text: question };
        else yield { type: 'done', text: calls.length === 2 ? 'Ambiente definido.' : 'Segundo passo concluído.' };
      },
    };
    let store = new Store(path);
    const project = store.addProject('Projeto', pasta);
    const chat = store.createChat(project.id, { tipo: 'workflow', nome: original.nome });
    await new Runner({ ...deps, store }).send(chat.id, 'Pedido original');
    assert.equal(calls.length, 1);
    assert.equal(store.listChats(project.id)[0]?.aguardando, true);
    assert.equal(store.getPause(chat.id)?.workflow?.passo, 1);
    store.close();

    store = new Store(path);
    try {
      conta = '/segunda';
      cfg.workflows = [{ ...original, passos: [{ agente: 'backend' }] }];
      cfg.agents = [];
      await new Runner({ ...deps, store }).send(chat.id, 'Teste');
      assert.equal(calls.length, 3);
      assert.equal(calls[1]?.sessionId, 'pausada');
      assert.equal(calls[1]?.accountDir, '/primeira');
      assert.equal(calls[1]?.engine, motor);
      assert.equal(calls[1]?.prompt, 'Teste');
      assert.equal(calls[2]?.accountDir, '/segunda');
      assert.match(calls[2]!.prompt, /Pedido original[\s\S]*Ambiente definido/);
      assert.equal(store.getPause(chat.id), undefined);
      assert.equal(store.listChats(project.id)[0]?.aguardando, undefined);
    } finally {
      store.close();
    }
  });
}

test('pergunta tem precedência sobre respostas e sessão perdida usa pergunta e resposta no novo turno', async () => {
  const cfg = structuredClone(config);
  cfg.workflows[0]!.passos[0]!.respostas = [{ nome: 'status', tipo: 'texto' }];
  cfg.workflows[0]!.passos[1]!.recebe = ['respostas'];
  const store = new Store(':memory:');
  const chat = store.createChat(store.addProject('QA', pasta).id, { tipo: 'workflow', nome: 'corrigir' });
  const calls: RunOptions[] = [];
  const runner = new Runner({
    store, config: () => cfg, accountDir: async () => '/conta', emit: () => {},
    runTurn: async function* (opts) {
      calls.push(opts);
      if (calls.length === 1) yield { type: 'done', sessionId: 'antiga', text: question + '\n```json\n{"status":"provisório"}\n```' };
      else if (opts.sessionId) yield { type: 'error', message: 'No conversation found' };
      else if (calls.length === 3) yield { type: 'done', text: '```json\n{"status":"final"}\n```' };
      else yield { type: 'done', text: 'OK' };
    },
  });
  await runner.send(chat.id, 'Pedido singular');
  assert.equal(store.listMessages(chat.id).at(-1)?.respostas, undefined);
  await runner.send(chat.id, 'Ambiente B');
  assert.equal(calls.length, 4);
  assert.equal(calls[2]?.sessionId, undefined);
  assert.equal(calls[2]?.accountDir, '/conta');
  assert.match(calls[2]!.prompt, /Pedido singular[\s\S]*Qual ambiente\?[\s\S]*Ambiente B/);
  assert.match(calls[3]!.prompt, /status: final/);
  store.close();
});

test('encerrar e refazer descartam a pausa e preservam o pedido original para refazer', async () => {
  const { store, runner, calls, proj } = setup((_opts, n) => n === 1 || n === 2 ? [
    { type: 'done', sessionId: 'pausa', text: question },
  ] : [{ type: 'done', text: 'OK' }]);
  const chat = store.createChat(proj.id, { tipo: 'workflow', nome: 'corrigir' });
  await runner.send(chat.id, 'Primeiro pedido');
  runner.discardPause(chat.id);
  assert.equal(store.getPause(chat.id), undefined);
  await runner.send(chat.id, 'Outro pedido');
  await runner.rerun(chat.id, 1);
  assert.equal(calls[2]?.prompt, 'Outro pedido');
  assert.equal(calls[2]?.sessionId, undefined);
  assert.equal(store.getPause(chat.id), undefined);
  store.close();
});

test('agente direto: modelo do chat, instruções com skills, sessão guardada e retomada', async () => {
  const { store, runner, calls, proj } = setup((_o, n) => [
    { type: 'session', sessionId: 's1' },
    { type: 'text', text: `resposta ${n}` },
    { type: 'done', sessionId: 's1', text: `resposta ${n}` },
  ]);
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' }, 'sonnet');
  await runner.send(chat.id, 'oi');
  await runner.send(chat.id, 'e aí?');

  assert.equal(calls[0]!.engine, 'claude');
  assert.equal(calls[0]!.model, 'sonnet');
  assert.equal(calls[0]!.cwd, pasta);
  assert.equal(calls[0]!.accountDir, '/contas/c1');
  assert.match(calls[0]!.instructions!, /Cuide da API[\s\S]*Skill: api[\s\S]*Use JSON/);
  assert.equal(calls[0]!.sessionId, undefined);
  assert.equal(calls[1]!.sessionId, 's1');

  const msgs = store.listMessages(chat.id);
  assert.deepEqual(msgs.map((m) => [m.papel, m.texto]), [['user', 'oi'], ['assistant', 'resposta 1'], ['user', 'e aí?'], ['assistant', 'resposta 2']]);
  assert.equal(store.getChat(chat.id)!.titulo, 'oi');
});

test('agente sem modelo no chat usa o do agente', async () => {
  const { store, runner, calls, proj } = setup(() => [{ type: 'done', text: 'ok' }]);
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  await runner.send(chat.id, 'oi');
  assert.equal(calls[0]!.model, 'opus');
});

test('conversas sem projeto têm histórico, pasta e sessão próprios', async () => {
  const { store, runner, calls, proj } = setup((_opts, n) => [{ type: 'done', sessionId: `s${n}`, text: 'ok' }]);
  const normal = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  const chat = store.createAgentChat('equipe', 'backend', 'sonnet', 'high');
  const outra = store.createAgentChat('equipe', 'backend');
  store.createAgentChat('outra-equipe', 'backend');

  await runner.send(chat.id, 'pedido exclusivo');
  await runner.send(outra.id, 'outra conversa');
  await runner.send(chat.id, 'continue');

  assert.equal(chat.projetoId, undefined);
  assert.deepEqual(store.listChats(proj.id).map((c) => c.id), [normal.id]);
  assert.deepEqual(new Set(store.listAgentChats('equipe').map((c) => c.id)), new Set([chat.id, outra.id]));
  assert.equal(calls[0]!.cwd, join(pasta, 'agent-chats', chat.id));
  assert.notEqual(calls[1]!.cwd, calls[0]!.cwd);
  assert.equal(calls[2]!.cwd, calls[0]!.cwd);
  assert.equal(calls[0]!.model, 'sonnet');
  assert.equal(calls[0]!.effort, 'high');
  assert.equal(calls[1]!.sessionId, undefined);
  assert.equal(calls[2]!.sessionId, 's1');
  assert.equal(store.searchMessages('exclusivo', 40, 'equipe')[0]?.chatId, chat.id);
  assert.deepEqual(store.searchMessages('exclusivo', 40, 'outra-equipe'), []);
  assert.throws(() => store.updateChat(chat.id, { alvo: { tipo: 'agente', nome: 'qa' } }), /pertence ao agente/);
  store.renameChatAgent('equipe', 'backend', 'backend-novo');
  assert.deepEqual(store.getChat(chat.id)?.alvo, { tipo: 'agente', nome: 'backend-novo', pasta: 'equipe' });
  assert.equal(store.getSession(chat.id, 'agente')?.sessionId, 's3');
  store.deleteProject(proj.id);
  assert.equal(store.getChat(normal.id), undefined);
  assert.equal(store.listMessages(chat.id).length, 4);
  store.deleteChat(chat.id);
  assert.deepEqual(store.listMessages(chat.id), []);
  assert.equal(store.getSession(chat.id, 'agente'), undefined);
  store.close();
});

test('workflow: sequencial, override do passo e saída do anterior no prompt', async () => {
  const { store, runner, calls, proj } = setup((o) => [{ type: 'done', text: `feito por ${o.engine}` }]);
  const chat = store.createChat(proj.id, { tipo: 'workflow', nome: 'corrigir' });
  await runner.send(chat.id, 'corrija o bug 42');

  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.model, 'opus');
  assert.equal(calls[0]!.prompt, 'corrija o bug 42');
  assert.equal(calls[1]!.engine, 'codex');
  assert.equal(calls[1]!.model, 'sonnet');
  assert.equal(calls[1]!.prompt, '## Pedido original\ncorrija o bug 42\n\n## Saída do passo anterior (agente backend)\nfeito por claude');
  assert.ok(calls.every((c) => c.sessionId === undefined));
  const msgs = store.listMessages(chat.id).filter((m) => m.papel === 'assistant');
  assert.deepEqual(msgs.map((m) => [m.autor, m.passo, m.totalPassos]), [['backend', 1, 2], ['qa', 2, 2]]);
});

test('workflow para no passo com erro', async () => {
  const { store, runner, calls, proj } = setup(() => [{ type: 'error', message: 'Limite de uso atingido' }]);
  const chat = store.createChat(proj.id, { tipo: 'workflow', nome: 'corrigir' });
  await runner.send(chat.id, 'x');
  assert.equal(calls.length, 1);
  const last = store.listMessages(chat.id).at(-1)!;
  assert.equal(last.papel, 'error');
  assert.equal(last.texto, 'Limite de uso atingido');
});

test('sessão perdida no CLI: recomeça uma vez sem sessão', async () => {
  const { store, runner, calls, proj } = setup((o) =>
    o.sessionId ? [{ type: 'error', message: 'No conversation found with session ID: s-old' }] : [{ type: 'done', sessionId: 's-new', text: 'ok' }]);
  const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'claude' });
  store.setSession(chat.id, 'direto:claude', { sessionId: 's-old', motor: 'claude', conta: '/contas/c1' });
  await runner.send(chat.id, 'oi');
  assert.deepEqual(calls.map((c) => c.sessionId), ['s-old', undefined]);
  assert.equal(store.getSession(chat.id, 'direto:claude')!.sessionId, 's-new');
});

test('trocar de conta começa sessão nova', async () => {
  const { store, runner, calls, proj } = setup(() => [{ type: 'done', sessionId: 's2', text: 'ok' }]);
  const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'claude' });
  store.setSession(chat.id, 'direto:claude', { sessionId: 's1', motor: 'claude', conta: '/contas/outra' });
  await runner.send(chat.id, 'oi');
  assert.equal(calls[0]!.sessionId, undefined);
});

test('cancelar guarda o texto parcial', async () => {
  const { store, runner, proj, events } = setup(() => []);
  const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'codex' });
  // runTurn que espera o cancelamento
  (runner as any).deps.runTurn = async function* (o: RunOptions) {
    yield { type: 'text', text: 'meio' } as EngineEvent;
    await new Promise((r) => o.signal!.addEventListener('abort', r));
    yield { type: 'error', message: 'Execução cancelada.' } as EngineEvent;
  };
  const p = runner.send(chat.id, 'oi');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(runner.isRunning(chat.id));
  runner.cancel(chat.id);
  await p;
  assert.match(store.listMessages(chat.id).at(-1)!.texto, /meio[\s\S]*interrompido/);
  assert.equal(events.at(-1)!.tipo, 'fim');
});

test('buildInstructions sem skills devolve só as instruções', () => {
  assert.equal(buildInstructions({ nome: 'x', instrucoes: ' oi ', skills: [] }, []), 'oi');
});

test('troca de conta: aviso no chat e sessão nova na outra conta', async () => {
  const store = new Store(':memory:');
  const calls: RunOptions[] = [];
  let conta: string | { dir?: string; aviso?: string } = '/c1';
  const runner = new Runner({
    store,
    config: () => config,
    accountDir: async () => conta,
    emit: () => {},
    runTurn: async function* (opts) {
      calls.push(opts);
      yield { type: 'done', sessionId: `s${calls.length}`, text: 'ok' } as EngineEvent;
    },
  });
  const proj = store.addProject('api', pasta);
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  await runner.send(chat.id, 'oi');
  conta = { dir: '/c2', aviso: 'Conta c1 no limite.' };
  await runner.send(chat.id, 'de novo');
  assert.equal(calls[1]!.accountDir, '/c2');
  assert.equal(calls[1]!.sessionId, undefined);
  const info = store.listMessages(chat.id).find((m) => m.papel === 'info');
  assert.match(info!.texto, /Conta c1 no limite\. O CLI começa uma sessão nova/);
});

test('workflow: refazer a partir do passo 2 reaproveita a saída do passo 1', async () => {
  const { store, runner, calls, proj } = setup((o, n) => [{ type: 'done', text: `saida ${n} ${o.engine}` }]);
  const chat = store.createChat(proj.id, { tipo: 'workflow', nome: 'corrigir' });
  await runner.send(chat.id, 'corrija o bug 42');
  assert.equal(calls.length, 2);
  await runner.rerun(chat.id, 2);
  assert.equal(calls.length, 3);
  assert.equal(calls[2]!.engine, 'codex');
  assert.match(calls[2]!.prompt, /corrija o bug 42[\s\S]*saida 1 claude/);
  const msgs = store.listMessages(chat.id);
  assert.equal(msgs.filter((m) => m.papel === 'user').length, 1);
  assert.ok(msgs.some((m) => m.evento === 'refazer' && m.passo === 2));
});

test('busca nas mensagens: um resultado por chat, com trecho, e % literal', () => {
  const store = new Store(':memory:');
  const proj = store.addProject('api', pasta);
  const a = store.createChat(proj.id, { tipo: 'direto', motor: 'claude' });
  const b = store.createChat(proj.id, { tipo: 'direto', motor: 'codex' });
  store.addMessage({ chatId: a.id, papel: 'user', texto: 'corrija o endpoint de pagamentos' });
  store.addMessage({ chatId: a.id, papel: 'assistant', texto: 'O endpoint de Pagamentos agora valida 100% dos campos.' });
  store.addMessage({ chatId: b.id, papel: 'user', texto: 'outra coisa' });
  const hits = store.searchMessages('pagamentos');
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.chatId, a.id);
  assert.match(hits[0]!.trecho, /Pagamentos agora/);
  assert.equal(store.searchMessages('100%').length, 1);
  assert.equal(store.searchMessages('0%d').length, 0);
});

test('ao vivo: inicio sai antes da conta, ação do Claude é atualizada e o estado vivo some no fim', async () => {
  const { store, runner, proj, events } = setup(() => []);
  const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'claude' });
  let vivo: ReturnType<Runner['liveState']>;
  (runner as any).deps.accountDir = async () => {
    assert.ok(events.some((e) => e.tipo === 'inicio'));
    return '';
  };
  (runner as any).deps.runTurn = async function* () {
    yield { type: 'tool', id: 't1', name: 'Write' } as EngineEvent;
    yield { type: 'text', text: 'ok' } as EngineEvent;
    yield { type: 'tool', id: 't1', name: 'Write', input: { file_path: 'a.ts' } } as EngineEvent;
    vivo = runner.liveState(chat.id);
    yield { type: 'done', text: 'ok' } as EngineEvent;
  };
  await runner.send(chat.id, 'oi');
  assert.deepEqual(vivo!.ferramentas, [{ name: 'Write', detail: 'a.ts' }]);
  assert.equal(vivo!.texto, 'ok');
  assert.equal(events.filter((e) => e.tipo === 'ferramenta').length, 2);
  assert.equal(runner.liveState(chat.id), undefined);
});

/** Runner cujo turno espera `liberar()`: dá para mandar mensagens com ele rodando. */
function setupLento() {
  const store = new Store(':memory:');
  const prompts: string[] = [];
  const entregues: string[] = [];
  let liberar!: () => void;
  const runner = new Runner({
    store, config: () => config, accountDir: async () => undefined, emit: () => {},
    runTurn: async function* (opts) {
      prompts.push(opts.prompt);
      const gate = new Promise<void>((r) => { liberar = r; });
      opts.steer?.((t) => { entregues.push(t); return true; });
      await gate;
      opts.steer?.(undefined);
      yield { type: 'done', text: `resposta a ${opts.prompt}` };
    },
  });
  const proj = store.addProject('api', pasta);
  const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'claude' });
  const esperaTurno = async () => { for (let i = 0; i < 50 && !runner.queue(chat.id).agora; i++) await new Promise((r) => setTimeout(r, 2)); };
  return { store, runner, chat, prompts, entregues, liberar: () => liberar(), esperaTurno };
}

test('fila: mensagem enviada com a conversa rodando sai quando o turno acaba', async () => {
  const { store, runner, chat, prompts, liberar, esperaTurno } = setupLento();
  const primeiro = runner.submit(chat.id, 'um');
  await esperaTurno();
  await runner.submit(chat.id, 'dois');
  assert.deepEqual(runner.queue(chat.id).fila.map((q) => q.texto), ['dois']);
  liberar();
  await primeiro;
  await esperaTurno();
  assert.deepEqual(prompts, ['um', 'dois']);
  assert.equal(runner.queue(chat.id).fila.length, 0);
  liberar();
  for (let i = 0; i < 50 && runner.isRunning(chat.id); i++) await new Promise((r) => setTimeout(r, 2));
  assert.deepEqual(store.listMessages(chat.id).map((m) => `${m.papel}:${m.texto}`),
    ['user:um', 'assistant:resposta a um', 'user:dois', 'assistant:resposta a dois']);
});

test('fila: "enviar agora" entrega no meio do turno e grava a mensagem do usuário', async () => {
  const { store, runner, chat, prompts, entregues, liberar, esperaTurno } = setupLento();
  const turno = runner.submit(chat.id, 'um');
  await esperaTurno();
  await runner.submit(chat.id, 'e mais isso');
  const id = runner.queue(chat.id).fila[0]!.id;
  assert.equal(runner.steerNow(chat.id, id), true);
  assert.deepEqual(entregues, ['e mais isso']);
  assert.equal(runner.queue(chat.id).fila.length, 0);
  liberar();
  await turno;
  assert.deepEqual(prompts, ['um']);
  assert.deepEqual(store.listMessages(chat.id).map((m) => `${m.papel}:${m.texto}`), ['user:um', 'user:e mais isso', 'assistant:resposta a um']);
});

test('fila: parar o turno não apaga a fila nem dispara a próxima', async () => {
  const { runner, chat, prompts, liberar, esperaTurno } = setupLento();
  const turno = runner.submit(chat.id, 'um');
  await esperaTurno();
  await runner.submit(chat.id, 'dois');
  runner.cancel(chat.id);
  liberar();
  await turno;
  assert.deepEqual(prompts, ['um']);
  assert.deepEqual(runner.queue(chat.id).fila.map((q) => q.texto), ['dois']);
});

test('skill chamada com /nome entra só naquele turno, sem repetir a do agente', async () => {
  const cfg = structuredClone(config);
  cfg.skills.push({ nome: 'testes', descricao: 'Escreve testes', conteudo: 'Cubra os casos de borda.', pasta: '/skills/testes', arquivo: 'skills/testes/SKILL.md' });
  const calls: RunOptions[] = [];
  const store = new Store(':memory:');
  const runner = new Runner({
    store, config: () => cfg, accountDir: async () => undefined, emit: () => {},
    runTurn: async function* (opts) { calls.push(opts); yield { type: 'done', text: 'ok' } as EngineEvent; },
  });
  const proj = store.addProject('api', pasta);
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  await runner.send(chat.id, 'faça /testes e também /api');
  await runner.send(chat.id, 'sem skill agora');
  assert.match(calls[0]!.instructions!, /Skills pedidas neste turno[\s\S]*Cubra os casos de borda/);
  assert.equal(calls[0]!.instructions!.split('## Skill: api').length, 2, 'a skill do agente não repete');
  assert.doesNotMatch(calls[1]!.instructions!, /Skills pedidas neste turno/);
  store.close();
});

test('conta escolhida no chat chega ao accountDir e fica salva', async () => {
  const seen: (string | undefined)[] = [];
  const store = new Store(':memory:');
  const runner = new Runner({
    store, config: () => config, accountDir: async (_m, _p, escolhida) => { seen.push(escolhida); return '/c'; }, emit: () => {},
    runTurn: async function* () { yield { type: 'done', text: 'ok' } as EngineEvent; },
  });
  const proj = store.addProject('api', pasta);
  const chat = store.createChat(proj.id, { tipo: 'direto', motor: 'claude' });
  assert.equal(store.updateChat(chat.id, { conta: 'conta-2' }).conta, 'conta-2');
  await runner.send(chat.id, 'oi');
  assert.equal(store.getChat(chat.id)?.conta, 'conta-2');
  store.updateChat(chat.id, { conta: '' });
  await runner.send(chat.id, 'de novo');
  assert.deepEqual(seen, ['conta-2', undefined]);
  store.close();
});

test('agente com logs: o contexto entra nas instruções no chat e no workflow, só para quem pediu', async () => {
  const pedidos: string[] = [];
  const pastas: string[] = [];
  const { store, runner, calls, proj } = setup(() => [{ type: 'done', text: 'ok' }], {
    agentContext: (a, cwd) => { pedidos.push(a.nome); pastas.push(cwd); return '# Logs de produção\nNullReferenceException em Pedido.Fechar'; },
  });
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'cacador' });
  await runner.send(chat.id, 'cace');
  assert.match(calls[0]!.instructions!, /Ache bugs\.[\s\S]*# Logs de produção[\s\S]*Pedido\.Fechar/);
  const wf = store.createChat(proj.id, { tipo: 'workflow', nome: 'caca' });
  await runner.send(wf.id, 'cace de novo');
  assert.match(calls[1]!.instructions!, /Pedido\.Fechar/);
  assert.doesNotMatch(calls[2]!.instructions!, /Logs de produção/, 'o qa não tem logs');
  assert.deepEqual(pedidos, ['cacador', 'cacador']);
  assert.deepEqual(pastas, [proj.pasta, proj.pasta], 'o contexto é lido na pasta do projeto (o Sonar acha o projeto por ela)');
  // falha ao ler os logs não derruba o turno
  const quebrado = setup(() => [{ type: 'done', text: 'ok' }], { agentContext: () => { throw new Error('banco travado'); } });
  const c2 = quebrado.store.createChat(quebrado.proj.id, { tipo: 'agente', nome: 'cacador' });
  await quebrado.runner.send(c2.id, 'cace');
  assert.match(quebrado.calls[0]!.instructions!, /não pôde ser lido: banco travado/);
});

test('agente com navegador: um acesso por turno, encerrado no fim, e retomado após pergunta', async () => {
  const pedidos: { chatId: string; agente: string; permissao: string; sites?: string[] }[] = [];
  let soltos = 0;
  let n = 0;
  const comNavegador: Config = {
    ...config,
    agents: [...config.agents, { nome: 'suporte', motor: 'claude', skills: [], navegador: { sites: ['zendesk.com'] }, instrucoes: 'Analise chamados.', arquivo: 'agents/suporte.md' }],
    workflows: [...config.workflows, { nome: 'chamados', passos: [{ agente: 'suporte' }, { agente: 'qa' }], arquivo: 'workflows/chamados.yaml' }],
  };
  const { store, runner, calls, proj } = setup((_o, i) => (i === 1 ? [{ type: 'done', text: question }] : [{ type: 'done', text: 'ok' }]), {
    config: () => comNavegador,
    browserAccess: (req) => {
      pedidos.push({ chatId: req.chatId, agente: req.agente, permissao: req.permissao, sites: req.navegador.sites });
      const token = `t${++n}`;
      return { server: { name: 'agentops_navegador', url: 'http://127.0.0.1:1/mcp', token }, instructions: 'Navegador do AgentOps.', release: () => { soltos++; } };
    },
  });
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'suporte' });
  await runner.send(chat.id, 'analise o chamado 1');
  assert.equal(calls[0]!.mcpServers?.[0]?.token, 't1');
  assert.match(calls[0]!.instructions!, /Analise chamados\.[\s\S]*Navegador do AgentOps\./);
  assert.equal(soltos, 1, 'o acesso acaba com o turno, mesmo parando numa pergunta');
  // a resposta à pergunta retoma com navegador
  await runner.send(chat.id, 'Teste');
  assert.equal(calls[1]!.mcpServers?.[0]?.token, 't2');
  assert.equal(soltos, 2);
  assert.deepEqual(pedidos[0], { chatId: chat.id, agente: 'suporte', permissao: 'editar', sites: ['zendesk.com'] });

  // workflow: só o passo do agente com navegador recebe o servidor
  const wf = store.createChat(proj.id, { tipo: 'workflow', nome: 'chamados' });
  await runner.send(wf.id, 'chamados de hoje');
  assert.equal(calls[2]!.mcpServers?.[0]?.token, 't3');
  assert.equal(calls[3]!.mcpServers, undefined, 'o qa não tem navegador');
  assert.equal(soltos, 3);

  // agente sem navegador não pede acesso
  const outro = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  await runner.send(outro.id, 'oi');
  assert.equal(pedidos.length, 3);
  assert.equal(calls.at(-1)!.mcpServers, undefined);

  // falha ao abrir o acesso não derruba o turno
  const quebrado = setup(() => [{ type: 'done', text: 'ok' }], { config: () => comNavegador, browserAccess: () => { throw new Error('porta ocupada'); } });
  const c2 = quebrado.store.createChat(quebrado.proj.id, { tipo: 'agente', nome: 'suporte' });
  await quebrado.runner.send(c2.id, 'oi');
  assert.equal(quebrado.calls.length, 1);
  assert.equal(quebrado.calls[0]!.mcpServers, undefined);
  assert.ok(quebrado.store.listMessages(c2.id).some((m) => m.papel === 'info' && /navegador não está disponível neste turno: porta ocupada/.test(m.texto)));
  store.close();
});

test('agente com logs e casos: ferramentas do AgentOps num servidor próprio, junto com o navegador, encerradas no fim', async () => {
  const pedidos: { logs?: unknown; casos?: string; permissao: string }[] = [];
  let soltos = 0;
  const comExtras: Config = {
    ...config,
    agents: [...config.agents, {
      nome: 'analista', motor: 'claude', skills: [], origem: pasta, navegador: { modo: 'leitura' }, casos: true,
      logs: { modo: 'consulta', ambientes: ['cliente-norte'] }, instrucoes: 'Analise chamados.', arquivo: 'agents/analista.md',
    }],
  };
  const { store, runner, calls, proj } = setup(() => [{ type: 'done', text: 'ok', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 900, cacheCreationTokens: 40 } }], {
    config: () => comExtras,
    browserAccess: () => ({ server: { name: 'agentops_navegador', url: 'http://127.0.0.1:1/mcp', token: 'nav' }, release: () => { soltos++; } }),
    toolsAccess: (req) => {
      pedidos.push({ logs: req.logs, casos: req.casos, permissao: req.permissao });
      return { server: { name: 'agentops_ferramentas', url: 'http://127.0.0.1:2/mcp', token: 'ferr' }, instructions: 'Ferramentas do AgentOps.', release: () => { soltos++; } };
    },
  });
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'analista' });
  await runner.send(chat.id, 'chamado 10');
  assert.deepEqual(calls[0]!.mcpServers?.map((s) => s.token), ['nav', 'ferr']);
  assert.match(calls[0]!.instructions!, /Ferramentas do AgentOps\./);
  assert.deepEqual(pedidos[0], { logs: { ambientes: ['cliente-norte'] }, casos: join(pasta, '.agentops'), permissao: 'editar' });
  assert.equal(soltos, 2);
  const resposta = store.listMessages(chat.id).find((m) => m.papel === 'assistant')!;
  assert.deepEqual(resposta.uso, { entrada: 10, saida: 5, cacheLida: 900, cacheCriada: 40 });

  // agente sem logs nem casos não pede as ferramentas
  const outro = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  await runner.send(outro.id, 'oi');
  assert.equal(pedidos.length, 1);
  store.close();
});

test('limite de ações: o AgentOps para o turno do agente que passa do teto, e o workflow para junto', async () => {
  const tool = (id: string, name = 'Read'): EngineEvent => ({ type: 'tool', id, name, input: { file_path: `/x/${id}` } });
  const comLimite: Config = {
    ...config,
    agents: [...config.agents, { nome: 'curioso', motor: 'claude', skills: [], limite: { acoes: 2 }, instrucoes: 'Leia tudo.', arquivo: 'agents/curioso.md' }],
    workflows: [...config.workflows, { nome: 'leitura', passos: [{ agente: 'curioso' }, { agente: 'qa' }], arquivo: 'workflows/leitura.yaml' }],
  };
  // mesma ação repetida (início + detalhe) conta uma vez
  const { store, runner, calls, proj } = setup(() => [
    { type: 'session', sessionId: 's1' }, tool('a'), tool('a'), tool('b'), { type: 'text', text: 'lendo...' }, tool('c'), tool('d'), { type: 'done', text: 'não devia chegar aqui' },
  ], { config: () => comLimite });
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'curioso' });
  await runner.send(chat.id, 'leia o projeto');
  const m = store.listMessages(chat.id).find((x) => x.papel === 'assistant')!;
  assert.equal(m.interrompido, true);
  assert.match(m.texto, /lendo\.\.\.[\s\S]*passou do limite de 2 ações/);
  assert.equal(m.ferramentas?.length, 3);
  assert.equal(m.uso?.acoes, 3);
  assert.equal(store.getSession(chat.id, 'agente:curioso')?.sessionId, 's1', 'dá para continuar na mesma sessão');

  const wf = store.createChat(proj.id, { tipo: 'workflow', nome: 'leitura' });
  await runner.send(wf.id, 'leia');
  assert.equal(calls.length, 2, 'o qa não roda depois do corte');
  store.close();
});

test('download do navegador: pergunta na conversa, vale no nível Editar, passa direto no Total e nunca em Só leitura', async () => {
  const comNavegador: Config = {
    ...config,
    agents: [...config.agents, { nome: 'suporte', motor: 'claude', skills: [], navegador: {}, instrucoes: 'Analise chamados.', arquivo: 'agents/suporte.md' }],
  };
  const rodar = async (nivel: 'leitura' | 'editar' | 'total', responder?: boolean) => {
    let aprovar: ((texto: string, pasta: string) => Promise<boolean>) | undefined;
    let cwd: string | undefined;
    const pedidos: unknown[] = [];
    let runner!: Runner;
    const store = new Store(':memory:');
    runner = new Runner({
      store,
      config: () => comNavegador,
      permissionCeiling: () => nivel,
      accountDir: async () => undefined,
      approvalTimeoutMs: 5_000,
      emit: (e) => {
        if (e.tipo !== 'approval' || !e.pedido) return;
        pedidos.push(e.pedido);
        if (responder !== undefined) runner.answerApproval(e.chatId, e.pedido.id, responder);
      },
      browserAccess: (req) => {
        aprovar = req.aprovar;
        cwd = req.cwd;
        return { server: { name: 'agentops_navegador', url: 'http://127.0.0.1:1/mcp', token: 't' }, release: () => {} };
      },
      runTurn: async function* () {
        const ok = await aprovar!('Baixar planilha.xlsx (2 KB) de empresa.zendesk.com para downloads/planilha.xlsx', pasta);
        yield { type: 'done', text: ok ? 'baixou' : 'negado' };
      },
    });
    const proj = store.addProject('api', pasta);
    const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'suporte' });
    await runner.send(chat.id, 'baixe a planilha');
    const resposta = store.listMessages(chat.id).at(-1)?.texto;
    store.close();
    return { resposta, pedidos, cwd };
  };

  const editar = await rodar('editar', true);
  assert.equal(editar.resposta, 'baixou');
  assert.equal(editar.cwd, pasta);
  assert.equal(editar.pedidos.length, 1);
  assert.match(JSON.stringify(editar.pedidos[0]), /"tipo":"download"/);
  assert.equal((await rodar('editar', false)).resposta, 'negado');

  const total = await rodar('total');
  assert.equal(total.resposta, 'baixou');
  assert.equal(total.pedidos.length, 0, 'Total não pergunta');

  const leitura = await rodar('leitura', true);
  assert.equal(leitura.resposta, 'negado');
  assert.equal(leitura.pedidos.length, 0);
});

test('skills do agente: as pastas vão ao CLI como pastas extras (arquivos de apoio sem pedir permissão)', async () => {
  const { store, runner, calls, proj } = setup(() => [{ type: 'done', text: 'ok' }]);
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  await runner.send(chat.id, 'oi');
  assert.deepEqual(calls[0]!.addDirs, ['/skills/api']);
  const qa = store.createChat(proj.id, { tipo: 'agente', nome: 'qa' });
  await runner.send(qa.id, 'oi');
  assert.equal(calls[1]!.addDirs, undefined, 'agente sem skills não recebe pastas');
  store.close();
});
