import { createInterface } from 'node:readline';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const codex = process.argv.includes('app-server');
const print = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const cwd = process.cwd();
const command = 'git push origin main';
const threadId = 'sessao-1';
const turnId = 'turno-1';
let unmatched = false;

for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (codex) {
    if (msg.method === 'initialize') print({ id: msg.id, result: {} });
    else if (msg.method === 'thread/start' || msg.method === 'thread/resume') {
      const guarded = msg.params.sandbox !== 'danger-full-access';
      if (guarded) {
        const folder = join(process.env.CODEX_HOME, 'rules');
        const files = readdirSync(folder).filter((name) => name.endsWith('.rules'));
        assert.equal(files.length, 1);
        assert.match(readFileSync(join(folder, files[0]), 'utf8'), /"push".*decision="prompt"/);
        assert.equal(msg.params.config.sandbox_workspace_write.network_access, false);
      }
      assert.equal(msg.params.threadId, threadId);
      const sandbox = { 'workspace-write': 'workspaceWrite', 'read-only': 'readOnly', 'danger-full-access': 'dangerFullAccess' }[msg.params.sandbox];
      print({ id: msg.id, result: { thread: { id: threadId }, sandbox: { type: sandbox, networkAccess: false },
        approvalPolicy: msg.params.approvalPolicy, approvalsReviewer: msg.params.approvalsReviewer } });
      if (msg.params.model === 'simular-regra-invalida') print({
        method: 'configWarning', params: { summary: 'Error parsing rules; custom rules not applied.', path: 'broken.rules' },
      });
    } else if (msg.method === 'config/read') {
      print({ id: msg.id, result: {} });
    } else if (msg.method === 'turn/start') {
      assert.equal(readdirSync(join(process.env.CODEX_HOME, 'rules')).length, 0);
      assert.equal(msg.params.input[0].text, 'Confirme somente na interface');
      print({ id: msg.id, result: {} });
      print({ method: 'turn/started', params: { threadId, turn: { id: turnId } } });
      print({ id: 'unexpected', method: 'item/commandExecution/requestApproval', params: { threadId, turnId, command: 'echo inesperado', cwd } });
    } else if (msg.id === 'unexpected') {
      assert.equal(msg.result.decision, 'decline');
      print({ id: 'allowed', method: 'item/commandExecution/requestApproval', params: { threadId, turnId, kind: 'command', command, cwd } });
    } else if (msg.id === 'allowed') {
      print({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: 'texto', delta: msg.result.decision } });
      print({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
      break;
    }
  } else if (msg.type === 'control_request') {
    assert.equal(msg.request.subtype, 'initialize');
    const settings = JSON.parse(process.argv[process.argv.indexOf('--settings') + 1]);
    assert.ok(settings.permissions.ask.includes('PowerShell(git push *)'));
    print({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: {} } });
  } else if (msg.type === 'user') {
    assert.equal(msg.message.content, 'Confirme somente na interface');
    print({ type: 'control_request', request_id: 'unexpected', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: join(process.env.CLAUDE_CONFIG_DIR, '.credentials.json'), content: 'x' } } });
  } else if (msg.type === 'control_response' && !unmatched) {
    assert.equal(msg.response.request_id, 'unexpected');
    assert.equal(msg.response.response.behavior, 'deny');
    unmatched = true;
    print({ type: 'control_request', request_id: 'allowed', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command } } });
  } else if (msg.type === 'control_response') {
    assert.equal(msg.response.request_id, 'allowed');
    print({ type: 'result', subtype: 'success', result: msg.response.response.behavior });
    break;
  }
}
