import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callCaseTool, caseTools, listCases, parseCase, readCase, saveCase, searchCases, serializeCase, validCaseId } from '../src/core/cases.ts';
import { callLogsTool, findClient, hitLines, liveQuery, type LogsToolDeps } from '../src/core/logs/agent-tools.ts';
import { computeSignature, connection, DEFAULT_LOGS_CONFIG, LogStore, withDefaults, type ClientsView, type LogsConfig, type Occurrence } from '../src/core/logs/index.ts';
import { agentToolsModule, TOOLS_SERVER } from '../src/core/agent-tools.ts';

// Tudo aqui é sintético: clientes, ambientes e pessoas inventados.

const tmp = () => mkdtempSync(join(tmpdir(), 'agentops-casos-'));

test('casos: grava mascarando dados pessoais, acrescenta andamento e lê de volta', () => {
  const raiz = tmp();
  try {
    const c = saveCase(raiz, {
      id: '#4521', titulo: 'Horas extras zeradas no fechamento', desfecho: 'bug', certeza: 'alta', versao: '3.2.0',
      tags: ['fechamento', 'horas-extras'],
      conteudo: 'Colaboradora maria@empresa.com, CPF 123.456.789-09, viu o total zerado. token=abc123segredo',
    }, 'analista', new Date('2026-12-10T12:00:00Z'));
    assert.equal(c.id, '4521');
    assert.equal(c.arquivo, 'casos/4521.md');
    const texto = readFileSync(join(raiz, 'casos', '4521.md'), 'utf8');
    assert.doesNotMatch(texto, /maria@empresa|123\.456\.789-09|abc123segredo/);
    assert.match(texto, /<cpf>/);
    assert.match(texto, /caso: "4521"/);

    const depois = saveCase(raiz, { id: '4521', conteudo: 'Confirmado no código.', modo: 'acrescentar' }, 'revisor', new Date('2026-12-11T12:00:00Z'));
    assert.equal(depois.titulo, 'Horas extras zeradas no fechamento');
    assert.equal(depois.desfecho, 'bug');
    assert.match(depois.corpo, /viu o total zerado[\s\S]*## Andamento 11\/12\/2026 \(revisor\)\n\nConfirmado no código\./);
    assert.equal(depois.autor, 'revisor');

    const lido = readCase(raiz, '4521')!;
    assert.deepEqual(lido.tags, ['fechamento', 'horas-extras']);
    assert.equal(lido.atualizado, '2026-12-11');
    assert.deepEqual(parseCase(serializeCase(lido), lido.arquivo), lido);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('casos: identificador inválido é recusado (sem sair da pasta)', () => {
  for (const id of ['../x', 'a/b', '..', '', 'x'.repeat(61), 'C:\\x']) assert.throws(() => validCaseId(id), /inválido/);
  assert.equal(validCaseId(' 77-A '), '77-A');
});

test('casos: busca pesa título e tags e devolve trecho', () => {
  const raiz = tmp();
  try {
    saveCase(raiz, { id: '1', titulo: 'Banco de horas negativo', tags: ['banco-de-horas'], conteudo: 'Saldo negativo após importar marcações.' });
    saveCase(raiz, { id: '2', titulo: 'Relatório lento', conteudo: 'Consulta sem índice. O banco de horas não tem relação.' });
    saveCase(raiz, { id: '3', titulo: 'Escala noturna', conteudo: 'Nada a ver.' });
    const casos = listCases(raiz);
    assert.equal(casos.length, 3);
    const hits = searchCases(casos, 'banco de horas', 5);
    assert.deepEqual(hits.map((h) => h.caso.id), ['1', '2']);
    assert.ok(hits[1]!.trecho?.includes('banco de horas'));
    assert.equal(searchCases(casos, '3')[0]!.caso.id, '3');
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('casos: no nível leitura não há caso_gravar, e a ferramenta recusa', () => {
  const raiz = tmp();
  try {
    assert.deepEqual(caseTools({ leitura: true }).map((t) => t.name), ['casos_buscar', 'caso_ler']);
    assert.ok(caseTools({ leitura: false }).some((t) => t.name === 'caso_gravar'));
    assert.throws(() => callCaseTool({ raiz, leitura: true, autor: 'a' }, 'caso_gravar', { caso: '1', titulo: 't', conteudo: 'c' }), /não liberada/);
    const r = callCaseTool({ raiz, leitura: false, autor: 'a' }, 'caso_gravar', { caso: '9', titulo: 'Teste', conteudo: 'Ficha', tags: 'a, b' });
    assert.match(r.content[0]!.type === 'text' ? r.content[0]!.text : '', /Caso 9 gravado/);
    const busca = callCaseTool({ raiz, leitura: true, autor: 'a' }, 'casos_buscar', { consulta: 'teste' });
    assert.match(busca.content[0]!.type === 'text' ? busca.content[0]!.text : '', /- 9: Teste/);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

// ---------- logs ----------

const cfg: LogsConfig = withDefaults({
  ...DEFAULT_LOGS_CONFIG, url: 'https://kibana.exemplo.test', usuario: 'leitor',
  fontes: [{ id: 'api', nome: 'API', indice: 'logs-api-{AAAA.MM}', ativo: true }],
});

function occ(p: Partial<Occurrence> & { mensagem: string; ts: string }): Occurrence {
  return { docId: `${p.ts}-${Math.random()}`, fonte: 'api', ambiente: 'cliente-norte', host: 'srv-a', tenant: '7', versao: '3.2.0', processo: 'w3wp', nivel: 'ERROR', ...p };
}

function storeWith(occs: Occurrence[]): LogStore {
  const s = new LogStore(':memory:');
  for (const o of occs) s.addOccurrence(o, computeSignature(o, cfg.framesExternos), o.mensagem);
  return s;
}

const vazio: ClientsView = { horas: 24, ambientes: [], clientes: [], tipos: [], linhas: [] };

test('logs: liveQuery só com níveis de erro por padrão e com ambientes do escopo', () => {
  const q = liveQuery(cfg, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-02T00:00:00Z'), { consulta: 'Fechamento and Timeout', ambientes: ['cliente-norte'], max: 10, todosNiveis: false });
  const s = JSON.stringify(q);
  assert.match(s, /"size":10/);
  assert.match(s, /"desc"/);
  assert.match(s, /Fechamento AND Timeout/);
  assert.match(s, /cliente-norte/);
  assert.match(s, /minimum_should_match/);
  const todos = JSON.stringify(liveQuery(cfg, new Date(), new Date(), { max: 5, todosNiveis: true }));
  assert.doesNotMatch(todos, /minimum_should_match/);
});

test('logs: hitLines mascara e corta a mensagem', () => {
  const h = hitLines({ _source: { '@timestamp': '2026-12-01T10:00:00Z', message: `Falha para joao@x.com CPF 12345678909 ${'a'.repeat(3000)}`, 'log.level': 'error', service: { environment: 'cliente-norte' } } }, cfg.campos, 'API');
  assert.match(h.texto, /2026-12-01 10:00 UTC · ERROR · ambiente cliente-norte · fonte API/);
  assert.doesNotMatch(h.texto, /joao@x\.com|12345678909/);
  assert.ok(h.texto.length < 1800);
});

test('logs: busca ao vivo usa a conexão da máquina e respeita os ambientes do agente', async () => {
  const pedidos: { url: string; body: string; auth: string }[] = [];
  const fetchFake = (async (url: string, init?: RequestInit) => {
    pedidos.push({ url: String(url), body: String(init?.body ?? ''), auth: new Headers(init?.headers).get('authorization') ?? '' });
    return new Response(JSON.stringify({ rawResponse: { hits: { total: { value: 1 }, hits: [{ _source: { '@timestamp': '2026-12-01T10:00:00Z', message: 'Timeout no fechamento', 'log.level': 'error', service: { environment: 'cliente-norte' } } }] } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const deps: LogsToolDeps = { store: new LogStore(':memory:'), config: () => cfg, connection: (c) => connection(c, 'senha-do-cofre', fetchFake), clients: () => vazio, agora: () => new Date('2026-12-01T12:00:00Z') };
  const r = await callLogsTool(deps, { ambientes: ['cliente-norte'] }, 'logs_buscar', { consulta: 'fechamento', horas: 6 });
  const texto = r.content[0]!.type === 'text' ? r.content[0]!.text : '';
  assert.match(texto, /1 registro\(s\) nas últimas 6 h para "fechamento" \(só erros\), ambientes cliente-norte/);
  assert.match(texto, /Timeout no fechamento/);
  assert.equal(pedidos.length, 1);
  assert.match(pedidos[0]!.url, /\/internal\/search\/es$/);
  assert.match(pedidos[0]!.auth, /^Basic /);
  assert.doesNotMatch(texto, /senha-do-cofre/);
  await assert.rejects(callLogsTool(deps, { ambientes: ['cliente-norte'] }, 'logs_buscar', { ambiente: 'cliente-sul' }), /fora dos ambientes/);
  await assert.rejects(callLogsTool(deps, {}, 'logs_buscar', { consulta: '"aberta' }), /aspas/);
  await assert.rejects(callLogsTool({ ...deps, config: () => undefined }, {}, 'logs_erros', {}), /ainda não foi cadastrado/);
});

test('logs: erros coletados, detalhe e abrangência ficam no escopo do agente', async () => {
  const msg = `System.InvalidOperationException: Falha ao fechar\n   at Acme.Vendas.Fechamento.Calcular() in C:\\src\\Fechamento.cs:line 10`;
  const store = storeWith([
    occ({ ts: '2026-12-01T10:00:00Z', mensagem: msg }),
    occ({ ts: '2026-12-01T11:00:00Z', mensagem: msg, tenant: '8', versao: '3.1.0' }),
    occ({ ts: '2026-12-01T11:00:00Z', mensagem: msg, ambiente: 'cliente-sul' }),
  ]);
  const deps: LogsToolDeps = { store, config: () => cfg, connection: () => { throw new Error('sem rede'); }, clients: () => vazio, agora: () => new Date('2026-12-01T12:00:00Z') };
  const lista = await callLogsTool(deps, {}, 'logs_erros', { texto: 'Fechamento', horas: 24 });
  const t = lista.content[0]!.type === 'text' ? lista.content[0]!.text : '';
  const id = /- (\w+) · \S*InvalidOperationException/.exec(t)?.[1];
  assert.ok(id, t);
  assert.match(t, /3 ocorrências, 2 ambiente\(s\)/);
  const ab = await callLogsTool(deps, { ambientes: ['cliente-norte'] }, 'logs_abrangencia', { assinatura: id, horas: 24 });
  const abt = ab.content[0]!.type === 'text' ? ab.content[0]!.text : '';
  assert.match(abt, /1 ambiente\(s\), 2 cliente\(s\), 2 versão/);
  assert.doesNotMatch(abt, /cliente-sul/);
  const det = await callLogsTool(deps, { ambientes: ['cliente-norte'] }, 'logs_erro', { assinatura: id });
  assert.match(det.content[0]!.type === 'text' ? det.content[0]!.text : '', /Fechamento\.Calcular/);
  await assert.rejects(callLogsTool(deps, { ambientes: ['cliente-leste'] }, 'logs_erro', { assinatura: id }), /não aparece nos ambientes/);
  await assert.rejects(callLogsTool(deps, {}, 'logs_erro', { assinatura: 'nao-existe' }), /não encontrada/);
});

test('logs: versao_cliente acha pelo tenant, pela sigla ou pelo nome e avisa a fonte', async () => {
  const view: ClientsView = {
    horas: 168, inventarioEm: '2026-12-01T09:00:00Z', tipos: [], linhas: [],
    ambientes: [{
      id: 'NOR', nome: 'Norte', rotulo: 'Loja Norte - NOR', homologacao: false, nomes: ['cliente-norte'], servidores: [], status: 'ativo' as never, erros: 0, clientes: 1,
      versoes: [{ fonte: 'API', versao: '3.2.0', desde: '2026-11-20T00:00:00Z', outras: [] }],
    }],
    clientes: [{ chave: 'NOR|7', ambiente: 'cliente-norte', tenant: '7', nome: 'Loja Norte', origem: 'logs', erros: 0 }],
  };
  assert.equal(findClient(view, '7').ambientes[0]!.id, 'NOR');
  assert.equal(findClient(view, 'nor').ambientes[0]!.id, 'NOR');
  assert.equal(findClient(view, 'loja norte').ambientes.length, 1);
  const deps: LogsToolDeps = { store: new LogStore(':memory:'), config: () => cfg, connection: () => { throw new Error('x'); }, clients: () => view };
  const r = await callLogsTool(deps, {}, 'versao_cliente', { cliente: '7' });
  const t = r.content[0]!.type === 'text' ? r.content[0]!.text : '';
  assert.match(t, /API: 3\.2\.0 desde 2026-11-20/);
  assert.match(t, /fonte oficial de versões/);
  const fora = await callLogsTool(deps, { ambientes: ['cliente-sul'] }, 'versao_cliente', { cliente: '7' });
  assert.match(fora.content[0]!.type === 'text' ? fora.content[0]!.text : '', /Nenhum ambiente/);
});

// ---------- servidor ----------

test('servidor de ferramentas: só sobe para quem tem logs ou casos; token vale até o fim do turno', async () => {
  const raiz = tmp();
  const mod = agentToolsModule({ version: 'teste', logs: () => ({ store: new LogStore(':memory:'), config: () => cfg, connection: () => { throw new Error('x'); }, clients: () => vazio }) });
  try {
    assert.equal(await mod.access({ chatId: 'c', agente: 'a', permissao: 'editar' }), undefined);
    const acesso = (await mod.access({ chatId: 'c', agente: 'a', permissao: 'leitura', casos: raiz, logs: {} }))!;
    assert.equal(acesso.server.name, TOOLS_SERVER);
    assert.match(acesso.instructions!, /casos_buscar/);
    const rpc = (body: object, token = acesso.server.token) => fetch(acesso.server.url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const lista = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json() as { result: { tools: { name: string }[] } };
    const nomes = lista.result.tools.map((t) => t.name);
    assert.ok(nomes.includes('logs_buscar') && nomes.includes('casos_buscar'));
    assert.ok(!nomes.includes('caso_gravar'), 'leitura não grava');
    const call = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'casos_buscar', arguments: {} } })).json() as { result: { content: { text: string }[] } };
    assert.match(call.result.content[0]!.text, /vazia/);
    acesso.release();
    assert.equal((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).status, 401);
    assert.equal(mod.active(), 0);
  } finally {
    mod.stop();
    rmSync(raiz, { recursive: true, force: true });
  }
});
