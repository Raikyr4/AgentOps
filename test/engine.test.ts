import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTurn, runToEnd, resolveAccountDir } from '../src/engine/index.ts';
import type { EngineEvent, RunOptions } from '../src/engine/index.ts';
import { claudeAdapter } from '../src/engine/claude.ts';
import { codexAdapter } from '../src/engine/codex.ts';
import { codexTurn } from '../src/engine/codex-turn.ts';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const fakeBin = join(fixtures, 'fake-cli.mjs');
// Caminho real: no macOS o tmpdir fica em /var, link para /private/var, e o process.cwd() do CLI devolve o real.
const workDir = realpathSync(mkdtempSync(join(tmpdir(), 'agentops-test-')));
const recordFile = join(workDir, 'record.json');

function useFake(output: string, extra: Record<string, string> = {}) {
  for (const k of ['FAKE_OUTPUT', 'FAKE_STDERR', 'FAKE_EXIT']) delete process.env[k];
  process.env.FAKE_RECORD = recordFile;
  process.env.FAKE_OUTPUT = join(fixtures, output);
  Object.assign(process.env, extra);
}

function recorded() {
  return JSON.parse(readFileSync(recordFile, 'utf8'));
}

async function collect(opts: RunOptions): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for await (const ev of runTurn(opts)) events.push(ev);
  return events;
}

beforeEach(() => { delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME; });

test('claude correlaciona a descrição e o estado do subagente e ignora o início de Bash', () => {
  const state = { text: '', finished: false };
  const parse = (line: Record<string, unknown>) => claudeAdapter.parse(line, state);
  parse({ type: 'assistant', message: { content: [
    { type: 'tool_use', id: 'tool-1', name: 'Agent', input: { subagent_type: 'Explore' } },
  ] } });
  const started = { type: 'system', subtype: 'task_started', task_id: 'agent-1', task_type: 'local_agent', tool_use_id: 'tool-1', description: 'Revisar código', run_id: '2' };
  assert.deepEqual(parse({ ...started, task_type: 'local_bash' }), []);
  assert.deepEqual(parse(started), [{ type: 'subagent', activity: {
    id: 'agent-1', motor: 'claude', nome: 'Explore', tarefa: 'Revisar código', status: 'running',
  } }]);
  const notification = { type: 'system', subtype: 'task_notification', task_id: 'agent-1', status: 'completed' };
  assert.deepEqual(parse({ ...notification, run_id: '1' }), []);
  assert.deepEqual(parse({ ...notification, run_id: '2' }), [{ type: 'subagent', activity: {
    id: 'agent-1', motor: 'claude', status: 'completed',
  } }]);
});

test('codex registra subagentes do exec e atualizações do app-server', async () => {
  const state = { text: '', finished: false, sessionId: 'root' };
  assert.deepEqual(codexAdapter.parse({ type: 'item.completed', item: {
    type: 'collab_tool_call', tool: 'spawn_agent', receiver_thread_ids: ['child'], agents_states: { child: { status: 'running' } },
  } }, state), [{ type: 'subagent', activity: { id: 'child', motor: 'codex', nome: 'Subagente Codex', status: 'running' } }]);

  const driver = codexTurn({ engine: 'codex', cwd: workDir, prompt: 'Pedido', permission: 'total', accountDir: workDir });
  const signal = new AbortController().signal;
  const receive = (payload: Record<string, unknown>) => driver.receive(payload, state, () => {}, signal);
  try {
    await receive({ id: 1 });
    await receive({ id: 2, result: { thread: { id: 'root' }, sandbox: { type: 'dangerFullAccess' }, approvalPolicy: 'never' } });
    await receive({ id: 3 });
    const item = { type: 'collabAgentToolCall', tool: 'wait', receiverThreadIds: ['child'], agentsStates: { child: { status: 'completed' } } };
    assert.deepEqual(await receive({ method: 'item/completed', params: { threadId: 'other', item } }), []);
    assert.deepEqual(await receive({ method: 'item/completed', params: { threadId: 'root', item } }), [
      { type: 'subagent', activity: { id: 'child', motor: 'codex', status: 'completed' } },
    ]);
  } finally {
    driver.release();
  }
});

