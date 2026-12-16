import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkToken, gitAuthEnv, machineStatus, parseGhStatus, redact, validToken } from '../src/core/github.ts';

const GH_DUAS = `github.com
  ✓ Logged in to github.com account dev-trabalho (keyring)
  - Active account: true
  - Git operations protocol: https
  - Token: gho_************************************

  ✓ Logged in to github.com account dev-pessoal (keyring)
  - Active account: false
  - Git operations protocol: https
`;

test('gh auth status: contas e qual está ativa', () => {
  assert.deepEqual(parseGhStatus(GH_DUAS), [{ login: 'dev-trabalho', ativa: true }, { login: 'dev-pessoal', ativa: false }]);
  // Formato antigo, sem "Active account".
  assert.deepEqual(parseGhStatus('github.com\n  ✓ Logged in to github.com as velho (oauth_token)\n'), [{ login: 'velho', ativa: true }]);
  assert.deepEqual(parseGhStatus('You are not logged into any GitHub hosts.'), []);
});

test('login da máquina: usuário pelo gh api, nome do Git, e gh ausente', async () => {
  const capture = async (bin: string, args: string[]) => {
    if (bin === 'git') return { code: 0, out: args.includes('user.name') ? 'Dev Exemplo\n' : 'dev@exemplo.com\n' };
    if (args[0] === 'auth') return { code: 0, out: GH_DUAS };
    return { code: 0, out: '{"login":"dev-trabalho","name":"Dev Exemplo","avatar":"https://exemplo/a.png"}' };
  };
  const s = await machineStatus(capture);
  assert.equal(s.usuario?.login, 'dev-trabalho');
  assert.equal(s.usuario?.nome, 'Dev Exemplo');
  assert.deepEqual(s.git, { nome: 'Dev Exemplo', email: 'dev@exemplo.com' });
  const semGh = await machineStatus(async (bin) => (bin === 'git' ? { code: 0, out: '' } : { code: -1, out: '' }));
  assert.equal(semGh.gh, false);
  assert.match(semGh.erro!, /não está instalado/);
});

test('token: formato, conferência no GitHub e escopos', async () => {
  assert.equal(validToken('ghp_' + 'a'.repeat(36)), true);
  assert.equal(validToken('senha com espaço'), false);
  const ok = await checkToken('t', (async () => new Response(JSON.stringify({ login: 'dev', name: null }), { status: 200, headers: { 'x-oauth-scopes': 'repo, read:org' } })) as typeof fetch);
  assert.deepEqual(ok, { usuario: { login: 'dev', nome: undefined, avatar: undefined }, escopos: ['repo', 'read:org'] });
  const recusado = await checkToken('t', (async () => new Response('', { status: 401 })) as typeof fetch);
  assert.match(recusado.erro!, /recusou o token/);
});

test('git: token vai por variável de ambiente só para o github.com, e some das mensagens', () => {
  const tok = 'ghp_' + 'x'.repeat(36);
  const env = gitAuthEnv(tok);
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
  assert.ok(!Object.values(env).some((v) => v.includes(tok)), 'o token só aparece codificado no cabeçalho');
  assert.equal(redact(`fatal: falhou com ${tok}`), 'fatal: falhou com ***');
  assert.equal(redact(`header: ${env.GIT_CONFIG_VALUE_0}`), 'header: AUTHORIZATION: basic ***');
});
