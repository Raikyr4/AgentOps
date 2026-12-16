import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DEFAULT_APPROVAL_COMMANDS, matchesApprovalCommand, parseApprovalCommands } from '../src/engine/approvals.ts';
import { runTurn } from '../src/engine/run.ts';
import { Store } from '../src/core/db.ts';
import { Runner, type RunEvent } from '../src/core/runner.ts';

test('prefixos locais reconhecem comandos simples, executáveis Windows e wrappers dos CLIs', () => {
  assert.deepEqual(parseApprovalCommands([' git  push ', 'git push', 'gh pr create']), ['git push', 'gh pr create']);
  assert.throws(() => parseApprovalCommands(['git push && whoami']));
  assert.throws(() => parseApprovalCommands([]));
  for (const command of [
    'git push', 'az repos pr create --title MeuPR', 'git.exe push origin main', '"C:\\Program Files\\Git\\git.exe" push',
    '/bin/bash -lc \'git push origin main\'', '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "gh pr create"',
  ]) assert.equal(matchesApprovalCommand(command, DEFAULT_APPROVAL_COMMANDS), true, command);
  for (const command of ['git pushy', 'echo -c "git push"', 'echo C:/git push', 'git push origin main && dir', 'git push "$(whoami)"']) {
    assert.equal(matchesApprovalCommand(command, DEFAULT_APPROVAL_COMMANDS), false, command);
  }
});

for (const engine of ['claude', 'codex'] as const) {
  for (const approved of [true, false]) {
    test(`${engine} transmite a decisão ${approved ? 'uma vez' : 'negativa'} pelo protocolo do CLI`, { timeout: 10_000 }, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'agentops-approval-test-'));
      const bin = fileURLToPath(new URL('./fixtures/approval-cli.mjs', import.meta.url));
      let requests = 0;
      let final: string | undefined;
      for await (const ev of runTurn({
        engine, bin, cwd: dir, accountDir: dir, permission: 'comandos', approvalCommands: DEFAULT_APPROVAL_COMMANDS,
        sessionId: 'sessao-1', prompt: 'Confirme somente na interface',
      })) {
        if (ev.type === 'error') assert.fail(ev.message);
        if (ev.type === 'approval') {
          requests++;
          assert.equal(ev.command, 'git push origin main');
          ev.respond(approved);
        }
        if (ev.type === 'done') final = ev.text;
      }
      assert.equal(requests, 1);
      assert.equal(final, engine === 'claude' ? approved ? 'allow' : 'deny' : approved ? 'accept' : 'decline');
    });
  }
}

test('aviso de regras ignoradas impede o Codex de iniciar o turno e limpa a regra temporária', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentops-approval-test-'));
  const bin = fileURLToPath(new URL('./fixtures/approval-cli.mjs', import.meta.url));
  const events = [];
  for await (const ev of runTurn({
    engine: 'codex', bin, cwd: dir, accountDir: dir, permission: 'comandos', approvalCommands: DEFAULT_APPROVAL_COMMANDS,
    sessionId: 'sessao-1', model: 'simular-regra-invalida', prompt: 'Confirme somente na interface',
  })) events.push(ev);
  assert.deepEqual(events.map((ev) => ev.type), ['error']);
  const error = events[0];
  assert.ok(error?.type === 'error');
  assert.match(error.message, /não conseguiu carregar a política/);
  assert.deepEqual(readdirSync(join(dir, 'rules')), []);
});

for (const action of ['aprovar', 'negar', 'cancelar', 'fechar', 'expirar'] as const) {
  test(`runner: ${action} resolve somente o pedido atual`, async () => {
    const store = new Store(':memory:');
    const project = store.addProject('Teste', process.cwd());
    const chat = store.createChat(project.id, { tipo: 'direto', motor: 'claude' });
    let decision: boolean | undefined;
    const runner = new Runner({
      store, config: () => ({ agents: [], skills: [], workflows: [], problemas: [] }),
      accountDir: async () => undefined, permissionCeiling: () => 'comandos', approvalTimeoutMs: 25,
      runTurn: async function* () {
        yield { type: 'approval', command: 'gh pr create', cwd: process.cwd(), signal: new AbortController().signal,
          respond: (approved) => { decision = approved; } };
        yield { type: 'done', text: 'Fim' };
      },
      emit: (ev: RunEvent) => {
        if (ev.tipo !== 'approval' || !ev.pedido) return;
        assert.equal(runner.pendingApproval(chat.id)?.id, ev.pedido.id);
        assert.equal(runner.answerApproval(chat.id, 'pedido-antigo', true), false);
        if (action === 'aprovar' || action === 'negar') {
          assert.equal(runner.answerApproval(chat.id, ev.pedido.id, action === 'aprovar'), true);
          assert.equal(runner.answerApproval(chat.id, ev.pedido.id, true), false);
        } else if (action === 'cancelar') runner.cancel(chat.id);
        else if (action === 'fechar') runner.denyApprovals();
      },
    });
    await runner.send(chat.id, 'Abra um PR');
    assert.equal(decision, action === 'aprovar');
    assert.equal(runner.pendingApproval(chat.id), undefined);
    store.close();
  });
}
