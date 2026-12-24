import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  conditionAvailability, conditionFields, describeCondition, evalCondition, extractAnswers, freeFieldName, fromExpression, fromTemplate,
  parseCondition, parseFields, priorFields,
} from '../src/core/workflow.ts';
import { parseWorkflow, serializeWorkflow } from '../src/core/config.ts';
import { Store } from '../src/core/db.ts';
import { Runner } from '../src/core/runner.ts';
import type { Config } from '../src/core/config.ts';
import type { EngineEvent, RunOptions } from '../src/engine/types.ts';

test('condições: regras com todas/alguma, operadores e campos faltando', () => {
  const v = { plano_pronto: true, fazer_back: false, nota: 8, status: 'Aprovado' };
  const todas = (...regras: Parameters<typeof evalCondition>[0]['regras']) => ({ modo: 'todas' as const, regras });
  assert.equal(evalCondition(todas({ campo: 'plano_pronto', op: '=', valor: true }), v).ok, true);
  assert.equal(evalCondition(todas({ campo: 'fazer_back', op: '=', valor: false }), v).ok, true);
  assert.equal(evalCondition(todas({ campo: 'plano_pronto', op: '=', valor: true }, { campo: 'fazer_back', op: '=', valor: true }), v).ok, false);
  assert.equal(evalCondition({ modo: 'alguma', regras: [{ campo: 'fazer_back', op: '=', valor: true }, { campo: 'nota', op: '>=', valor: 7 }] }, v).ok, true);
  assert.equal(evalCondition(todas({ campo: 'status', op: '=', valor: 'aprovado' }), v).ok, true);
  assert.equal(evalCondition(todas({ campo: 'status', op: '!=', valor: 'aprovado' }), v).ok, false);
  assert.deepEqual(evalCondition(todas({ campo: 'fazer_front', op: '=', valor: true }), v), { ok: false, faltando: ['fazer_front'] });
});

test('condições no YAML: todas/alguma, mapa direto e valores com operador', () => {
  assert.deepEqual(parseCondition({ todas: [{ corrigido: 'sim' }, { arquivos: '> 0' }, { status: '!= reprovado' }] }), {
    modo: 'todas',
    regras: [
      { campo: 'corrigido', op: '=', valor: true },
      { campo: 'arquivos', op: '>', valor: 0 },
      { campo: 'status', op: '!=', valor: 'reprovado' },
    ],
  });
  assert.deepEqual(parseCondition({ corrigido: false, nota: 7 }), {
    modo: 'todas', regras: [{ campo: 'corrigido', op: '=', valor: false }, { campo: 'nota', op: '=', valor: 7 }],
  });
  assert.equal(parseCondition({ alguma: [{ a: 'sim' }] })!.modo, 'alguma');
  assert.throws(() => parseCondition({ todas: [{ a: 1, b: 2 }] }), /um campo só/);
  assert.equal(describeCondition(parseCondition({ todas: [{ corrigido: 'sim' }, { arquivos: '> 0' }] })!), 'corrigido é sim e arquivos > 0');
});

test('formato antigo: expressão vira regras, mistura de e/ou continua expressão', () => {
  assert.deepEqual(fromExpression('plano_pronto e não fazer_back e nota >= 7'), {
    modo: 'todas',
    regras: [
      { campo: 'plano_pronto', op: '=', valor: true },
      { campo: 'fazer_back', op: '=', valor: false },
      { campo: 'nota', op: '>=', valor: 7 },
    ],
  });
  assert.equal(fromExpression('a ou !b').modo, 'alguma');
  const misto = fromExpression('a e b ou c');
  assert.equal(misto.expressao, 'a e b ou c');
  assert.equal(evalCondition(misto, { a: false, b: true, c: true }).ok, true);
  assert.deepEqual(conditionFields(misto), ['a', 'b', 'c']);
  assert.throws(() => fromExpression('a = 1 e ???'));
  assert.deepEqual(fromTemplate('Teste a correção de: {{pedido}}\nO backend disse: {{anterior}}'), {
    instrucao: 'Teste a correção de:\nO backend disse:', recebe: ['pedido', 'anterior'],
  });
  assert.deepEqual(fromTemplate('Revise com nota {{nota}}.'), { instrucao: 'Revise com nota `nota`.', recebe: ['respostas'] });
});

