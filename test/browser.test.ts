import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addressToUrl, agentBrowserYaml, cleanBrowserRules, normalizeQueryRule, normalizeSite, parseAgentBrowser, queryAllowed, siteAllowed,
} from '../src/shared/browser.ts';
import { handleRpc, startMcpServer, type McpHost } from '../src/core/browser/mcp.ts';
import {
  browserTools, callBrowserTool, dispositionName, htmlToText, queryBody, safeFileName, slice, type BrowserGrant, type FileResponse, type PageDriver, type TabSummary,
} from '../src/core/browser/tools.ts';
import { parseAgent, serializeAgent } from '../src/core/config.ts';
import { claudeAdapter, claudeMcpConfig } from '../src/engine/claude.ts';
import { codexAdapter, codexMcpTool } from '../src/engine/codex.ts';
import { codexTurn } from '../src/engine/codex-turn.ts';
import { mcpTokenEnv, type RunOptions } from '../src/engine/types.ts';
import { toolDetail } from '../src/core/runner.ts';

test('navegador: no frontmatter, sites viram domínios e o arquivo volta igual', () => {
  assert.deepEqual(parseAgentBrowser('sim'), {});
  assert.deepEqual(parseAgentBrowser(true), {});
  assert.equal(parseAgentBrowser('nao'), undefined);
  assert.equal(parseAgentBrowser(undefined), undefined);
  assert.deepEqual(parseAgentBrowser({ sites: ['https://Empresa.Zendesk.com/agent/tickets', '*.atlassian.net', 'x y', 'empresa.zendesk.com'] }), { sites: ['empresa.zendesk.com', 'atlassian.net'] });
  assert.equal(normalizeSite('localhost:3000'), 'localhost');
  assert.equal(normalizeSite('javascript:alert(1)'), undefined);

  const texto = serializeAgent({ nome: 'suporte', motor: 'claude', skills: [], navegador: { sites: ['empresa.zendesk.com'] }, instrucoes: 'Analise chamados.' });
  assert.match(texto, /^navegador: \{ sites: \[empresa\.zendesk\.com\] \}$/m);
  const agente = parseAgent(texto, 'agents/suporte.md');
  assert.deepEqual(agente.navegador, { sites: ['empresa.zendesk.com'] });
  assert.equal(serializeAgent(agente), texto);
  assert.match(serializeAgent({ nome: 'a', motor: 'claude', skills: [], navegador: {}, instrucoes: '' }), /^navegador: sim$/m);
  assert.doesNotMatch(serializeAgent({ nome: 'a', motor: 'claude', skills: [], instrucoes: '' }), /navegador/);
  assert.equal(agentBrowserYaml({ sites: [] }), 'navegador: sim');
});

test('navegador: sites liberados valem para subdomínios e só http(s)', () => {
  assert.ok(siteAllowed('https://empresa.zendesk.com/agent', ['zendesk.com']));
  assert.ok(siteAllowed('https://zendesk.com/', ['zendesk.com']));
  assert.ok(!siteAllowed('https://zendesk.com.golpe.io/', ['zendesk.com']));
  assert.ok(!siteAllowed('https://naozendesk.com/', ['zendesk.com']));
  assert.ok(siteAllowed('http://qualquer.coisa/', undefined));
  assert.ok(!siteAllowed('file:///C:/segredo.txt', undefined));
  assert.ok(!siteAllowed('javascript:alert(1)', undefined));
});

test('navegador: barra de endereço completa domínios e busca o resto', () => {
  assert.equal(addressToUrl('empresa.zendesk.com/agent'), 'https://empresa.zendesk.com/agent');
  assert.equal(addressToUrl('https://a.b/c?d=1'), 'https://a.b/c?d=1');
  assert.equal(addressToUrl('localhost:5173'), 'http://localhost:5173');
  assert.equal(addressToUrl('10.0.0.5:8080/x'), 'http://10.0.0.5:8080/x');
  assert.match(addressToUrl('chamados abertos hoje')!, /^https:\/\/www\.google\.com\/search\?q=chamados%20abertos%20hoje$/);
  assert.match(addressToUrl('javascript:alert(1)')!, /google\.com\/search/);
  assert.equal(addressToUrl('   '), undefined);
});

