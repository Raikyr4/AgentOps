import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  accountStatus, addAccount, loadAccounts, loginAccount, removeAccount, renameAccount, setDefaultAccount,
} from '../src/engine/index.ts';
import { Store } from '../src/core/db.ts';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const fakeBin = join(fixtures, 'fake-cli.mjs');

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'agentops-acc-'));
  process.env.AGENTOPS_HOME = home;
  return { home, file: join(home, 'accounts.json'), record: join(home, 'record.json') };
}

test('cadastra duas contas do Claude e uma do Codex, cada uma na sua pasta', async () => {
  const { home, file } = sandbox();
  await addAccount('claude', 'conta-1', undefined, file);
  await addAccount('claude', 'conta-2', undefined, file);
  await addAccount('codex', 'pessoal', join(home, 'existente', '.codex'), file);

  const data = await loadAccounts(file);
  assert.equal(data.claude!.default, 'conta-1');
  assert.equal(data.claude!.accounts['conta-2'], join(home, 'accounts', 'claude', 'conta-2'));
  assert.ok(existsSync(join(home, 'accounts', 'claude', 'conta-2')));
  assert.equal(data.codex!.accounts.pessoal, join(home, 'existente', '.codex'));

  await assert.rejects(addAccount('claude', 'conta-1', undefined, file), /já existe/);
  await assert.rejects(addAccount('claude', 'Conta Ruim', undefined, file), /inválido/);
});

test('troca a padrão e remove reatribuindo a padrão', async () => {
  const { file } = sandbox();
  await addAccount('claude', 'a', undefined, file);
  await addAccount('claude', 'b', undefined, file);
  await setDefaultAccount('claude', 'b', file);
  assert.equal((await loadAccounts(file)).claude!.default, 'b');
  await removeAccount('claude', 'b', file);
  const data = await loadAccounts(file);
  assert.equal(data.claude!.default, 'a');
  assert.equal(data.claude!.accounts.b, undefined);
});

test('renomear troca só o nome: mesma pasta, mesma ordem e a padrão acompanha', async () => {
  const { home, file } = sandbox();
  await addAccount('claude', 'conta-1', undefined, file);
  await addAccount('claude', 'conta-2', undefined, file);
  await renameAccount('claude', 'conta-1', 'pessoal', file);

  const data = await loadAccounts(file);
  assert.deepEqual(Object.keys(data.claude!.accounts), ['pessoal', 'conta-2']);
  assert.equal(data.claude!.accounts.pessoal, join(home, 'accounts', 'claude', 'conta-1'));
  assert.equal(data.claude!.default, 'pessoal');

  await assert.rejects(renameAccount('claude', 'pessoal', 'conta-2', file), /já existe/);
  await assert.rejects(renameAccount('claude', 'pessoal', 'Nome Ruim', file), /inválido/);
  await assert.rejects(renameAccount('claude', 'sumiu', 'outra', file), /não encontrada/);
  await renameAccount('claude', 'pessoal', 'pessoal', file);
  assert.equal((await loadAccounts(file)).claude!.default, 'pessoal');
});

test('renomear a conta leva junto os chats que a fixaram, só no mesmo motor', () => {
  const store = new Store(':memory:');
  const p = store.addProject('api', '/tmp/api');
  const claude = store.updateChat(store.createChat(p.id, { tipo: 'direto', motor: 'claude' }).id, { conta: 'conta-1' });
  const codex = store.updateChat(store.createChat(p.id, { tipo: 'direto', motor: 'codex' }).id, { conta: 'conta-1' });
  const agente = store.updateChat(store.createChat(p.id, { tipo: 'agente', nome: 'backend' }).id, { conta: 'conta-1' });
  store.renameChatAccount('claude', 'conta-1', 'pessoal');
  assert.equal(store.getChat(claude.id)!.conta, 'pessoal');
  assert.equal(store.getChat(codex.id)!.conta, 'conta-1');
  assert.equal(store.getChat(agente.id)!.conta, 'pessoal');

  // O Codex também tem uma "conta-1": o chat de agente (sem motor) fica como está.
  store.updateChat(agente.id, { conta: 'conta-1' });
  store.updateChat(claude.id, { conta: 'conta-1' });
  store.renameChatAccount('claude', 'conta-1', 'outra', false);
  assert.equal(store.getChat(claude.id)!.conta, 'outra');
  assert.equal(store.getChat(agente.id)!.conta, 'conta-1');
});

test('login e status rodam o CLI oficial com a pasta da conta', async () => {
  const { record } = sandbox();
  process.env.FAKE_RECORD = record;
  delete process.env.FAKE_OUTPUT;
  delete process.env.FAKE_EXIT;

  await loginAccount('claude', '/contas/c2', fakeBin);
  let r = JSON.parse(readFileSync(record, 'utf8'));
  assert.deepEqual(r.args, ['auth', 'login', '--claudeai']);
  assert.equal(r.claudeConfigDir, '/contas/c2');

  await loginAccount('codex', '/contas/cx', fakeBin);
  r = JSON.parse(readFileSync(record, 'utf8'));
  assert.deepEqual(r.args, ['login']);
  assert.equal(r.codexHome, '/contas/cx');

  process.env.FAKE_OUTPUT = join(fixtures, 'claude-status.json');
  const st = await accountStatus('claude', '/contas/c2', fakeBin);
  assert.equal(st.loggedIn, true);
  assert.equal(st.email, 'ana@empresa.com');

  process.env.FAKE_EXIT = '1';
  delete process.env.FAKE_OUTPUT;
  const cx = await accountStatus('codex', '/contas/cx', fakeBin);
  assert.equal(cx.loggedIn, false);
  delete process.env.FAKE_EXIT;
});