test('condição no editor: o primeiro passo nunca tem, e sem respostas acima diz o passo de cima', () => {
  assert.deepEqual(conditionAvailability([{ respostas: [{ nome: 'ok', tipo: 'sim/nao' }] }], 0), { ok: false, motivo: 'primeiro-passo' });
  // O caso mais comum: nenhum passo de cima pede respostas. Antes o "+ Condição" ficava desligado sem explicação.
  assert.deepEqual(conditionAvailability([{}, {}, {}], 2), { ok: false, motivo: 'sem-respostas', passo: 2 });
  assert.deepEqual(conditionAvailability([{ respostas: [] }, {}], 1), { ok: false, motivo: 'sem-respostas', passo: 1 });
  // Respostas de passos de baixo não contam.
  assert.deepEqual(conditionAvailability([{}, {}, { respostas: [{ nome: 'ok', tipo: 'sim/nao' }] }], 1), { ok: false, motivo: 'sem-respostas', passo: 1 });
});

test('condição no editor: campo sem nome aponta o passo dele, e texto não entra em condição', () => {
  // "+ Respostas" cria o campo sem nome: até ganhar nome, ele não serve e o motivo diz onde está.
  assert.deepEqual(conditionAvailability([{ respostas: [{ nome: '', tipo: 'sim/nao' }] }, {}], 1), { ok: false, motivo: 'campo-sem-nome', passo: 1 });
  assert.deepEqual(conditionAvailability([{ respostas: [{ nome: '  ', tipo: 'numero' }] }, { respostas: [{ nome: 'resumo', tipo: 'texto' }] }, {}], 2),
    { ok: false, motivo: 'campo-sem-nome', passo: 1 });
  // O mais perto de baixo para cima vence.
  assert.deepEqual(conditionAvailability([{ respostas: [{ nome: '', tipo: 'sim/nao' }] }, { respostas: [{ nome: '', tipo: 'opcoes' }] }, {}], 2),
    { ok: false, motivo: 'campo-sem-nome', passo: 2 });
  // Só texto (com ou sem nome): dar nome não resolve, o motivo é o tipo.
  assert.deepEqual(conditionAvailability([{ respostas: [{ nome: 'resumo', tipo: 'texto' }] }, {}, {}], 2), { ok: false, motivo: 'so-texto', passo: 1 });
  assert.deepEqual(conditionAvailability([{ respostas: [{ nome: '', tipo: 'texto' }] }, {}], 1), { ok: false, motivo: 'so-texto', passo: 1 });
  // Mesmo nome mais abaixo como texto esconde o sim/não de cima (o mais novo vence, como ao rodar).
  assert.deepEqual(conditionAvailability([{ respostas: [{ nome: 'x', tipo: 'sim/nao' }] }, { respostas: [{ nome: 'x', tipo: 'texto' }] }, {}], 2),
    { ok: false, motivo: 'so-texto', passo: 2 });
});

test('condição no editor: com campo sim/não, número ou opções acima, dá para montar as regras', () => {
  const passos = [
    { respostas: [{ nome: 'corrigido', tipo: 'sim/nao' as const }, { nome: 'resumo', tipo: 'texto' as const }, { nome: '', tipo: 'numero' as const }] },
    { respostas: [{ nome: 'status', tipo: 'opcoes' as const, opcoes: ['ok', 'falhou'] }] },
    {},
  ];
  const a = conditionAvailability(passos, 2);
  assert.equal(a.ok, true);
  assert.deepEqual(a.ok && a.campos, [
    { nome: 'corrigido', tipo: 'sim/nao', passo: 1 },
    { nome: 'status', tipo: 'opcoes', opcoes: ['ok', 'falhou'], passo: 2 },
  ]);
  assert.deepEqual(priorFields(passos, 1).map((f) => f.nome), ['corrigido', 'resumo']);
  // O atalho "Pedir uma resposta sim/não" usa um nome que nenhum passo usa ainda.
  assert.equal(freeFieldName([{}, {}], 'seguir'), 'seguir');
  assert.equal(freeFieldName([{ respostas: [{ nome: 'seguir', tipo: 'sim/nao' }] }, { respostas: [{ nome: 'seguir_2', tipo: 'texto' }] }], 'seguir'), 'seguir_3');
});