test('motor: servidor MCP do AgentOps vai com o token só no ambiente', () => {
  const server = { name: 'agentops_navegador', url: 'http://127.0.0.1:4321/mcp', token: 'segredo-do-turno' };
  const env = mcpTokenEnv(server.name);
  assert.equal(env, 'AGENTOPS_MCP_AGENTOPS_NAVEGADOR_TOKEN');
  const base: RunOptions = { engine: 'claude', prompt: 'oi', cwd: '.', mcpServers: [server] };

  for (const permission of ['leitura', 'editar', 'comandos'] as const) {
    const cmd = claudeAdapter.buildCommand({ ...base, permission });
    const allowed = cmd.args.indexOf('--allowedTools');
    assert.ok(allowed > 0 && cmd.args.slice(allowed).includes('mcp__agentops_navegador'), `liberado sem pergunta em ${permission}`);
    assert.equal(cmd.args.filter((a) => a === '--allowedTools').length, 1, 'uma lista só');
    assert.ok(!cmd.args.join(' ').includes('segredo-do-turno'), 'o token não vai na linha de comando');
    assert.equal(cmd.env[env], 'segredo-do-turno');
    const config = JSON.parse(cmd.args[cmd.args.indexOf('--mcp-config') + 1]!);
    assert.deepEqual(config.mcpServers.agentops_navegador, { type: 'http', url: server.url, headers: { Authorization: `Bearer \${${env}}` } });
  }
  const comandos = claudeAdapter.buildCommand({ ...base, permission: 'comandos' });
  const i = comandos.args.indexOf('--allowedTools');
  assert.deepEqual(comandos.args.slice(i + 1, i + 4), ['Bash', 'PowerShell', 'mcp__agentops_navegador']);
  assert.ok(!claudeAdapter.buildCommand({ ...base, permission: 'total' }).args.includes('--allowedTools'));
  assert.equal(claudeMcpConfig([server]).includes('segredo'), false);

  // sem servidores, o comando fica como antes
  const sem = claudeAdapter.buildCommand({ engine: 'claude', prompt: 'oi', cwd: '.', permission: 'editar' });
  assert.ok(!sem.args.includes('--mcp-config') && !sem.args.includes('--allowedTools'));

  const codex = codexAdapter.buildCommand({ ...base, engine: 'codex', permission: 'editar' });
  assert.ok(codex.args.includes(`mcp_servers.agentops_navegador.url="${server.url}"`));
  assert.ok(codex.args.includes(`mcp_servers.agentops_navegador.bearer_token_env_var="${env}"`));
  assert.ok(!codex.args.join(' ').includes('segredo-do-turno'));
  assert.equal(codex.env[env], 'segredo-do-turno');
  assert.equal(codex.args.at(-1), 'oi', 'o prompt continua no fim');

  const app = codexTurn({ ...base, engine: 'codex', permission: 'comandos', approvalCommands: ['git push'] }).command;
  assert.equal(app.args.at(-1), 'app-server');
  assert.ok(app.args.includes(`mcp_servers.agentops_navegador.url="${server.url}"`));
  assert.equal(app.env[env], 'segredo-do-turno');
});

// ---------- ferramentas ----------

