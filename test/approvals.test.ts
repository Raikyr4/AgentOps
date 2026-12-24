import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { claudeApprovalSettings, codexApprovalRules, DEFAULT_APPROVAL_COMMANDS, matchesApprovalCommand, parseApprovalCommands } from '../src/engine/approvals.ts';
import { PYTHON_APPROVAL_PREFIXES } from '../src/shared/support-tools.ts';
import { runTurn } from '../src/engine/run.ts';
import { Store } from '../src/core/db.ts';
import { Runner, type PendingApproval, type RunEvent } from '../src/core/runner.ts';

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

test('aprovação dos scripts Python das ferramentas do time de suporte: prefixo de uma palavra só', () => {
  const lista = parseApprovalCommands([...DEFAULT_APPROVAL_COMMANDS, ...PYTHON_APPROVAL_PREFIXES]);
  assert.deepEqual(lista.slice(-3), ['python', 'python3', 'py']);
  assert.equal(matchesApprovalCommand('python -I "C:/x/skills/verificador-de-sql/verificar_sql.py" a.sql', lista), true);
  assert.equal(matchesApprovalCommand('py -3 x.py', lista), true);
  assert.equal(matchesApprovalCommand('python3 x.py', lista), true);
  assert.equal(matchesApprovalCommand('pytest -q', lista), false, 'prefixo é o programa inteiro');
  assert.match(claudeApprovalSettings(lista, true), /"PowerShell\(python \*\)"/);
  assert.match(codexApprovalRules(lista), /prefix_rule\(pattern=\[\["py","py\.exe","py\.cmd","py\.bat"\]\], decision="prompt"\)/);
});

for (const approved of [true, false]) {
  test(`claude: gravação protegida vira pedido de aprovação no Editar (${approved ? 'aprovada' : 'negada'})`, { timeout: 10_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agentops-write-test-'));
    const bin = fileURLToPath(new URL('./fixtures/write-cli.mjs', import.meta.url));
    const pedidos: [string | undefined, string][] = [];
    let final: string | undefined;
    let recusas: unknown;
    for await (const ev of runTurn({ engine: 'claude', bin, cwd: dir, permission: 'editar', approvalCommands: DEFAULT_APPROVAL_COMMANDS, prompt: 'Crie a skill' })) {
      if (ev.type === 'error') assert.fail(ev.message);
      if (ev.type === 'approval') {
        pedidos.push([ev.kind, ev.command]);
        ev.respond(approved);
      }
      if (ev.type === 'done') {
        final = ev.text;
        recusas = ev.denials;
      }
    }
    // O git push no Editar é negado sem perguntar: comandos só pedem aprovação no nível Comandos.
    assert.deepEqual(pedidos, [['arquivo', '/proj/.claude/skills/nova/SKILL.md']]);
    assert.equal(final, `${approved ? 'allow' : 'deny'},deny`);
    assert.deepEqual(recusas, [{ tool: 'Bash', detail: 'git push' }]);
  });
}

for (const [nivel, pede] of [['editar', true], ['comandos', true], ['leitura', false]] as const) {
  test(`runner: gravação protegida ${pede ? 'pede aprovação' : 'é negada sem perguntar'} no nível ${nivel}, e o que foi recusado aparece na conversa`, async () => {
    const store = new Store(':memory:');
    const project = store.addProject('Teste', process.cwd());
    const chat = store.createChat(project.id, { tipo: 'direto', motor: 'claude' });
    let decision: boolean | undefined;
    const pedidos: PendingApproval[] = [];
    const runner: Runner = new Runner({
      store, config: () => ({ agents: [], skills: [], workflows: [], problemas: [] }),
      accountDir: async () => undefined, permissionCeiling: () => nivel, approvalTimeoutMs: 2_000,
      runTurn: async function* () {
        yield { type: 'approval', kind: 'arquivo', command: '/proj/.claude/skills/nova/SKILL.md', cwd: process.cwd(), signal: new AbortController().signal,
          respond: (approved) => { decision = approved; } };
        yield { type: 'done', text: 'Fim', denials: [{ tool: 'Bash', detail: 'npm test' }] };
      },
      emit: (ev: RunEvent) => {
        if (ev.tipo !== 'approval' || !ev.pedido) return;
        pedidos.push(ev.pedido);
        runner.answerApproval(chat.id, ev.pedido.id, true);
      },
    });
    await runner.send(chat.id, 'Crie a skill');
    assert.equal(decision, pede);
    assert.deepEqual(pedidos.map((p) => [p.tipo, p.comando]), pede ? [['arquivo', '/proj/.claude/skills/nova/SKILL.md']] : []);
    const info = store.listMessages(chat.id).filter((m) => m.papel === 'info').map((m) => m.texto);
    assert.ok(info.some((t) => /recusou neste turno: Bash \(npm test\)\./.test(t)), info.join(' | '));
    store.close();
  });
}