test('respostas: lê o último bloco JSON, converte tipos e limpa o texto', () => {
  const fields = parseFields({ plano_pronto: 'yes/no', resumo: 'text', nota: 'número', status: ['Aprovado', 'Reprovado'] });
  assert.deepEqual(fields.map((f) => f.tipo), ['sim/nao', 'texto', 'numero', 'opcoes']);
  const out = extractAnswers('Feito.\n\n```json\n{"plano_pronto": "sim", "resumo": "ok", "nota": "7,5", "status": "aprovado"}\n```', fields);
  assert.equal(out.texto, 'Feito.');
  assert.deepEqual(out.respostas, { plano_pronto: true, resumo: 'ok', nota: 7.5, status: 'Aprovado' });
  assert.deepEqual(extractAnswers('```json\n{"status": "talvez"}\n```', fields).respostas, {});
  assert.deepEqual(extractAnswers('sem bloco', fields), { texto: 'sem bloco', respostas: {} });
  assert.throws(() => parseFields({ pedido: 'texto' }), /reservado/);
});

test('YAML do workflow: ida e volta com instrução, recebe, respostas e condição', () => {
  const yaml = serializeWorkflow({
    nome: 'entregar',
    descricao: 'Do plano ao QA',
    passos: [
      { agente: 'backend', instrucao: 'Planeje.', recebe: ['pedido'], respostas: [{ nome: 'plano_pronto', tipo: 'sim/nao' }, { nome: 'status', tipo: 'opcoes', opcoes: ['ok', 'falhou'] }] },
      { agente: 'qa', se: { modo: 'todas', regras: [{ campo: 'plano_pronto', op: '=', valor: true }, { campo: 'status', op: '!=', valor: 'falhou' }] }, modelo: 'sonnet', recebe: ['pedido', 'anterior'] },
    ],
  });
  assert.match(yaml, /instrucao: \|/);
  assert.match(yaml, /plano_pronto: sim/);
  assert.match(yaml, /status: "!= falhou"/);
  assert.doesNotMatch(yaml, /\{\{/);
  const wf = parseWorkflow(yaml, 'workflows/entregar.yaml');
  assert.equal(wf.descricao, 'Do plano ao QA');
  assert.deepEqual(wf.passos, [
    { agente: 'backend', instrucao: 'Planeje.', recebe: ['pedido'], respostas: [{ nome: 'plano_pronto', tipo: 'sim/nao' }, { nome: 'status', tipo: 'opcoes', opcoes: ['ok', 'falhou'] }] },
    // recebe igual ao padrão some do arquivo
    { agente: 'qa', modelo: 'sonnet', se: { modo: 'todas', regras: [{ campo: 'plano_pronto', op: '=', valor: true }, { campo: 'status', op: '!=', valor: 'falhou' }] } },
  ]);
  assert.throws(() => parseWorkflow('nome: x\npassos:\n  - agente: a\n    se: "a = 1 e ???"\n', 'workflows/x.yaml'), /condição inválida/);
  assert.throws(() => parseWorkflow('nome: x\npassos:\n  - agente: a\n    recebe: [tudo]\n', 'workflows/x.yaml'), /recebe/);
});

test('YAML do workflow: motor do passo vai e volta e motor inválido é recusado', () => {
  const yaml = serializeWorkflow({ nome: 'x', passos: [{ agente: 'front', motor: 'codex', modelo: 'gpt-x' }, { agente: 'qa' }] });
  assert.match(yaml, /motor: codex/);
  const wf = parseWorkflow(yaml, 'workflows/x.yaml');
  assert.deepEqual(wf.passos, [{ agente: 'front', motor: 'codex', modelo: 'gpt-x' }, { agente: 'qa' }]);
  assert.throws(() => parseWorkflow('nome: x\npassos:\n  - agente: a\n    motor: gpt\n', 'workflows/x.yaml'), /motor "gpt" inválido/);
});

test('YAML antigo (tarefa com {{}} e se em texto) é lido no formato novo', () => {
  const wf = parseWorkflow([
    'nome: velho',
    'passos:',
    '  - agente: backend',
    '    respostas: { corrigido: sim/nao, arquivos: numero }',
    '  - agente: qa',
    '    se: corrigido e arquivos > 0',
    '    tarefa: |',
    '      Teste a correção de: {{pedido}}',
    '',
  ].join('\n'), 'workflows/velho.yaml');
  assert.deepEqual(wf.passos[1], {
    agente: 'qa',
    instrucao: 'Teste a correção de:',
    recebe: ['pedido'],
    se: { modo: 'todas', regras: [{ campo: 'corrigido', op: '=', valor: true }, { campo: 'arquivos', op: '>', valor: 0 }] },
  });
  // Gravar de novo sai no formato novo.
  const yaml = serializeWorkflow(wf);
  assert.doesNotMatch(yaml, /tarefa|\{\{/);
  assert.match(yaml, /todas:/);
});

test('runner: respostas passam adiante e passo com condição falsa é pulado', async () => {
  const config: Config = {
    agents: [
      { nome: 'plan', motor: 'claude', skills: [], instrucoes: 'Planeje.', arquivo: 'agents/plan.md' },
      { nome: 'back', motor: 'claude', skills: [], instrucoes: 'Back.', arquivo: 'agents/back.md' },
      { nome: 'front', motor: 'claude', skills: [], instrucoes: 'Front.', arquivo: 'agents/front.md' },
    ],
    skills: [],
    workflows: [{
      nome: 'fluxo',
      passos: [
        { agente: 'plan', respostas: [{ nome: 'fazer_back', tipo: 'sim/nao' }, { nome: 'fazer_front', tipo: 'sim/nao' }] },
        { agente: 'back', se: { modo: 'todas', regras: [{ campo: 'fazer_back', op: '=', valor: true }] }, instrucao: 'Faça o back.', recebe: ['pedido'] },
        { agente: 'front', se: { modo: 'todas', regras: [{ campo: 'fazer_front', op: '=', valor: true }] } },
      ],
      arquivo: 'workflows/fluxo.yaml',
    }],
    problemas: [],
  };
  const store = new Store(':memory:');
  const calls: RunOptions[] = [];
  const reply = (t: string): EngineEvent[] => [{ type: 'text', text: t }, { type: 'done', text: t }];
  const runner = new Runner({
    store, config: () => config, accountDir: async () => undefined, emit: () => {},
    runTurn: async function* (opts) {
      calls.push(opts);
      const script = calls.length === 1
        ? reply('Plano feito.\n```json\n{"fazer_back": true, "fazer_front": false}\n```')
        : reply('feito');
      for (const e of script) yield e;
    },
  });
  const proj = store.addProject('p', mkdtempSync(join(tmpdir(), 'agentops-wf-')));
  const chat = store.createChat(proj.id, { tipo: 'workflow', nome: 'fluxo' });
  await runner.send(chat.id, 'login novo');

  assert.equal(calls.length, 2);
  assert.match(calls[0]!.prompt, /fazer_back: true ou false/);
  assert.equal(calls[1]!.prompt, 'Faça o back.\n\n## Pedido original\nlogin novo');
  const msgs = store.listMessages(chat.id);
  const plan = msgs.find((m) => m.autor === 'plan')!;
  assert.equal(plan.texto, 'Plano feito.');
  assert.deepEqual(plan.respostas, { fazer_back: true, fazer_front: false });
  const skip = msgs.at(-1)!;
  assert.equal(skip.papel, 'info');
  assert.match(skip.texto, /Passo 3 pulado: a condição \(fazer_front é sim\)/);
});

test('runner: passo com outro motor não leva o modelo nem o esforço do agente', async () => {
  const config: Config = {
    agents: [{ nome: 'front', motor: 'claude', modelo: 'opus', esforco: 'high', skills: [], instrucoes: 'Front.', arquivo: 'agents/front.md' }],
    skills: [],
    workflows: [{
      nome: 'fluxo',
      passos: [{ agente: 'front', motor: 'codex' }, { agente: 'front', motor: 'codex', modelo: 'gpt-x' }, { agente: 'front' }],
      arquivo: 'workflows/fluxo.yaml',
    }],
    problemas: [],
  };
  const store = new Store(':memory:');
  const calls: RunOptions[] = [];
  const runner = new Runner({
    store, config: () => config, accountDir: async () => undefined, emit: () => {},
    runTurn: async function* (opts) {
      calls.push(opts);
      yield { type: 'text', text: 'ok' };
      yield { type: 'done', text: 'ok' };
    },
  });
  const proj = store.addProject('p', mkdtempSync(join(tmpdir(), 'agentops-wf-')));
  const chat = store.createChat(proj.id, { tipo: 'workflow', nome: 'fluxo' });
  await runner.send(chat.id, 'tela nova');

  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((c) => [c.engine, c.model, c.effort]), [
    ['codex', undefined, undefined],
    ['codex', 'gpt-x', undefined],
    ['claude', 'opus', 'high'],
  ]);
});