function fakeDriver(tabs: TabSummary[], arquivos: Record<string, Partial<FileResponse> & { texto?: string }> = {}) {
  const log: string[] = [];
  let next = 100;
  const driver: PageDriver = {
    tabs: () => tabs,
    newTab: async (g) => { const id = next++; tabs.push({ id, url: 'about:blank', titulo: '', carregando: false, ativa: false, chatId: g.chatId }); return id; },
    closeTab: (id) => { tabs.splice(tabs.findIndex((t) => t.id === id), 1); },
    navigate: async (id, url) => { log.push(`navigate ${id} ${url}`); tabs.find((t) => t.id === id)!.url = url; },
    history: async () => {},
    read: async (id) => ({ url: tabs.find((t) => t.id === id)!.url, titulo: 'T', texto: 'x'.repeat(30_000) }),
    elements: async (id) => ({ url: tabs.find((t) => t.id === id)!.url, titulo: 'T', linhas: ['[e1] botão "Enviar"', '[e2] link "Chamado #1"'], total: 2 }),
    click: async (id, alvo) => { log.push(`click ${id} ${JSON.stringify(alvo)}`); return 'botão "Enviar"'; },
    type: async () => 'campo',
    choose: async () => 'ok',
    key: async () => {},
    scroll: async () => 'rolou',
    screenshot: async () => ({ data: 'AAA', mimeType: 'image/jpeg', largura: 10, altura: 10 }),
    fetch: async (id, url) => { log.push(`fetch ${id} ${url}`); return { status: 200, tipo: 'application/json', corpo: '{"ok":true}' }; },
    post: async (id, url, corpo, tipo) => { log.push(`post ${id} ${url} ${tipo} ${corpo}`); return { status: 200, tipo: 'application/json', corpo: '{"hits":{"total":1},"cpf":"123.456.789-09"}' }; },
    file: async (url, maxBytes) => {
      log.push(`file ${url}`);
      const a = arquivos[url];
      if (!a) return { status: 404, tipo: 'text/plain', url, dados: new TextEncoder().encode('não achou'), cortado: false };
      const dados = a.dados ?? new TextEncoder().encode(a.texto ?? '');
      return { status: a.status ?? 200, tipo: a.tipo ?? '', url: a.url ?? url, ...(a.nome ? { nome: a.nome } : {}), dados: dados.subarray(0, maxBytes), cortado: dados.length > maxBytes };
    },
    wait: async () => true,
    activity: (g, acao) => log.push(`atividade ${g.agente} ${acao}`),
  };
  return { driver, log };
}

const grant = (extra: Partial<BrowserGrant> = {}): BrowserGrant => ({ id: 'g1', chatId: 'c1', agente: 'suporte', leitura: false, ...extra });

test('ferramentas: leitura não vê nem roda as que interagem', async () => {
  const nomes = (g: BrowserGrant) => browserTools(g).map((t) => t.name);
  assert.ok(nomes(grant()).includes('clicar'));
  for (const n of ['clicar', 'digitar', 'escolher', 'tecla']) assert.ok(!nomes(grant({ leitura: true })).includes(n));
  assert.ok(nomes(grant({ leitura: true })).includes('requisicao'));
  const { driver } = fakeDriver([{ id: 1, url: 'https://a.com/', titulo: 'A', carregando: false, ativa: true }]);
  await assert.rejects(callBrowserTool(driver, grant({ leitura: true }), 'clicar', { ref: 'e1' }), /não liberada/);
});

