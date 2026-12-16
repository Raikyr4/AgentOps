import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/core/db.ts';

test('migra chats de projeto e preserva mensagens e sessões existentes', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'agentops-chat-mig-')), 'agentops.db');
  const antigo = new DatabaseSync(path);
  antigo.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, nome TEXT NOT NULL, pasta TEXT NOT NULL, criado_em INTEGER NOT NULL);
    CREATE TABLE chats (
      id TEXT PRIMARY KEY, projeto_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      titulo TEXT NOT NULL, alvo TEXT NOT NULL, modelo TEXT, criado_em INTEGER NOT NULL, atualizado_em INTEGER NOT NULL
    );
    CREATE TABLE messages (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      papel TEXT NOT NULL, autor TEXT, texto TEXT NOT NULL, meta TEXT, criado_em INTEGER NOT NULL, seq INTEGER NOT NULL
    );
    CREATE TABLE sessions (
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, chave TEXT NOT NULL, motor TEXT NOT NULL,
      conta TEXT NOT NULL, session_id TEXT NOT NULL, atualizado_em INTEGER NOT NULL, PRIMARY KEY (chat_id, chave)
    );
    INSERT INTO projects VALUES ('p', 'projeto', '.', 1);
    INSERT INTO chats VALUES ('c', 'p', 'histórico', '{"tipo":"agente","nome":"qa"}', 'sonnet', 1, 2);
    INSERT INTO messages VALUES ('m', 'c', 'user', NULL, 'mensagem antiga', NULL, 1, 1);
    INSERT INTO sessions VALUES ('c', 'agente:qa', 'claude', '', 'cli', 2);
  `);
  antigo.close();

  const store = new Store(path);
  assert.equal(store.listChats('p')[0]?.previa, 'mensagem antiga');
  assert.equal(store.getChat('c')?.modelo, 'sonnet');
  assert.equal(store.getSession('c', 'agente:qa')?.sessionId, 'cli');
  const novo = store.createAgentChat('equipe', 'qa');
  store.close();

  const reaberto = new Store(path);
  assert.deepEqual(reaberto.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(reaberto.listAgentChats('equipe')[0]?.id, novo.id);
  reaberto.deleteProject('p');
  assert.deepEqual(reaberto.listMessages('c'), []);
  assert.equal(reaberto.getSession('c', 'agente:qa'), undefined);
  assert.ok(reaberto.getChat(novo.id));
  reaberto.close();
});
