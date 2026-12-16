import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAdapter, parseClaudeModels, parseCodexModels } from '../src/engine/index.ts';
import { parseAgent, parseWorkflow, serializeAgent, serializeWorkflow } from '../src/core/config.ts';

test('lista do Claude Code: versão separada do nome e esforços em ordem', () => {
  const list = parseClaudeModels([
    { value: 'default', displayName: 'Default (recommended)', description: 'Sonnet 4.6 · Best for everyday tasks', supportedEffortLevels: ['max', 'low', 'medium', 'high'] },
    { value: 'opus', displayName: 'Opus', description: 'Opus 4.7 · Most capable', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { value: 'haiku', displayName: 'Haiku', description: 'Haiku 4.5 · Fastest' },
    { value: 'claude-opus-5', displayName: 'claude-opus-5', description: 'Custom model' },
  ]);
  assert.deepEqual(list[0], { id: 'default', nome: 'Padrão', versao: 'Sonnet 4.6', descricao: 'Best for everyday tasks', esforcos: ['low', 'medium', 'high', 'max'], padrao: true });
  // O Sonnet por trás do padrão entra como opção própria.
  assert.deepEqual(list[1], { id: 'sonnet', nome: 'Sonnet', versao: '4.6', descricao: 'Best for everyday tasks', esforcos: ['low', 'medium', 'high', 'max'] });
  assert.equal(list[2]!.versao, '4.7');
  assert.equal(list[2]!.descricao, 'Most capable');
  assert.deepEqual(list[3]!.esforcos, []);
  assert.equal(list[4]!.descricao, 'Modelo personalizado');
});

test('lista do Codex: escondidos ficam fora, ordem por prioridade', () => {
  const list = parseCodexModels({
    models: [
      { slug: 'b', display_name: 'GPT-B', priority: 2, supported_reasoning_levels: [{ effort: 'high' }, { effort: 'low' }], default_reasoning_level: 'low' },
      { slug: 'a', display_name: 'GPT-A', priority: 1, supported_reasoning_levels: [] },
      { slug: 'x', visibility: 'hide' },
    ],
  });
  assert.deepEqual(list.map((m) => m.id), ['a', 'b']);
  assert.deepEqual(list[1]!.esforcos, ['low', 'high']);
  assert.equal(list[1]!.esforcoPadrao, 'low');
});

test('esforço vai para o CLI', () => {
  const c = getAdapter('claude').buildCommand({ engine: 'claude', prompt: 'oi', cwd: '.', effort: 'high' });
  assert.deepEqual(c.args.slice(c.args.indexOf('--effort'), c.args.indexOf('--effort') + 2), ['--effort', 'high']);
  const x = getAdapter('codex').buildCommand({ engine: 'codex', prompt: 'oi', cwd: '.', effort: 'xhigh' });
  assert.ok(x.args.includes('model_reasoning_effort="xhigh"'));
});

test('agente guarda esforço, rosto, cor e humor; passo guarda esforço', () => {
  const a = parseAgent(serializeAgent({ nome: 'qa', motor: 'claude', modelo: 'opus', esforco: 'high', rosto: 'fantasma', cor: '#3b8cff', humor: 'curieux', skills: [], instrucoes: 'x' }), 'agents/qa.md');
  assert.equal(a.esforco, 'high');
  assert.equal(a.rosto, 'fantasma');
  assert.equal(a.cor, '#3b8cff');
  assert.equal(a.humor, 'curieux');
  const w = parseWorkflow(serializeWorkflow({ nome: 'w', passos: [{ agente: 'qa', esforco: 'low' }, { agente: 'qa', modelo: '' }] }), 'workflows/w.yaml');
  assert.deepEqual(w.passos, [{ agente: 'qa', esforco: 'low' }, { agente: 'qa' }]);
});