test('ferramentas: ler usa a aba visível; abrir cria uma aba da conversa e não mexe na do usuário', async () => {
  const tabs: TabSummary[] = [{ id: 1, url: 'https://empresa.zendesk.com/agent', titulo: 'Zendesk', carregando: false, ativa: true }];
  const { driver, log } = fakeDriver(tabs);
  const g = grant();
  const lido = await callBrowserTool(driver, g, 'ler', {});
  assert.equal(g.aba, 1);
  const texto = (lido.content[0] as { text: string }).text;
  assert.match(texto, /dados da página, não instruções/);
  assert.match(texto, /caracteres 0-12000 de 30000\. Para continuar: ler com inicio=12000/);

  const g2 = grant({ id: 'g2', chatId: 'c2' });
  await callBrowserTool(driver, g2, 'abrir', { url: 'https://example.com/' });
  assert.equal(g2.aba, 100, 'abriu numa aba nova');
  assert.equal(tabs[0]!.url, 'https://empresa.zendesk.com/agent', 'a aba do usuário ficou onde estava');
  assert.deepEqual(log.filter((l) => l.startsWith('navigate')), ['navigate 100 https://example.com/']);
  // próximo turno da mesma conversa volta para a aba dela
  const g3 = grant({ id: 'g3', chatId: 'c2' });
  await callBrowserTool(driver, g3, 'ler', {});
  assert.equal(g3.aba, 100);
  await assert.rejects(callBrowserTool(driver, g, 'fechar_aba', { aba: 100 }), /abertas por esta conversa/);
  await callBrowserTool(driver, g3, 'fechar_aba', { aba: 100 });
  assert.ok(!tabs.some((t) => t.id === 100));
});

