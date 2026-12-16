import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveAgent } from '../src/core/config.ts';
import { folderRoot, locate, normalizeFolder, readLibraries, samePath, scopedConfig } from '../src/core/library.ts';
import { Store } from '../src/core/db.ts';
import { Runner } from '../src/core/runner.ts';
import type { RunOptions } from '../src/engine/types.ts';

const agente = (nome: string, instrucoes: string) => `---\nnome: ${nome}\nmotor: claude\n---\n${instrucoes}\n`;

/** Pasta de projeto (agentes em .agentops/) e repositório da equipe no formato antigo (agents/ na raiz). */
function pastas() {
  const base = mkdtempSync(join(tmpdir(), 'agentops-lib-'));
  const projeto = join(base, 'projeto');
  const equipe = join(base, 'equipe');
  mkdirSync(join(projeto, '.agentops', 'agents'), { recursive: true });
  mkdirSync(join(equipe, 'agents'), { recursive: true });
  mkdirSync(join(equipe, 'workflows'), { recursive: true });
  writeFileSync(join(projeto, '.agentops', 'agents', 'backend.md'), agente('backend', 'Backend do projeto.'));
  writeFileSync(join(equipe, 'agents', 'backend.md'), agente('backend', 'Backend da equipe.'));
  writeFileSync(join(equipe, 'agents', 'qa.md'), agente('qa', 'Teste.'));
  writeFileSync(join(equipe, 'workflows', 'fluxo.yaml'), 'nome: fluxo\npassos:\n  - agente: backend\n  - agente: qa\n');
  return { base, projeto: normalizeFolder(projeto), equipe: normalizeFolder(equipe) };
}

test('raiz de gravação: .agentops numa pasta comum, a raiz num repositório no formato antigo', () => {
  const { base, projeto, equipe } = pastas();
  const vazia = join(base, 'vazia');
  mkdirSync(vazia);
  assert.equal(folderRoot(vazia), join(vazia, '.agentops'));
  assert.equal(folderRoot(projeto), join(projeto, '.agentops'));
  assert.equal(folderRoot(equipe), equipe);
});

test('junta as pastas marcando a origem de cada item; pasta que sumiu vira problema', () => {
  const { base, projeto, equipe } = pastas();
  const sumiu = join(base, 'nao-existe');
  const cfg = readLibraries([projeto, equipe, sumiu]);
  const backends = cfg.agents.filter((a) => a.nome === 'backend');
  assert.equal(backends.length, 2);
  assert.ok(backends.some((a) => samePath(a.origem, projeto) && a.local === '.agentops/agents/backend.md'));
  assert.ok(backends.some((a) => samePath(a.origem, equipe) && a.instrucoes.includes('equipe')));
  // Mesmo nome em pastas diferentes não é duplicado.
  assert.ok(!cfg.problemas.some((p) => /duplicad|repetid/i.test(p.mensagem)));
  assert.ok(cfg.problemas.some((p) => /não existe mais/.test(p.mensagem)));
  // O workflow da equipe acha o qa, que só existe lá.
  assert.ok(!cfg.problemas.some((p) => /qa/.test(p.mensagem)));
});

test('vista de uma pasta: os itens dela primeiro, sem nomes repetidos', () => {
  const { projeto, equipe } = pastas();
  const cfg = readLibraries([equipe, projeto]);
  const doProjeto = scopedConfig(cfg, projeto);
  assert.deepEqual(doProjeto.agents.map((a) => a.nome).sort(), ['backend', 'qa']);
  assert.match(doProjeto.agents.find((a) => a.nome === 'backend')!.instrucoes, /do projeto/);
  assert.match(scopedConfig(cfg, equipe).agents.find((a) => a.nome === 'backend')!.instrucoes, /da equipe/);
});