test('claude: streaming de texto, ferramenta e resultado final', async () => {
  useFake('claude-turn.jsonl');
  const events = await collect({ engine: 'claude', prompt: 'oi', cwd: workDir, bin: fakeBin });

  assert.deepEqual(events.map((e) => e.type), ['session', 'text', 'text', 'tool', 'done']);
  assert.equal(events.filter((e) => e.type === 'text').map((e: any) => e.text).join(''), 'Olá, Ana.');
  const done = events.at(-1) as any;
  assert.equal(done.sessionId, 'sess-claude-1');
  assert.equal(done.text, 'Olá, Ana.');
  assert.deepEqual(done.usage, { inputTokens: 120, outputTokens: 8 });
});

test('claude: monta o comando com sessão, modelo, instruções e conta', async () => {
  useFake('claude-turn.jsonl');
  await runToEnd({
    engine: 'claude', prompt: 'continua', cwd: workDir, bin: fakeBin,
    sessionId: 'sess-claude-1', model: 'opus', instructions: 'Você é o agente backend.',
    accountDir: '/contas/claude-2',
  });
  const r = recorded();
  assert.equal(r.cwd, workDir);
  assert.equal(r.claudeConfigDir, '/contas/claude-2');
  const a: string[] = r.args;
  // No nível Editar o pedido vai como mensagem JSON pela entrada padrão, depois da troca inicial (aprovação de gravações).
  assert.equal(r.stdin, 'continua');
  assert.ok(!a.includes('continua'));
  assert.equal(a[a.indexOf('--permission-prompt-tool') + 1], 'stdio');
  assert.equal(a[a.indexOf('--resume') + 1], 'sess-claude-1');
  assert.equal(a[a.indexOf('--model') + 1], 'opus');
  // No Editar a nota do nível vem antes das instruções do agente.
  assert.match(a[a.indexOf('--append-system-prompt') + 1]!, /^Permissão desta máquina: Editar arquivos\..*\n\nVocê é o agente backend\.$/s);
  assert.equal(a[a.indexOf('--output-format') + 1], 'stream-json');
});

test('claude: resultado com erro vira evento de erro', async () => {
  useFake('claude-error.jsonl');
  const events = await collect({ engine: 'claude', prompt: 'oi', cwd: workDir, bin: fakeBin });
  assert.deepEqual(events.at(-1), { type: 'error', message: 'Limite de uso atingido' });
  await assert.rejects(runToEnd({ engine: 'claude', prompt: 'oi', cwd: workDir, bin: fakeBin }), /Limite de uso/);
});

test('codex: sessão, comando, mensagem e resultado', async () => {
  useFake('codex-turn.jsonl');
  const events = await collect({ engine: 'codex', prompt: 'roda os testes', cwd: workDir, bin: fakeBin });
  assert.deepEqual(events.map((e) => e.type), ['session', 'tool', 'text', 'done']);
  const done = events.at(-1) as any;
  assert.equal(done.sessionId, 'thread-codex-1');
  assert.equal(done.text, 'Testes passaram.');
  assert.deepEqual(done.usage, { inputTokens: 300, outputTokens: 12 });
});

test('codex: instruções só no primeiro turno, retomada usa exec resume', async () => {
  useFake('codex-turn.jsonl');
  await runToEnd({
    engine: 'codex', prompt: 'roda os testes', cwd: workDir, bin: fakeBin,
    instructions: 'Você é o agente QA.', model: 'gpt-5', accountDir: '/contas/codex',
  });
  let r = recorded();
  assert.deepEqual(r.args.slice(0, 1), ['exec']);
  assert.ok(r.args.at(-1).startsWith('Você é o agente QA.'));
  assert.ok(r.args.at(-1).endsWith('roda os testes'));
  assert.equal(r.args[r.args.indexOf('-m') + 1], 'gpt-5');
  assert.equal(r.codexHome, '/contas/codex');

  await runToEnd({
    engine: 'codex', prompt: 'e agora?', cwd: workDir, bin: fakeBin,
    sessionId: 'thread-codex-1', instructions: 'Você é o agente QA.',
  });
  r = recorded();
  assert.deepEqual(r.args.slice(0, 3), ['exec', 'resume', 'thread-codex-1']);
  assert.equal(r.args.at(-1), 'e agora?');
});