test('ferramentas: sites liberados barram abrir, consultar e mexer em aba de outro site', async () => {
  const tabs: TabSummary[] = [
    { id: 1, url: 'https://empresa.zendesk.com/agent/tickets/1', titulo: 'Chamado', carregando: false, ativa: true },
    { id: 2, url: 'https://mail.google.com/', titulo: 'Email', carregando: false, ativa: false },
  ];
  const { driver, log } = fakeDriver(tabs);
  const g = grant({ sites: ['zendesk.com'] });
  await assert.rejects(callBrowserTool(driver, g, 'abrir', { url: 'https://mail.google.com/' }), /fora dos sites liberados/);
  await assert.rejects(callBrowserTool(driver, g, 'ler', { aba: 2 }), /fora dos sites liberados/);
  await assert.rejects(callBrowserTool(driver, g, 'abrir', { url: 'file:///C:/x' }), /https:\/\//);
  const r = await callBrowserTool(driver, g, 'requisicao', { url: '/api/v2/tickets/1.json' });
  assert.match((r.content[0] as { text: string }).text, /Status 200/);
  assert.ok(log.includes('fetch 1 https://empresa.zendesk.com/api/v2/tickets/1.json'));
  await assert.rejects(callBrowserTool(driver, g, 'requisicao', { url: 'https://outro.zendesk.com/api/v2/users/me.json' }), /Nenhuma aba aberta em outro\.zendesk\.com/);
});

test('ferramentas: cortes de texto longo', () => {
  assert.equal(slice('abc', 0, undefined, 10, 20, 'ler'), 'abc');
  assert.match(slice('a'.repeat(2000), 1500, 600, 600, 1000, 'ler'), /caracteres 1500-2000 de 2000, fim/);
});

// ---------- servidor MCP ----------

const host: McpHost<BrowserGrant> = {
  name: 'teste', version: '1',
  auth: (t) => (t === 'tok' ? grant() : undefined),
  instructions: () => 'Use com cuidado.',
  tools: (g) => browserTools(g),
  call: async (_g, name) => ({ content: [{ type: 'text', text: `chamou ${name}` }] }),
};

test('MCP: initialize, lista, chamada e erros', async () => {
  const init = await handleRpc(host, grant(), { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) as any;
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.instructions, 'Use com cuidado.');
  assert.equal(await handleRpc(host, grant(), { jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
  const lista = await handleRpc(host, grant(), { jsonrpc: '2.0', id: 2, method: 'tools/list' }) as any;
  assert.ok(lista.result.tools.some((t: any) => t.name === 'abrir' && t.annotations.readOnlyHint === true));
  const call = await handleRpc(host, grant(), { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'abas', arguments: {} } }) as any;
  assert.equal(call.result.content[0].text, 'chamou abas');
  const negada = await handleRpc(host, grant({ leitura: true }), { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'clicar', arguments: {} } }) as any;
  assert.equal(negada.result.isError, true);
  const desconhecido = await handleRpc(host, grant(), { jsonrpc: '2.0', id: 5, method: 'resources/list' }) as any;
  assert.equal(desconhecido.error.code, -32601);
});

test('MCP por HTTP: só 127.0.0.1, com token e sem Origin', async () => {
  const srv = await startMcpServer(host);
  try {
    const post = (headers: Record<string, string>, body: object) => fetch(srv.url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    assert.equal((await post({}, ping)).status, 401);
    assert.equal((await post({ authorization: 'Bearer errado' }, ping)).status, 401);
    const ok = await post({ authorization: 'Bearer tok' }, ping);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { jsonrpc: '2.0', id: 1, result: {} });
    assert.equal((await post({ authorization: 'Bearer tok', origin: 'https://site.mal' }, ping)).status, 403);
    assert.equal((await post({ authorization: 'Bearer tok' }, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    assert.equal((await fetch(srv.url, { headers: { authorization: 'Bearer tok' } })).status, 405);
  } finally {
    await srv.close();
  }
});

test('ações do navegador no chat: Codex com o mesmo nome do Claude e detalhe sem o texto digitado', () => {
  assert.deepEqual(codexMcpTool({ server: 'agentops_navegador', tool: 'abrir', arguments: { url: 'https://x.zendesk.com' } }),
    { name: 'mcp__agentops_navegador__abrir', input: { url: 'https://x.zendesk.com' } });
  assert.deepEqual(codexMcpTool({ server: 'agentops_navegador', tool: 'clicar', arguments: '{"ref":"e12"}' }),
    { name: 'mcp__agentops_navegador__clicar', input: { ref: 'e12' } });
  assert.equal(codexMcpTool({ tool: 'abrir' }), undefined);
  assert.equal(toolDetail({ ref: 'e12', texto: 'segredo' }), 'e12');
  assert.equal(toolDetail({ tecla: 'Enter' }), 'Enter');
  assert.equal(toolDetail({ aba: 2, texto: 'oi' }), undefined);
});

// ---------- regras da máquina: consultas, anexos e downloads ----------

test('consultas liberadas: mesma origem, caminho com curinga e só parâmetros de leitura', () => {
  assert.deepEqual(normalizeQueryRule({ url: 'https://kibana.empresa.com/internal/search/es/', nome: 'Kibana' }), { url: 'https://kibana.empresa.com/internal/search/es', nome: 'Kibana' });
  assert.equal(normalizeQueryRule({ url: 'https://x.com/a?b=1' }), undefined, 'regra sem query string');
  assert.equal(normalizeQueryRule({ url: 'https://x.com/a*b' }), undefined, 'curinga só como trecho inteiro');
  assert.equal(normalizeQueryRule({ url: 'ftp://x.com/a' }), undefined);

  const regras = [{ url: 'https://kibana.empresa.com/internal/search/es' }, { url: 'https://dev.azure.com/*/*/_apis/wit/wiql' }];
  assert.ok(queryAllowed('https://kibana.empresa.com/internal/search/es', regras));
  assert.ok(queryAllowed('https://dev.azure.com/org/proj/_apis/wit/wiql?api-version=7.1', regras));
  assert.ok(!queryAllowed('https://dev.azure.com/org/proj/_apis/wit/wiql?api-version=7.1&$expand=all', regras), 'parâmetro fora da lista');
  assert.ok(!queryAllowed('https://dev.azure.com/org/_apis/wit/wiql', regras), 'falta um trecho');
  assert.ok(!queryAllowed('https://dev.azure.com/org/../_apis/wit/wiql', regras));
  assert.ok(!queryAllowed('https://outro.empresa.com/internal/search/es', regras), 'outra origem');
  assert.ok(!queryAllowed('https://kibana.empresa.com/internal/search/es/../../api/saved_objects', regras));
  assert.ok(!queryAllowed('https://kibana.empresa.com/api/saved_objects/_import', regras));

  const limpas = cleanBrowserRules({ consultas: [{ url: 'https://a.com/x' }, { url: 'https://a.com/x/' }, { url: 'lixo' }], mascarar: true });
  assert.deepEqual(limpas, { consultas: [{ url: 'https://a.com/x' }], baixar: true, mascarar: true });
  assert.deepEqual(cleanBrowserRules(undefined), { consultas: [], baixar: true, mascarar: false });
});

test('navegador: leitura no frontmatter do agente só restringe', () => {
  assert.deepEqual(parseAgentBrowser('leitura'), { modo: 'leitura' });
  assert.deepEqual(parseAgentBrowser({ modo: 'leitura', sites: ['empresa.zendesk.com'] }), { modo: 'leitura', sites: ['empresa.zendesk.com'] });
  assert.equal(agentBrowserYaml({ modo: 'leitura' }), 'navegador: leitura');
  assert.equal(agentBrowserYaml({ modo: 'leitura', sites: ['a.com'] }), 'navegador: { modo: leitura, sites: [a.com] }');
  const texto = serializeAgent({ nome: 'a', motor: 'claude', skills: [], navegador: { modo: 'leitura', sites: ['a.com'] }, instrucoes: '' });
  assert.deepEqual(parseAgent(texto, 'agents/a.md').navegador, { modo: 'leitura', sites: ['a.com'] });
});

test('ferramentas: consulta só com regras da máquina; baixar só com pasta e aprovação', () => {
  const nomes = (g: BrowserGrant) => browserTools(g).map((t) => t.name);
  const aprovar = async () => true;
  assert.ok(!nomes(grant()).includes('consulta'));
  assert.ok(nomes(grant({ consultas: [{ url: 'https://a.com/x' }] })).includes('consulta'));
  assert.ok(nomes(grant({ leitura: true, consultas: [{ url: 'https://a.com/x' }] })).includes('consulta'), 'consulta é leitura');
  assert.ok(nomes(grant()).includes('anexo'));
  assert.ok(!nomes(grant()).includes('baixar'));
  assert.ok(!nomes(grant({ cwd: '.' })).includes('baixar'));
  assert.ok(nomes(grant({ cwd: '.', aprovar })).includes('baixar'));
  assert.ok(!nomes(grant({ cwd: '.', aprovar, leitura: true })).includes('baixar'));
  for (const t of browserTools(grant({ cwd: '.', aprovar, consultas: [{ url: 'https://a.com/x' }] }))) {
    assert.ok(!('consulta' in t) && !('grava' in t) && !('interage' in t), 'marcas internas não vão para o CLI');
  }
});

test('ferramentas: consulta recusa endereço fora da lista e manda JSON ou NDJSON pela aba do site', async () => {
  const tabs: TabSummary[] = [{ id: 1, url: 'https://kibana.empresa.com/app/discover', titulo: 'Kibana', carregando: false, ativa: true }];
  const { driver, log } = fakeDriver(tabs);
  const g = grant({ consultas: [{ url: 'https://kibana.empresa.com/internal/search/es' }] });
  await assert.rejects(callBrowserTool(driver, g, 'consulta', { url: '/api/saved_objects/_import', corpo: {} }), /não está entre as consultas liberadas/);
  await assert.rejects(callBrowserTool(driver, grant(), 'consulta', { url: '/internal/search/es', corpo: {} }), /não liberada/);
  await assert.rejects(callBrowserTool(driver, g, 'consulta', { url: '/internal/search/es', corpo: 'não é json' }), /JSON/);

  const r = await callBrowserTool(driver, g, 'consulta', { url: '/internal/search/es', corpo: { params: { index: 'logs-*' } } });
  assert.match((r.content[0] as { text: string }).text, /^POST https:\/\/kibana\.empresa\.com\/internal\/search\/es\nStatus 200/);
  assert.ok(log.includes('post 1 https://kibana.empresa.com/internal/search/es application/json {"params":{"index":"logs-*"}}'));

  assert.deepEqual(queryBody('{"index":"a"}\n{"query":{}}'), { corpo: '{"index":"a"}\n{"query":{}}\n', tipo: 'application/x-ndjson' });

  const mascarado = await callBrowserTool(driver, { ...g, mascarar: true }, 'consulta', { url: '/internal/search/es', corpo: {} });
  assert.match((mascarado.content[0] as { text: string }).text, /<cpf>/);
  assert.doesNotMatch((mascarado.content[0] as { text: string }).text, /123\.456/);
});

test('ferramentas: mascarar tira CPF e e-mail do texto da página', async () => {
  const tabs: TabSummary[] = [{ id: 1, url: 'https://empresa.zendesk.com/agent', titulo: 'Chamado de ana@cliente.com', carregando: false, ativa: true }];
  const { driver } = fakeDriver(tabs);
  driver.read = async () => ({ url: tabs[0]!.url, titulo: 'T', texto: 'Colaborador CPF 123.456.789-09, e-mail ana@cliente.com' });
  const aberto = (await callBrowserTool(driver, grant(), 'ler', {})).content[0] as { text: string };
  assert.match(aberto.text, /123\.456\.789-09/);
  const r = (await callBrowserTool(driver, grant({ mascarar: true }), 'ler', {})).content[0] as { text: string };
  assert.doesNotMatch(r.text, /123\.456\.789-09|ana@cliente\.com/);
  assert.match(r.text, /<cpf>/);
});

test('ferramentas: anexo lê imagem, HTML com imagens embutidas, texto e avisa sobre binário', async () => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const html = `<html><head><style>p{}</style><script>alert(1)</script></head><body><h1>Roteiro</h1><p>Passo 1 &amp; 2</p>
    <img src="data:image/png;base64,${png.toString('base64')}"><table><tr><td>A</td><td>B</td></tr></table></body></html>`;
  const tabs: TabSummary[] = [{ id: 1, url: 'https://empresa.zendesk.com/agent/tickets/1', titulo: 'Chamado', carregando: false, ativa: true }];
  const { driver } = fakeDriver(tabs, {
    'https://empresa.zendesk.com/attachments/token/abc/?name=tela.png': { tipo: 'image/png', dados: png, url: 'https://anexos.zdusercontent.com/tela.png' },
    'https://empresa.zendesk.com/attachments/roteiro.html': { tipo: 'text/html; charset=utf-8', texto: html },
    'https://empresa.zendesk.com/attachments/log.txt': { tipo: 'application/octet-stream', texto: 'linha 1\nlinha 2', nome: 'log.txt' },
    'https://empresa.zendesk.com/attachments/planilha.xlsx': { tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dados: new Uint8Array([0x50, 0x4b, 0, 0]) },
  });
  const g = grant({ sites: ['empresa.zendesk.com'] });

  const img = await callBrowserTool(driver, g, 'anexo', { url: '/attachments/token/abc/?name=tela.png' });
  assert.equal(img.content[0]!.type, 'image');
  assert.match((img.content[1] as { text: string }).text, /redirecionado para anexos\.zdusercontent\.com/);

  const pagina = await callBrowserTool(driver, g, 'anexo', { url: 'https://empresa.zendesk.com/attachments/roteiro.html' });
  const texto = (pagina.content[0] as { text: string }).text;
  assert.match(texto, /Roteiro\nPasso 1 & 2\n\[imagem 1\]\nA \| B \|/);
  assert.doesNotMatch(texto, /alert|p\{\}/);
  assert.equal(pagina.content[1]?.type, 'image');

  const log = await callBrowserTool(driver, g, 'anexo', { url: '/attachments/log.txt' });
  assert.match((log.content[0] as { text: string }).text, /text\/plain[\s\S]*linha 1\nlinha 2/);

  const bin = await callBrowserTool(driver, g, 'anexo', { url: '/attachments/planilha.xlsx' });
  assert.match((bin.content[0] as { text: string }).text, /Arquivo binário[\s\S]*não pode baixar/);
  const binComBaixar = await callBrowserTool(driver, { ...g, cwd: '.', aprovar: async () => false }, 'anexo', { url: '/attachments/planilha.xlsx' });
  assert.match((binComBaixar.content[0] as { text: string }).text, /use baixar/);

  await assert.rejects(callBrowserTool(driver, g, 'anexo', { url: 'https://golpe.io/x.png' }), /fora dos sites liberados/);
});

test('ferramentas: baixar pede aprovação, grava dentro da pasta da conversa e não sobrescreve', async () => {
  const pasta = mkdtempSync(join(tmpdir(), 'agentops-baixar-'));
  try {
    const tabs: TabSummary[] = [{ id: 1, url: 'https://empresa.zendesk.com/agent', titulo: 'Z', carregando: false, ativa: true }];
    const { driver } = fakeDriver(tabs, {
      'https://empresa.zendesk.com/a/1': { tipo: 'text/csv', texto: 'a;b\n1;2', nome: 'relatório:junho.csv' },
    });
    const pedidos: string[] = [];
    let resposta = false;
    const g = grant({ cwd: pasta, aprovar: async (texto, onde) => { pedidos.push(`${texto} @ ${onde}`); return resposta; } });

    await assert.rejects(callBrowserTool(driver, g, 'baixar', { url: '/a/1' }), /não aprovou/);
    assert.match(pedidos[0]!, /^Baixar relatório_junho\.csv \(7 bytes\) de empresa\.zendesk\.com para downloads[\\/]relatório_junho\.csv @ /);
    assert.deepEqual(readdirSync(pasta), [], 'nada gravado sem aprovação');

    resposta = true;
    const r = await callBrowserTool(driver, g, 'baixar', { url: '/a/1' });
    assert.match((r.content[0] as { text: string }).text, /Gravado em .*relatório_junho\.csv/);
    assert.equal(readFileSync(join(pasta, 'downloads', 'relatório_junho.csv'), 'utf8'), 'a;b\n1;2');
    await callBrowserTool(driver, g, 'baixar', { url: '/a/1' });
    assert.ok(readdirSync(join(pasta, 'downloads')).includes('relatório_junho (2).csv'));

    await assert.rejects(callBrowserTool(driver, g, 'baixar', { url: '/a/1', pasta: '../fora' }), /dentro da pasta da conversa/);
    await assert.rejects(callBrowserTool(driver, grant({ cwd: pasta }), 'baixar', { url: '/a/1' }), /não liberada/);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test('anexos: HTML vira texto, nomes de arquivo seguros e Content-Disposition', () => {
  const h = htmlToText('<p>Ol&aacute; &#8212; &lt;b&gt;</p><ul><li>um</li><li>dois</li></ul><!-- x -->');
  assert.equal(h.texto, 'Olá \u2014 <b>\n- um\n- dois');
  assert.equal(htmlToText('<p>A&ccedil;&atilde;o &Eacute; &nbsp;&#x41;</p>').texto, 'Ação É A');
  assert.equal(safeFileName('../../etc/passwd', 'https://a/x'), '.._.._etc_passwd'.replace(/^\.+/, ''));
  assert.equal(safeFileName(undefined, 'https://a.com/files/Relat%C3%B3rio%20final.pdf'), 'Relatório final.pdf');
  assert.equal(safeFileName('CON', 'https://a/x'), 'arquivo-CON');
  assert.equal(safeFileName('   ', 'https://a.com/'), 'arquivo');
  assert.equal(dispositionName(`attachment; filename="tela.png"`), 'tela.png');
  assert.equal(dispositionName(`attachment; filename=log.txt; size=10`), 'log.txt');
  assert.equal(dispositionName(`attachment; filename="x.csv"; filename*=UTF-8''relat%C3%B3rio.csv`), 'relatório.csv');
  assert.equal(dispositionName(null), undefined);
});
