import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTodos } from '../src/core/runner.ts';

test('parseTodos: converte o TodoWrite do Claude em tarefas', () => {
  const r = parseTodos('TodoWrite', { todos: [
    { content: 'Ler o código', status: 'completed', activeForm: 'Lendo o código' },
    { content: 'Editar', status: 'in_progress', activeForm: 'Editando' },
    { content: 'Testar', status: 'pending' },
    { status: 'pending' },
  ] });
  assert.deepEqual(r, [
    { texto: 'Ler o código', estado: 'feita', ativo: 'Lendo o código' },
    { texto: 'Editar', estado: 'andamento', ativo: 'Editando' },
    { texto: 'Testar', estado: 'pendente' },
  ]);
  assert.equal(parseTodos('Read', { todos: [] }), undefined);
  assert.equal(parseTodos('TodoWrite', undefined), undefined);
});
