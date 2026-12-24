// CLI falso do Claude no modo host: anuncia as skills no início, faz uma pergunta (AskUserQuestion), lê um arquivo fora
// das pastas do turno (com a sugestão de liberar a pasta na sessão e uma de gravar em localSettings, que o AgentOps não repassa)
// e devolve, no resultado, o que o AgentOps respondeu a cada pedido.
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

const print = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const argv = process.argv.slice(2);
assert.equal(argv[argv.indexOf('--permission-prompt-tool') + 1], 'stdio');
const fora = process.env.HOST_CLI_FORA;
// Caminho no formato das regras do CLI: //c/Users/... no Windows, /home/... no resto.
const regra = (p) => (/^[a-z]:/i.test(p) ? `//${p[0].toLowerCase()}${p.slice(2).replace(/\\/g, '/')}` : p);
const respostas = [];
const pergunta = { question: 'Qual ambiente?', header: 'Ambiente', multiSelect: false, options: [{ label: 'Homologação', description: 'hml' }, { label: 'Produção' }] };

for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.type === 'control_request') {
    print({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: {} } });
  } else if (msg.type === 'user') {
    print({ type: 'system', subtype: 'init', session_id: 'sessao-host', skills: ['configurar', { name: 'claude-da-maquina:revisar' }] });
    print({ type: 'control_request', request_id: 'pergunta', request: {
      subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 't1', requires_user_interaction: true, input: { questions: [pergunta] },
    } });
  } else if (msg.type === 'control_response' && msg.response.request_id === 'pergunta') {
    const r = msg.response.response;
    respostas.push(r.behavior === 'allow' ? `resposta=${r.updatedInput.answers[pergunta.question]}` : 'pergunta negada');
    print({ type: 'control_request', request_id: 'leitura', request: {
      subtype: 'can_use_tool', tool_name: 'Read', tool_use_id: 't2', input: { file_path: `${fora}/config.json` },
      decision_reason: 'Path is outside allowed working directories',
      permission_suggestions: [
        { type: 'addRules', rules: [{ toolName: 'Read', ruleContent: `${regra(fora)}/**` }], behavior: 'allow', destination: 'session' },
        { type: 'addRules', rules: [{ toolName: 'Read', ruleContent: '//c/**' }], behavior: 'allow', destination: 'localSettings' },
      ],
    } });
  } else if (msg.type === 'control_response' && msg.response.request_id === 'leitura') {
    const r = msg.response.response;
    respostas.push(r.behavior === 'allow' ? `leitura liberada (${(r.updatedPermissions ?? []).map((p) => p.destination).join('+') || 'só esta vez'})` : 'leitura negada');
    // A pergunta respondida no cartão e um comando que a permissão recusou: o aviso de recusas mostra só o segundo.
    print({ type: 'result', subtype: 'success', session_id: 'sessao-host', result: respostas.join('; '), permission_denials: [
      { tool_name: 'AskUserQuestion', tool_use_id: 't1', tool_input: {} },
      { tool_name: 'Bash', tool_use_id: 't9', tool_input: { command: 'claude mcp list' } },
    ] });
    break;
  }
}
