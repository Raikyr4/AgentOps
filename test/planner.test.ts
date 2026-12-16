import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig, saveAgent, saveWorkflow } from '../src/core/config.ts';
import { Store } from '../src/core/db.ts';
import { confirmProposal, extractProposal } from '../src/core/planner.ts';
import { Runner } from '../src/core/runner.ts';
import type { RunOptions } from '../src/engine/types.ts';

const block = (value: unknown) => '```proposta\n' + JSON.stringify(value) + '\n```';
const create = (agente = 'qa') => block({ tipo: 'novo', resumo: 'Validar a tarefa', workflow: { nome: 'validar', passos: [{ agente }] } });

function setup() {
  const pasta = mkdtempSync(join(tmpdir(), 'agentops-plano-'));
  saveAgent(pasta, { nome: 'qa', motor: 'claude', skills: [], instrucoes: 'Teste a tarefa.' });
  const store = new Store(':memory:');
  const chat = store.createChat(store.addProject('Projeto', pasta).id, { tipo: 'planejar', motor: 'codex' });
  return { pasta, store, chat };
}

test('valida o catálogo, o nome e os agentes usados pela proposta', () => {
  const { pasta, store } = setup();
  saveWorkflow(pasta, { nome: 'existente', passos: [{ agente: 'qa' }] });
  const cfg = readConfig(pasta);
  const existente = extractProposal(block({ tipo: 'existente', workflow: 'existente', resumo: 'Testar' }), cfg);
  assert.equal(existente.proposta?.workflow.passos[0]?.agente, 'qa');
  assert.equal(extractProposal(create(), cfg).proposta?.workflow.nome, 'validar');
  assert.throws(() => extractProposal(create('fantasma'), cfg), /agente "fantasma" não existe/);
  assert.throws(() => extractProposal(block({ tipo: 'existente', workflow: 'faltando', resumo: 'Testar' }), cfg), /não existe/);
  assert.throws(() => extractProposal(block({ tipo: 'novo', workflow: { nome: '../arquivo' }, resumo: 'Testar' }), cfg), /nome válido/);
  store.close();
});

test('planejador corrige a proposta uma vez, e só o clique grava e muda o alvo', async () => {
  const { pasta, store, chat } = setup();
  const calls: RunOptions[] = [];
  const runner = new Runner({
    store, config: () => readConfig(pasta), plannerConfig: () => ({ config: readConfig(pasta), repo: pasta }),
    accountDir: async () => '/conta', emit: () => {},
    runTurn: async function* (opts) {
      calls.push(opts);
      yield { type: 'done', sessionId: 'plano', text: calls.length === 1 ? create('fantasma') : calls.length === 2 ? create() : 'Feito' };
    },
  });
  await runner.send(chat.id, 'Tenho a tarefa X');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((opts) => opts.permission === 'leitura'));
  assert.equal(calls[1]?.sessionId, 'plano');
  assert.match(calls[1]!.prompt, /agente "fantasma" não existe/);
  const arquivo = join(pasta, 'workflows', 'validar.yaml');
  assert.equal(existsSync(arquivo), false);
  assert.equal(store.getChat(chat.id)?.alvo.tipo, 'planejar');
  const mensagem = store.listMessages(chat.id).at(-1)!;
  assert.throws(() => confirmProposal(store, pasta, chat.id, mensagem.id, ' '), /Descreva a tarefa/);
  assert.equal(existsSync(arquivo), false);
  const { chat: confirmado, execucao } = runner.confirmProposal(chat.id, pasta, mensagem.id, 'Resumo editado');
  await execucao;
  assert.deepEqual(confirmado.alvo, { tipo: 'workflow', nome: 'validar' });
  assert.equal(readConfig(pasta).workflows[0]?.passos[0]?.agente, 'qa');
  assert.equal(calls[2]?.prompt, 'Resumo editado');
  assert.equal(calls[2]?.engine, 'claude');
  store.close();
});

test('confirmação revalida a proposta e preserva um workflow cujo nome passou a existir', () => {
  const { pasta, store, chat } = setup();
  const { proposta } = extractProposal(create(), readConfig(pasta));
  const msg = store.addMessage({ chatId: chat.id, papel: 'assistant', texto: '', proposta });
  saveWorkflow(pasta, { nome: 'validar', descricao: 'Arquivo de outra pessoa', passos: [{ agente: 'qa' }] });
  assert.throws(() => confirmProposal(store, pasta, chat.id, msg.id, 'Validar'), /Já existe/);
  assert.equal(readConfig(pasta).workflows[0]?.descricao, 'Arquivo de outra pessoa');
  assert.equal(store.getChat(chat.id)?.alvo.tipo, 'planejar');
  store.close();
});

test('planejador interrompe a correção após duas propostas inválidas', async () => {
  const { pasta, store, chat } = setup();
  let turns = 0;
  const runner = new Runner({
    store, config: () => readConfig(pasta), accountDir: async () => undefined, emit: () => {},
    runTurn: async function* () { turns++; yield { type: 'done', sessionId: 'plano', text: create('fantasma') }; },
  });
  await runner.send(chat.id, 'Tenho uma tarefa');
  assert.equal(turns, 2);
  const msg = store.listMessages(chat.id).at(-1);
  assert.equal(msg?.papel, 'error');
  assert.match(msg!.texto, /agente "fantasma" não existe/);
  assert.deepEqual(readConfig(pasta).workflows, []);
  store.close();
});
