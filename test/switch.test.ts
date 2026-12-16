import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseAccount } from '../src/engine/switch.ts';
import type { AccountsFile } from '../src/engine/accounts.ts';
import type { UsageInfo } from '../src/engine/usage.ts';

const data: AccountsFile = { claude: { default: 'c1', accounts: { c1: '/c1', c2: '/c2', c3: '/c3' } } };
const usage = (pcts: Record<string, number | 'erro'>) => async (dir?: string): Promise<UsageInfo> => {
  const p = pcts[dir ?? ''];
  return p === 'erro' || p === undefined
    ? { motor: 'claude', janelas: [], erro: 'sem login', lidoEm: 0 }
    : { motor: 'claude', janelas: [{ nome: '5 horas', minutos: 300, usadoPct: p }, { nome: 'Semanal', minutos: 10_080, usadoPct: 10 }], lidoEm: 0 };
};

test('troca: padrão com folga fica na padrão', async () => {
  const c = await chooseAccount(data, 'claude', usage({ '/c1': 50, '/c2': 0 }));
  assert.deepEqual(c, { dir: '/c1', nome: 'c1' });
});

test('troca: padrão no limite vai para a próxima logada com folga, com aviso', async () => {
  const c = await chooseAccount(data, 'claude', usage({ '/c1': 93, '/c2': 'erro', '/c3': 20 }));
  assert.equal(c.dir, '/c3');
  assert.match(c.aviso!, /"c1".*93%.*"c3"/);
});

test('troca: prefere a conta da sessão atual, sem novo aviso', async () => {
  const c = await chooseAccount(data, 'claude', usage({ '/c1': 95, '/c2': 10, '/c3': 10 }), { preferir: '/c3' });
  assert.equal(c.dir, '/c3');
  assert.equal(c.aviso, undefined);
});

test('troca: limite configurável e todas no limite ficam na padrão', async () => {
  assert.equal((await chooseAccount(data, 'claude', usage({ '/c1': 75, '/c2': 0 }), { limite: 70 })).dir, '/c2');
  assert.deepEqual(await chooseAccount(data, 'claude', usage({ '/c1': 99, '/c2': 95, '/c3': 91 })), { dir: '/c1', nome: 'c1' });
});

test('troca: uma conta só ou sem leitura não troca', async () => {
  const uma: AccountsFile = { codex: { default: 'p', accounts: { p: '/p' } } };
  assert.deepEqual(await chooseAccount(uma, 'codex', usage({})), { dir: '/p', nome: 'p' });
  assert.deepEqual(await chooseAccount(data, 'claude', usage({ '/c1': 'erro', '/c2': 0 })), { dir: '/c1', nome: 'c1' });
  assert.deepEqual(await chooseAccount({}, 'claude', usage({})), {});
});
