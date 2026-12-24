// CLI falso do Claude no modo host: pede para gravar numa pasta protegida e devolve, no resultado, o que o AgentOps respondeu.
// Com --allowedTools sem Bash, pede também um comando da lista (o AgentOps nega sem perguntar fora do Comandos).
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

const print = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const argv = process.argv.slice(2);
assert.equal(argv[argv.indexOf('--permission-prompt-tool') + 1], 'stdio');
const respostas = [];

for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.type === 'control_request') {
    print({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: {} } });
  } else if (msg.type === 'user') {
    print({ type: 'control_request', request_id: 'gravar', request: {
      subtype: 'can_use_tool', tool_name: 'Write', tool_use_id: 't1', input: { file_path: '/proj/.claude/skills/nova/SKILL.md', content: 'ok' },
    } });
  } else if (msg.type === 'control_response' && msg.response.request_id === 'gravar') {
    respostas.push(msg.response.response.behavior);
    print({ type: 'control_request', request_id: 'comando', request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't2', input: { command: 'git push' } } });
  } else if (msg.type === 'control_response' && msg.response.request_id === 'comando') {
    respostas.push(msg.response.response.behavior);
    print({ type: 'result', subtype: 'success', result: respostas.join(','), permission_denials: [
      { tool_name: 'Bash', tool_use_id: 't2', tool_input: { command: 'git push' } },
    ] });
    break;
  }
}