test('processo que morre sem resultado devolve o stderr como erro', async () => {
  useFake('codex-turn.jsonl', { FAKE_OUTPUT: join(fixtures, 'empty.jsonl'), FAKE_STDERR: 'not logged in', FAKE_EXIT: '1' });
  const events = await collect({ engine: 'codex', prompt: 'oi', cwd: workDir, bin: fakeBin });
  assert.deepEqual(events, [{ type: 'error', message: 'codex: not logged in' }]);
});

test('executável inexistente explica o que fazer', async () => {
  const events = await collect({ engine: 'claude', prompt: 'oi', cwd: workDir, bin: '/nao/existe/claude' });
  assert.equal(events.length, 1);
  assert.match((events[0] as any).message, /Não encontrei o executável/);
});

test('contas: padrão, conta escolhida, sem config e conta inexistente', () => {
  const data = {
    claude: { default: 'conta-1', accounts: { 'conta-1': '/c1', 'conta-2': '~/.claude-2' } },
  };
  assert.equal(resolveAccountDir(data, 'claude'), '/c1');
  assert.ok(resolveAccountDir(data, 'claude', 'conta-2')!.replace(/\\/g, '/').endsWith('/.claude-2'));
  assert.equal(resolveAccountDir(data, 'codex'), undefined);
  assert.throws(() => resolveAccountDir(data, 'claude', 'conta-9'), /não configurada/);
});

test('prompt e instruções longos não vão na linha de comando (limite do Windows)', async () => {
  const { getAdapter } = await import('../src/engine/run.ts');
  const longo = 'x'.repeat(20_000);
  const c = getAdapter('claude').buildCommand({ engine: 'claude', prompt: longo, cwd: '.', instructions: longo, permission: 'total' });
  assert.equal(c.stdin, longo);
  assert.ok(!c.args.includes(longo));
  assert.equal(c.args[c.args.indexOf('-p') + 1], '--output-format');
  const file = c.args[c.args.indexOf('--append-system-prompt-file') + 1]!;
  assert.equal(readFileSync(file, 'utf8'), longo);
  assert.ok(c.args.join(' ').length < 8000);

  const x = getAdapter('codex').buildCommand({ engine: 'codex', prompt: longo, cwd: '.', instructions: 'Seja breve.' });
  assert.equal(x.args.at(-1), '-');
  assert.equal(x.stdin, `Seja breve.\n\n---\n\n${longo}`);

  const curto = getAdapter('claude').buildCommand({ engine: 'claude', prompt: 'oi', cwd: '.', permission: 'total' });
  assert.equal(curto.stdin, undefined);
  assert.equal(curto.args[curto.args.indexOf('-p') + 1], 'oi');

  // Editar e Comandos: o pedido nunca vai na linha de comando; o runTurn manda como JSON depois da troca inicial.
  const host = getAdapter('claude').buildCommand({ engine: 'claude', prompt: longo, cwd: '.' });
  assert.equal(host.stdin, undefined);
  assert.ok(!host.args.includes(longo));
  assert.equal(host.args[host.args.indexOf('--input-format') + 1], 'stream-json');
});

test('runTurn entrega o prompt longo pela entrada padrão', async () => {
  const longo = 'y'.repeat(20_000);
  const events = [];
  for await (const ev of runTurn({ engine: 'claude', bin: fakeBin, prompt: longo, cwd: workDir })) events.push(ev);
  assert.equal(recorded().stdin, longo);
});