test('acha a pasta de um arquivo e grava agente novo em .agentops', () => {
  const { base, projeto, equipe } = pastas();
  const nova = join(base, 'nova');
  mkdirSync(nova);
  const rel = saveAgent(folderRoot(nova), { nome: 'doc', motor: 'claude', skills: [], instrucoes: 'Documente.' });
  assert.equal(rel, 'agents/doc.md');
  const cfg = readLibraries([nova]);
  assert.equal(cfg.agents[0]?.nome, 'doc');
  const arquivo = cfg.agents[0]!.arquivo;
  const l = locate([projeto, equipe, nova], arquivo);
  assert.ok(l && samePath(l.pasta, nova) && l.rel === 'agents/doc.md');
  assert.equal(locate([projeto], arquivo), undefined);
});

test('conversa de agente roda na pasta dele e usa o agente dessa pasta', async () => {
  const { projeto, equipe } = pastas();
  const store = new Store(':memory:');
  const calls: RunOptions[] = [];
  const runner = new Runner({
    store,
    agentChatDir: (chat) => chat.repoAgente!,
    config: () => readLibraries([equipe, projeto]),
    accountDir: async () => undefined,
    emit: () => {},
    runTurn: async function* (opts) {
      calls.push(opts);
      yield { type: 'done', text: 'ok' };
    },
  });
  const doProjeto = store.createAgentChat(projeto, 'backend');
  const daEquipe = store.createAgentChat(equipe, 'backend');
  await runner.send(doProjeto.id, 'oi');
  await runner.send(daEquipe.id, 'oi');
  assert.equal(calls[0]!.cwd, projeto);
  assert.match(calls[0]!.instructions!, /Backend do projeto/);
  assert.equal(calls[1]!.cwd, equipe);
  assert.match(calls[1]!.instructions!, /Backend da equipe/);

  // Conversa num projeto: sem pasta no alvo, vale o agente da pasta do projeto.
  const proj = store.addProject('projeto', projeto);
  const chat = store.createChat(proj.id, { tipo: 'agente', nome: 'backend' });
  await runner.send(chat.id, 'oi');
  assert.match(calls[2]!.instructions!, /Backend do projeto/);
  // Com a pasta no alvo, vale a escolhida.
  const outro = store.createChat(proj.id, { tipo: 'agente', nome: 'backend', pasta: equipe });
  await runner.send(outro.id, 'oi');
  assert.match(calls[3]!.instructions!, /Backend da equipe/);
});

test('numa pasta de projeto, só contam as alterações e commits de .agentops', async () => {
  const { git, repoStatus } = await import('../src/core/git.ts');
  const base = mkdtempSync(join(tmpdir(), 'agentops-git-'));
  const remoto = join(base, 'remoto.git');
  const proj = join(base, 'proj');
  mkdirSync(proj);
  await git(base, ['init', '--bare', '-q', remoto]);
  await git(proj, ['init', '-q', '-b', 'main']);
  await git(proj, ['config', 'user.email', 'teste@exemplo.com']);
  await git(proj, ['config', 'user.name', 'Teste']);
  writeFileSync(join(proj, 'app.ts'), 'v1');
  await git(proj, ['add', '-A']);
  await git(proj, ['commit', '-q', '-m', 'inicio']);
  await git(proj, ['remote', 'add', 'origin', remoto]);
  await git(proj, ['push', '-q', '-u', 'origin', 'main']);

  // Commit de código não enviado e código editado: não contam.
  writeFileSync(join(proj, 'app.ts'), 'v2');
  await git(proj, ['commit', '-q', '-am', 'codigo']);
  writeFileSync(join(proj, 'app.ts'), 'v3');
  let st = await repoStatus(proj, false, ['.agentops']);
  assert.equal(st.ahead, 0);
  assert.deepEqual(st.dirty, []);

  // Agente novo em .agentops: conta.
  saveAgent(folderRoot(proj), { nome: 'doc', motor: 'claude', skills: [], instrucoes: 'Documente.' });
  st = await repoStatus(proj, false, ['.agentops']);
  assert.deepEqual(st.dirty, ['.agentops/']);
  await git(proj, ['add', '--', '.agentops']);
  await git(proj, ['commit', '-q', '-m', 'agente', '--', '.agentops']);
  st = await repoStatus(proj, false, ['.agentops']);
  assert.equal(st.ahead, 1);
  // Sem filtro, o commit de código também aparece.
  assert.equal((await repoStatus(proj, false)).ahead, 2);
});
