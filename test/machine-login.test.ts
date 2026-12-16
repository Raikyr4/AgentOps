import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asciiJson, LoginError, machineUser, sameUser, splitLogin, validateWindowsLogin, type LogonRunner } from '../src/core/machine-login.ts';
import { runPowerShell, sessionHandlers } from '../src/main/session.ts';
import type { Store } from '../src/core/db.ts';

test('formatos de usuário', () => {
  assert.deepEqual(splitLogin('EMPRESA\\Ana.Dev'), { nome: 'Ana.Dev', dominio: 'EMPRESA', login: 'EMPRESA\\ana.dev' });
  assert.deepEqual(splitLogin('ana@empresa.com'), { nome: 'ana@empresa.com', login: 'ana@empresa.com' });
  assert.equal(splitLogin('ana', 'empresa').login, 'EMPRESA\\ana');
  assert.throws(() => splitLogin('  '), LoginError);
  assert.equal(machineUser({ USERDOMAIN: 'EMPRESA', USERNAME: 'ana' }, true), 'EMPRESA\\ana');
  assert.equal(machineUser({ USER: 'ana' }, false), 'ana');
  assert.ok(sameUser('EMPRESA\\Ana', 'empresa\\ana'));
  assert.ok(sameUser('.\\ana', 'PC1\\ana', 'PC1'));
  assert.ok(!sameUser('EMPRESA\\ana', 'EMPRESA\\bia'));
});

test('a senha vai só pela entrada padrão, em JSON ASCII', async () => {
  let entrada = '';
  const run: LogonRunner = async (e) => { entrada = e; return { code: 0, out: 'OK\r\n' }; };
  assert.equal(await validateWindowsLogin('EMPRESA\\ana', 'sênha"1', run), 'EMPRESA\\ana');
  assert.ok(/^[\x00-\x7f]*$/.test(entrada));
  assert.deepEqual(JSON.parse(entrada), { u: 'ana', d: 'EMPRESA', p: 'sênha"1' });
  assert.equal(asciiJson({ p: 'ç' }), '{"p":"\\u00e7"}');
});

test('erros do Windows viram mensagem; sem senha nem chama', async () => {
  let chamou = false;
  const run = (out: string): LogonRunner => async () => { chamou = true; return { code: 0, out }; };
  await assert.rejects(validateWindowsLogin('EMPRESA\\ana', 'x', run('ERR 1326')), /usuário ou senha incorretos/);
  await assert.rejects(validateWindowsLogin('EMPRESA\\ana', 'x', run('ERR 1909')), /bloqueada/);
  await assert.rejects(validateWindowsLogin('EMPRESA\\ana', 'x', run('ERR 4242')), /código 4242/);
  await assert.rejects(validateWindowsLogin('EMPRESA\\ana', 'x', run('lixo')), /não respondeu/);
  chamou = false;
  await assert.rejects(validateWindowsLogin('EMPRESA\\ana', '', run('OK')), /senha/);
  assert.equal(chamou, false);
});

function fakeStore(): Store {
  const m = new Map<string, unknown>();
  return { getSetting: (k: string) => m.get(k), setSetting: (k: string, v: unknown) => { if (v === undefined) m.delete(k); else m.set(k, v); } } as unknown as Store;
}

test('lembrar abre direto até Sair; sem lembrar pede de novo', { skip: process.platform !== 'win32' && 'só no Windows' }, async () => {
  const store = fakeStore();
  const run: LogonRunner = async () => ({ code: 0, out: 'OK' });
  const a = sessionHandlers({ store, run });
  assert.equal(a.session().login, undefined);
  const s = await a.signIn(`${process.env.USERDOMAIN}\\${process.env.USERNAME}`, 'x', true);
  assert.ok(s.login);
  // Próxima abertura: entra direto.
  assert.equal(sessionHandlers({ store, run }).session().login, s.login);
  // Sair: a próxima abertura pede de novo.
  a.signOut();
  assert.equal(sessionHandlers({ store, run }).session().login, undefined);
  // Sem lembrar: vale só nesta abertura.
  await a.signIn(`${process.env.USERDOMAIN}\\${process.env.USERNAME}`, 'x', false);
  assert.equal(sessionHandlers({ store, run }).session().login, undefined);
  // Login lembrado de outro usuário do sistema não vale.
  store.setSetting('sessao:lembrado', { login: 'OUTRO\\bia', sistema: 'OUTRO\\bia' });
  assert.equal(sessionHandlers({ store, run }).session().login, undefined);
});

test('o Windows recusa uma conta local que não existe', { skip: process.platform !== 'win32' && 'só no Windows', timeout: 60_000 }, async () => {
  await assert.rejects(validateWindowsLogin('.\\agentops-teste-nao-existe-123', 'senha-errada', runPowerShell), /incorretos/);
});
