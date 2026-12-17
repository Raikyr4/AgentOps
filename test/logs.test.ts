import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agentBrief, clientsView, cleanFilter, environmentLabel, logEnvironmentLabels, collect, fetchErrors, overview, planPages, computeSignature, connection, DEFAULT_LOGS_CONFIG, detect, environments, errorQuery, extractFrames,
  fetchInventory, extractTypes, getPath, indicesFor, LogStore, mergeInventory, Noise, normalizeMessage, parseCatalog, parseClientName,
  parseServerTypes, sanitize, serverType, suggestFields, flatten, toOccurrence, versionLine,
  withDefaults, toLucene, checkQuery, hasCollectFilter, type Inventory, type LogsConfig, type LogSource, type Occurrence,
} from '../src/core/logs/index.ts';

// Tudo aqui é sintético: nomes de empresa, clientes e servidores inventados.

const EXT = DEFAULT_LOGS_CONFIG.framesExternos;

const DOTNET = `[Tenant: loja-azul] [Usu: maria.souza] Erro ao fechar pedido
System.InvalidOperationException: Falha ao salvar ---> System.NullReferenceException: Object reference not set to an instance of an object.
   at Acme.Pedidos.Servicos.FechamentoService.<Fechar>d__12.MoveNext() in C:\\src\\Pedidos\\FechamentoService.cs:line 88
   at Acme.Pedidos.Servicos.FechamentoService.Calcular(Pedido p) in C:\\src\\Pedidos\\FechamentoService.cs:line 120
   at System.Threading.Tasks.Task.Execute()
   at Microsoft.AspNetCore.Mvc.Infrastructure.ActionMethodExecutor.Execute()`;

const DOTNET_PT = `System.ArgumentException: Valor inválido 123
   em Acme.Pedidos.Servicos.FechamentoService.Calcular(Pedido p) na C:\\src\\Pedidos\\FechamentoService.cs:linha 120
   em System.Linq.Enumerable.First()`;

const JAVA = `java.lang.IllegalStateException: pedido 991 inconsistente
	at com.acme.estoque.Reserva.confirmar(Reserva.java:42)
	at org.springframework.aop.Proxy.invoke(Proxy.java:10)
Caused by: java.sql.SQLException: deadlock
	at com.acme.estoque.Repositorio.salvar(Repositorio.java:77)`;

const NODE = `TypeError: Cannot read properties of undefined (reading 'id')
    at montarResposta (/app/src/rotas/pedidos.js:31:18)
    at async Router.handle (/app/node_modules/express/lib/router.js:10:5)
    at /app/src/servidor.js:12:3`;

const PY = `Traceback (most recent call last):
  File "/app/venv/lib/python3.12/site-packages/flask/app.py", line 900, in dispatch
  File "/app/servicos/precos.py", line 55, in calcular
  File "/app/servicos/descontos.py", line 12, in aplicar
ZeroDivisionError: division by zero`;

test('assinatura .NET: tipo raiz, frames próprios sem lambda/async e mesmo bug em inglês e português', () => {
  const t = extractTypes(DOTNET);
  assert.equal(t.tipo, 'System.InvalidOperationException');
  assert.equal(t.tipoRaiz, 'System.NullReferenceException');
  const { proprios, todos } = extractFrames(DOTNET, EXT);
  assert.equal(todos, 4);
  assert.deepEqual(proprios.map((f) => f.metodo), ['Acme.Pedidos.Servicos.FechamentoService.<Fechar>', 'Acme.Pedidos.Servicos.FechamentoService.Calcular']);
  assert.equal(proprios[0]!.linha, 88);
  const pt = extractFrames(DOTNET_PT, EXT).proprios;
  assert.equal(pt[0]!.metodo, 'Acme.Pedidos.Servicos.FechamentoService.Calcular');
  assert.equal(pt[0]!.linha, 120);
  // valores diferentes na mensagem não mudam a assinatura
  const a = computeSignature({ fonte: 'api', mensagem: DOTNET, processo: 'web' }, EXT);
  const b = computeSignature({ fonte: 'api', mensagem: DOTNET.replace('maria.souza', 'joao').replace('loja-azul', 'loja-verde'), processo: 'job' }, EXT);
  assert.equal(a.id, b.id);
  assert.equal(a.base, 'stack');
  assert.notEqual(a.id, computeSignature({ fonte: 'web', mensagem: DOTNET, processo: 'web' }, EXT).id, 'a fonte faz parte da chave');
});

test('assinatura Java, Node e Python', () => {
  const j = computeSignature({ fonte: 'f', mensagem: JAVA, processo: '' }, EXT);
  assert.equal(j.tipoRaiz, 'java.sql.SQLException', 'raiz depois do Caused by');
  assert.deepEqual(j.frames.map((f) => [f.metodo, f.arquivo, f.linha]), [
    ['com.acme.estoque.Reserva.confirmar', 'Reserva.java', 42],
    ['com.acme.estoque.Repositorio.salvar', 'Repositorio.java', 77],
  ]);
  const n = computeSignature({ fonte: 'f', mensagem: NODE, processo: '' }, EXT);
  assert.equal(n.tipoRaiz, 'TypeError');
  assert.deepEqual(n.frames.map((f) => f.metodo), ['montarResposta', 'servidor.js'], 'node_modules fica de fora');
  const p = computeSignature({ fonte: 'f', mensagem: PY, processo: '' }, EXT);
  assert.equal(p.tipoRaiz, 'ZeroDivisionError');
  assert.deepEqual(p.frames.map((f) => f.metodo), ['descontos.aplicar', 'precos.calcular'], 'chamada mais recente primeiro, site-packages fora');
});

test('sem stack: agrupa pela mensagem sem valores variáveis', () => {
  const m1 = 'Timeout ao chamar https://api.exemplo.test/v1/pedidos/123 após 30000 ms (id 1f0e3c1a-1111-2222-3333-444455556666)';
  const m2 = 'Timeout ao chamar https://api.exemplo.test/v1/pedidos/987 após 15000 ms (id 9a9a9a9a-aaaa-bbbb-cccc-ddddeeeeffff)';
  assert.equal(normalizeMessage(m1), normalizeMessage(m2));
  const a = computeSignature({ fonte: 'f', mensagem: m1, processo: 'api' }, EXT);
  assert.equal(a.base, 'mensagem');
  assert.equal(a.id, computeSignature({ fonte: 'f', mensagem: m2, processo: 'api' }, EXT).id);
});

test('máscara de dados pessoais e segredos', () => {
  const s = sanitize('[Usu: maria] cpf 123.456.789-09 cnpj 12.345.678/0001-95 email a.b@x.com password=abc123 Authorization: Bearer abcdefghijklmnop token ghp_abcdefghijklmnopqrstuvwxyz0123');
  assert.doesNotMatch(s, /maria|123\.456|12\.345|a\.b@x|abc123|abcdefghijklmnop|ghp_/);
  assert.match(s, /\[Usu: \*\*\*\]/);
});

test('ruído: suprime por tipo, mensagem, frame ou assinatura', () => {
  const a = computeSignature({ fonte: 'f', mensagem: NODE, processo: '' }, EXT);
  assert.equal(new Noise([{ id: 'r1', motivo: 'x', tipo: 'TypeError' }]).match({ mensagem: NODE }, a), 'r1');
  assert.equal(new Noise([{ id: 'r2', motivo: 'x', tipo: 'TypeError', mensagem: 'nada disso' }]).match({ mensagem: NODE }, a), null, 'todos os critérios');
  assert.equal(new Noise([{ id: 'r3', motivo: 'x', frame: '^montar' }]).match({ mensagem: NODE }, a), 'r3');
  assert.equal(new Noise([{ id: 'r4', motivo: 'x', assinatura: a.id }]).match({ mensagem: NODE }, a), 'r4');
  assert.throws(() => new Noise([{ id: 'r5', motivo: 'x' }]), /critério/);
  assert.throws(() => new Noise([{ id: 'r6', motivo: 'x', mensagem: '(' }]), /inválida/);
});

test('cliente: índice mensal, consulta, campos com ponto e conversão do documento', () => {
  assert.equal(indicesFor('logs-app-*', new Date(), new Date()), 'logs-app-*');
  assert.equal(indicesFor('logs-{AAAA.MM}-*', new Date('2026-11-30T23:00:00Z'), new Date('2026-12-01T01:00:00Z')), 'logs-2026.11-*,logs-2026.12-*');
  const cfg = withDefaults({});
  const q = errorQuery(cfg, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T01:00:00Z'));
  assert.deepEqual(Object.keys(q.query.bool.filter[0] as object), ['range']);
  assert.ok((q._source as string[]).includes('error.stack_trace'));
  assert.equal(getPath({ 'log.level': 'ERROR' }, 'log.level'), 'ERROR');
  assert.equal(getPath({ log: { level: 'WARN' } }, 'log.level'), 'WARN');
  assert.equal(getPath({ service: { 'environment.name': 'x' } }, 'service.environment.name'), 'x');
  assert.equal(getPath({ excecao: { mensagem: 'antigo' } }, 'excecao.Mensagem'), 'antigo');
  assert.equal(getPath({ excecao: { Mensagem: 'novo', mensagem: 'antigo' } }, 'excecao.Mensagem'), 'novo');
  const fonte: LogSource = { id: 'api', nome: 'API', indice: 'logs-*', ativo: true };
  const hit = {
    _index: 'logs-1', _id: 'abc',
    _source: {
      '@timestamp': '2026-12-01T10:00:00.123Z', message: 'Falha ao fechar', error: { stack_trace: DOTNET },
      log: { level: 'error' }, service: { environment: 'cliente-norte', version: '1.0.0.0', name: 'api' }, host: { name: 'srv-01' },
    },
  };
  const o = toOccurrence(hit, fonte, cfg)!;
  assert.equal(o.docId, 'logs-1/abc');
  assert.equal(o.ambiente, 'cliente-norte');
  assert.equal(o.host, 'srv-01');
  assert.equal(o.versao, 'N/A', '1.0.0.0 é versão padrão do assembly');
  assert.equal(o.tenant, 'loja-azul', 'tenant lido da etiqueta da mensagem');
  assert.match(o.mensagem, /NullReferenceException/);
  assert.equal(toOccurrence({ _source: { ...hit._source, log: { level: 'INFO' } } }, fonte, cfg), null);
});

test('descobrir campos: sugere o mapeamento a partir de um documento', () => {
  const campos = flatten({ '@timestamp': 'x', msg: 'oi', level: 'ERROR', env: 'prod', hostname: 'h1', app: { version: '2.0' }, tenant_id: 't1', logger: 'x.y' });
  const s = suggestFields(campos);
  assert.equal(s.timestamp, '@timestamp');
  assert.equal(s.mensagem, 'msg');
  assert.equal(s.nivel, 'level');
  assert.equal(s.ambiente, 'env');
  assert.equal(s.host, 'hostname');
  assert.equal(s.versao, 'app.version');
  assert.equal(s.tenant, 'tenant_id');
});

test('conexão: Basic com usuário, ApiKey sem usuário, recusa endereço sem protocolo', () => {
  assert.match(connection({ tipo: 'kibana', url: 'https://k.test/', usuario: 'u' }, 's').auth!, /^Basic /);
  assert.equal(connection({ tipo: 'elasticsearch', url: 'https://k.test', usuario: '' }, 'chave').auth, 'ApiKey chave');
  assert.equal(connection({ tipo: 'kibana', url: 'https://k.test/', usuario: '' }, undefined).url, 'https://k.test');
  assert.throws(() => connection({ tipo: 'kibana', url: 'k.test', usuario: '' }, undefined), /http/);
});

// ---------- coleta e detectores com um cluster falso ----------

const H = 3600e3;

function fakeCluster(docs: { ts: string; msg: string; amb: string; host: string; versao: string; tenant?: string }[]) {
  const chamadas: string[] = [];
  const baixados: string[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    chamadas.push(url);
    const corpo = JSON.parse(String(init?.body ?? '{}'));
    const body = corpo.params.body;
    const range = body.query.bool.filter[0].range['@timestamp'];
    const de = Date.parse(range.gte);
    const ate = Date.parse(range.lt);
    const dentro = docs
      .map((d, i) => ({ d, i }))
      .filter(({ d }) => Date.parse(d.ts) >= de && Date.parse(d.ts) < ate)
      .sort((a, b) => Date.parse(a.d.ts) - Date.parse(b.d.ts));
    const fatias = body.aggs?.fatias?.date_histogram;
    let aggregations: unknown;
    if (fatias) {
      const [, num, unidade] = /^(\d+)(ms|s)$/.exec(String(fatias.fixed_interval))!;
      const passo = Number(num) * (unidade === 'ms' ? 1 : 1000);
      const cont = new Map<number, number>();
      for (const { d } of dentro) { const k = Math.floor(Date.parse(d.ts) / passo) * passo; cont.set(k, (cont.get(k) ?? 0) + 1); }
      aggregations = { fatias: { buckets: [...cont].map(([key, doc_count]) => ({ key, doc_count })) } };
    }
    const tamanho = typeof body.size === 'number' ? body.size : 10;
    const from = typeof body.from === 'number' ? body.from : 0;
    // como o Elasticsearch: from + size passa do max_result_window (10 000) e a busca é recusada
    if (from + tamanho > 10_000) return new Response(JSON.stringify({ error: { type: 'illegal_argument_exception', reason: 'Result window is too large' } }), { status: 400 });
    const pagina = dentro.slice(from, from + tamanho);
    for (const { i } of pagina) baixados.push(String(i));
    const hits = pagina
      .map(({ d, i }) => ({
        _index: 'logs', _id: String(i),
        _source: { '@timestamp': d.ts, message: d.msg, log: { level: 'ERROR' }, service: { environment: d.amb, version: d.versao }, host: { name: d.host }, labels: { tenant: d.tenant ?? 'N/A' } },
      }));
    return new Response(JSON.stringify({ rawResponse: { hits: { total: { value: dentro.length }, hits }, ...(aggregations ? { aggregations } : {}) } }), { status: 200 });
  };
  return { fetch: fetch as typeof globalThis.fetch, chamadas, baixados };
}

const erro = (classe: string) => `System.NullReferenceException: x
   at Acme.${classe}.Executar() in C:\\src\\${classe}.cs:line 10`;

function config(): LogsConfig {
  return withDefaults({ url: 'https://k.test', fontes: [{ id: 'api', nome: 'API', indice: 'logs-*', ativo: true }], horasPrimeiraColeta: 24 * 5, minutosAtraso: 0 });
}

test('coleta incremental, releitura sem contar duas vezes, detectores e visões', async () => {
  const agora = new Date('2026-12-10T12:00:00Z');
  const t = (horasAtras: number) => new Date(agora.getTime() - horasAtras * H).toISOString();
  const docs: { ts: string; msg: string; amb: string; host: string; versao: string; tenant?: string }[] = [];
  // erro antigo e constante em dois clientes, versão 1.0
  for (let h = 110; h > 30; h -= 6) {
    docs.push({ ts: t(h), msg: erro('Antigo'), amb: 'cliente-norte', host: 'srv-a', versao: '3.1.0', tenant: 't1' });
    docs.push({ ts: t(h), msg: erro('Antigo'), amb: 'cliente-sul', host: 'srv-c', versao: '3.1.0', tenant: 't2' });
  }
  // versão 3.2.0 entra no norte há 20 h; aparece um erro novo só nela
  for (let h = 20; h > 0; h -= 2) {
    docs.push({ ts: t(h), msg: erro('Antigo'), amb: 'cliente-norte', host: 'srv-a', versao: '3.2.0', tenant: 't1' });
    docs.push({ ts: t(h - 0.5), msg: erro('Novo'), amb: 'cliente-norte', host: 'srv-a', versao: '3.2.0', tenant: 't1' });
  }
  // servidor b do norte ficou na versão antiga
  docs.push({ ts: t(3), msg: erro('Antigo'), amb: 'cliente-norte', host: 'srv-b', versao: '3.1.0', tenant: 't3' });
  // erro só em homologação
  docs.push({ ts: t(2), msg: erro('Canario'), amb: 'cliente-hml', host: 'srv-h', versao: '3.3.0' });

  const store = new LogStore(':memory:');
  const cfg = config();
  const { fetch } = fakeCluster(docs);
  const con = connection(cfg, undefined, fetch);
  const r1 = await collect({ store, cfg, noise: new Noise([]), con, agora, esperaMs: 0 });
  assert.equal(r1.documentos, docs.length);
  assert.equal(r1.novas, 3);
  // segunda coleta relê 30 min e não conta de novo
  const r2 = await collect({ store, cfg, noise: new Noise([]), con, agora: new Date(agora.getTime() + 10 * 60e3), esperaMs: 0 });
  assert.equal(r2.documentos, 0);

  const { achados, avisos } = detect(store, cfg, agora);
  assert.deepEqual(avisos.filter((a) => !/Pico/.test(a)), []);
  const tipos = achados.map((a) => a.detector).sort();
  assert.ok(tipos.includes('nova'), JSON.stringify(tipos));
  assert.ok(tipos.includes('regressao'));
  assert.ok(tipos.includes('canario'));
  assert.ok(tipos.includes('divergencia'));
  const reg = achados.find((a) => a.detector === 'regressao')!;
  assert.match(reg.titulo, /3\.2\.0/);
  assert.equal((reg.detalhe.regressoes as { versaoAnterior: string }[])[0]!.versaoAnterior, '3.1.0');

  const envs = environments(store, cfg, 24 * 7, agora);
  const norte = envs.find((e) => e.ambiente === 'cliente-norte')!;
  assert.equal(norte.versao, '3.2.0');
  assert.equal(norte.divergente, true);
  assert.deepEqual(norte.servidores.map((s) => [s.host, s.versao]).sort(), [['srv-a', '3.2.0'], ['srv-b', '3.1.0']]);
  assert.equal(envs.find((e) => e.ambiente === 'cliente-hml')!.homologacao, true);

  // Inventário (qualquer log, lido do Kibana): entra ambiente sem erro e servidor sem erro,
  // e a versão do servidor passa a ser a última registrada.
  const comInventario = environments(store, cfg, 24 * 7, agora, {
    em: agora.toISOString(), horas: 24, avisos: [],
    hosts: [
      { ambiente: 'cliente-norte', host: 'srv-b', versao: '3.2.0', documentos: 50, ultima: agora.toISOString(), fontes: ['API'] },
      { ambiente: 'cliente-norte', host: 'srv-c', versao: '3.2.0', documentos: 10, ultima: agora.toISOString(), fontes: ['API'] },
      { ambiente: 'cliente-quieto', host: 'srv-q', versao: '3.0.5', documentos: 3, ultima: agora.toISOString(), fontes: ['API'] },
    ],
  });
  const norte2 = comInventario.find((e) => e.ambiente === 'cliente-norte')!;
  assert.deepEqual(norte2.servidores.map((s) => [s.host, s.versao]).sort(), [['srv-a', '3.2.0'], ['srv-b', '3.2.0'], ['srv-c', '3.2.0']]);
  assert.equal(norte2.divergente, false);
  const quieto = comInventario.find((e) => e.ambiente === 'cliente-quieto')!;
  assert.equal(quieto.erros, 0);
  assert.equal(quieto.versao, '3.0.5');
  assert.equal(quieto.serie.length, norte2.serie.length);

  for (const a of achados) store.saveFinding(a, agora.toISOString());
  const brief = agentBrief(store, cfg, { modo: 'erros', horas: 24, max: 3 }, agora);
  assert.match(brief, /# Logs de produção/);
  assert.match(brief, /Acme\.Novo\.Executar/);
  assert.match(brief, /git log 3\.1\.0\.\.3\.2\.0/);
  const prev = agentBrief(store, cfg, { modo: 'prevencao' }, agora);
  assert.match(prev, /Pontos quentes/);
  assert.match(prev, /Novo\.cs/);

  // Agente só do cliente-sul: nada do norte (erro novo, regressão, amostras, servidores) entra.
  const sul = agentBrief(store, cfg, { modo: 'erros', horas: 24 * 5, max: 5, ambientes: ['cliente-sul'] }, agora);
  assert.match(sul, /ambientes: cliente-sul/);
  assert.match(sul, /Acme\.Antigo\.Executar/);
  assert.doesNotMatch(sul, /Acme\.Novo|cliente-norte|srv-a|srv-b|3\.2\.0/, sul);
  const sulPrev = agentBrief(store, cfg, { modo: 'prevencao', horas: 24 * 5, ambientes: ['cliente-sul'] }, agora);
  assert.match(sulPrev, /Antigo\.cs/);
  assert.doesNotMatch(sulPrev, /Novo\.cs|Canario/);
  // Ambiente sem erro na janela: aviso, sem cair para os outros.
  const vazio = agentBrief(store, cfg, { modo: 'erros', ambientes: ['cliente-que-nao-existe'] }, agora);
  assert.match(vazio, /Nenhum erro nos ambientes cliente-que-nao-existe/);
  assert.doesNotMatch(vazio, /Acme\./);
});

test('ocorrência sem campos vira N/A e documento sem data é descartado', () => {
  const cfg = withDefaults({});
  const fonte: LogSource = { id: 'f', nome: 'f', indice: 'x', ativo: true };
  const o = toOccurrence({ _source: { '@timestamp': '2026-12-01T00:00:00Z', message: 'ERROR algo' } }, fonte, cfg) as Occurrence;
  assert.equal(o.ambiente, 'N/A');
  assert.equal(o.nivel, 'ERROR');
  assert.equal(toOccurrence({ _source: { message: 'ERROR algo' } }, fonte, cfg), null);
  assert.equal(toOccurrence({ _source: { '@timestamp': '2026-12-01T00:00:00Z', message: 'tudo certo' } }, fonte, cfg), null);
});

test('time de caça a bugs: agentes e workflow válidos, gravados e relidos do repositório', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { readConfig, saveAgent, saveWorkflow, workflowProblems } = await import('../src/core/config.ts');
  const { BUG_TEAM, BUG_WORKFLOW } = await import('../src/core/logs/team.ts');
  const root = mkdtempSync(join(tmpdir(), 'agentops-time-'));
  for (const a of BUG_TEAM('claude')) saveAgent(root, a);
  saveWorkflow(root, BUG_WORKFLOW);
  const cfg = readConfig(root);
  assert.deepEqual(cfg.problemas, []);
  assert.deepEqual(cfg.agents.map((a) => [a.nome, a.logs?.modo]).sort(), [['cacador-de-bugs', 'erros'], ['revisor-preventivo', 'prevencao']]);
  const wf = cfg.workflows.find((w) => w.nome === 'caca-bugs')!;
  assert.deepEqual(workflowProblems(wf, cfg.agents), []);
  assert.equal(wf.passos[1]!.se?.regras[0]?.campo, 'bug_no_codigo');
});

test('inventário: agrega por ambiente, servidor, versão e cliente, tenta campo keyword e campo direto', async () => {
  const pedidos: unknown[] = [];
  const fetch = async (_url: string, init?: RequestInit) => {
    const corpo = JSON.parse(String(init?.body ?? '{}')).params.body;
    pedidos.push(corpo);
    const campo = corpo.aggs.amb.terms.field as string;
    const de = corpo.query.bool.filter[0].range['@timestamp'].gte as string;
    // campo keyword (ECS): o ".keyword" não existe e volta vazio
    if (campo.endsWith('.keyword')) return new Response(JSON.stringify({ rawResponse: { hits: { total: { value: 9 } }, aggregations: { amb: { buckets: [] } } } }));
    const recente = de >= '2026-12-10T08';
    const v = (key: string, ult: string, pri = ult) => ({ key, doc_count: 1, ult: { value_as_string: ult }, pri: { value_as_string: pri } });
    const amb = [{
      key: 'cliente-norte', doc_count: 5,
      h: { buckets: [
        { key: 'srv-a', doc_count: 3, ult: { value_as_string: recente ? '2026-12-10T11:00:00Z' : '2026-12-10T07:00:00Z' },
          v: { buckets: recente ? [v('1.0.0.0', '2026-12-10T11:30:00Z'), v('3.2.0', '2026-12-10T11:00:00Z', '2026-12-10T09:00:00Z')] : [v('3.1.0', '2026-12-10T07:00:00Z', '2026-12-10T04:10:00Z')] } },
      ] },
      t: { buckets: recente
        ? [{ ...v('0042', '2026-12-10T11:00:00Z', '2026-12-10T08:30:00Z'), c: { buckets: [{ key: '42 - Loja Azul' }] } }, v('N/A', '2026-12-10T11:00:00Z'), v('-1', '2026-12-10T11:00:00Z')]
        : [v('42', '2026-12-10T06:00:00Z', '2026-12-10T05:00:00Z')] },
      cl: { buckets: recente ? [v('7 - Mercado Sol', '2026-12-10T10:00:00Z'), v('Padaria Lua', '2026-12-10T09:00:00Z'), v('-3 - Sistema', '2026-12-10T09:00:00Z')] : [] },
    }];
    return new Response(JSON.stringify({ rawResponse: { hits: { total: { value: 9 } }, aggregations: { amb: { buckets: amb } } } }));
  };
  const cfg = withDefaults({ url: 'https://k.test', campos: { ...DEFAULT_LOGS_CONFIG.campos, ambiente: 'ambiente', host: 'host', versao: 'versao', tenant: 'tenant', cliente: 'cliente' } });
  const con = connection(cfg, undefined, fetch as typeof globalThis.fetch);
  const fonte: LogSource = { id: 'api', nome: 'API', indice: 'logs-*', ativo: true };
  const r = await fetchInventory(con, cfg, fonte, new Date('2026-12-10T04:00:00Z'), new Date('2026-12-10T12:00:00Z'), 0);
  // a versão atual (3.2.0) apareceu às 09h; a 1.0.0.0 é descartada
  assert.deepEqual(r.hosts, [{ ambiente: 'cliente-norte', host: 'srv-a', documentos: 6, ultima: '2026-12-10T11:00:00.000Z', versao: '3.2.0', desde: '2026-12-10T09:00:00.000Z' }]);
  assert.deepEqual(r.clientes, [
    { ambiente: 'cliente-norte', tenant: '42', nome: 'Loja Azul', primeira: '2026-12-10T05:00:00.000Z', ultima: '2026-12-10T11:00:00.000Z' },
    { ambiente: 'cliente-norte', tenant: '7', nome: 'Mercado Sol', primeira: '2026-12-10T10:00:00.000Z', ultima: '2026-12-10T10:00:00.000Z' },
    { ambiente: 'cliente-norte', nome: 'Padaria Lua', primeira: '2026-12-10T09:00:00.000Z', ultima: '2026-12-10T09:00:00.000Z' },
  ]);
  assert.deepEqual(r.vazios, []);
  // 2 fatias de 4 h; a primeira tentou o .keyword antes; a segunda já sabe o campo
  assert.equal(pedidos.length, 3);
  assert.ok(JSON.stringify(pedidos).includes('"size":0'));

  // versão que já estava lá no começo da leitura: "desde" é só um limite
  const cfg2 = withDefaults({ ...cfg, campos: { ...cfg.campos, tenant: '', cliente: 'nome_cliente' } });
  const r2 = await fetchInventory(con, cfg2, fonte, new Date('2026-12-10T04:00:00Z'), new Date('2026-12-10T08:00:00Z'), 0);
  assert.equal(r2.hosts[0]!.desdeAntes, true);
  assert.deepEqual(r2.vazios, ['nome_cliente']);
});

test('clientes: nome "123 - Empresa", tipos de servidor e linha de versão', () => {
  assert.deepEqual(parseClientName(' 0012 -  Loja  Azul '), { tenant: '12', nome: 'Loja Azul' });
  assert.deepEqual(parseClientName('Padaria Lua'), { nome: 'Padaria Lua' });
  assert.equal(parseClientName('-1 - Sistema'), undefined);
  assert.equal(parseClientName('N/A'), undefined);

  const { regras, erros } = parseServerTypes('# comentário\nWEB = web|iis\nAPI: api\nignorar = auth\nruim = (');
  assert.deepEqual(regras.map((x) => x.tipo), ['WEB', 'API', 'ignorar']);
  assert.equal(erros.length, 1);
  assert.equal(serverType(regras, 'PRD-WEB-01'), 'WEB');
  assert.equal(serverType(regras, 'srv-api-2'), 'API');
  assert.equal(serverType(regras, 'srv-auth-1'), 'ignorar');
  assert.equal(serverType(regras, 'srv-db'), '');
  assert.equal(versionLine('2026.3.0.15+abc'), '2026.3.0');
  assert.equal(versionLine('v2'), undefined);
  // configuração salva antes das chaves novas: entram vazias (e não "undefined")
  const salva = JSON.parse(JSON.stringify({ campos: { ambiente: 'amb' } }));
  assert.equal(withDefaults(salva).campos.cliente, '');
  assert.equal(withDefaults(salva).tiposServidor, '');
});

test('inventário acumulado: "desde" sobrevive entre leituras e quem sumiu fica um tempo', () => {
  const agora = new Date('2026-12-20T12:00:00Z');
  const h = (host: string, versao: string, desde: string, ultima = '2026-12-20T11:00:00Z', desdeAntes?: boolean) =>
    ({ ambiente: 'norte', host, versao, desde, ultima, documentos: 1, fontes: ['API'], ...(desdeAntes ? { desdeAntes } : {}) });
  const anterior: Inventory = {
    em: '2026-12-19T12:00:00Z', horas: 24, avisos: [],
    hosts: [
      h('srv-a', '3.2.0+b1', '2026-12-15T10:00:00Z', '2026-12-19T11:00:00Z', true),
      h('srv-b', '3.1.0', '2026-12-10T10:00:00Z', '2026-12-19T11:00:00Z'),
      h('srv-velho', '3.0.0', '2026-12-01T00:00:00Z', '2026-12-10T00:00:00Z'),
      h('srv-sumiu', '3.2.0', '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z'),
    ],
    clientes: [
      { ambiente: 'norte', tenant: '1', fonte: 'API', primeira: '2026-11-01T00:00:00Z', ultima: '2026-12-19T00:00:00Z' },
      { ambiente: 'norte', tenant: '2', fonte: 'API', primeira: '2026-09-01T00:00:00Z', ultima: '2026-10-01T00:00:00Z' },
    ],
  };
  const m = mergeInventory(anterior, [
    h('srv-a', '3.2.0+b2', '2026-12-19T12:00:00Z', undefined, true),
    h('srv-b', '3.2.0', '2026-12-20T09:00:00Z'),
  ], [{ ambiente: 'norte', tenant: '1', nome: 'Loja', fonte: 'API', primeira: '2026-12-19T12:00:00Z', ultima: '2026-12-20T11:00:00Z' }], agora);
  const por = new Map(m.hosts.map((x) => [x.host, x]));
  // mesma versão base: fica a data mais antiga (e o "antes de")
  assert.equal(por.get('srv-a')!.desde, '2026-12-15T10:00:00Z');
  assert.equal(por.get('srv-a')!.desdeAntes, true);
  // trocou de versão: "desde" é o da leitura nova
  assert.equal(por.get('srv-b')!.desde, '2026-12-20T09:00:00Z');
  // sumiu há 2 dias: continua (inativo); sumiu há 10 dias: sai
  assert.ok(por.has('srv-sumiu'));
  assert.ok(!por.has('srv-velho'));
  assert.deepEqual(m.clientes.map((c) => [c.tenant, c.nome, c.primeira]), [['1', 'Loja', '2026-11-01T00:00:00Z']]);
});

test('cadastro local: valida o JSON e junta nomes de ambiente', () => {
  const c = parseCatalog(JSON.stringify({
    ambientes: [{ id: 'NRT', nome: 'Norte', tipo: 'Privada', nomes: ['norte', 'NORTE-PRD'] }, { id: 'NRT' }],
    clientes: [{ ambiente: 'NRT', tenant: 1, nome: 'Loja Azul', alias: 'azul' }, { ambiente: 'NRT', tenant: '1', nome: 'Duplicado' }, { ambiente: 'SUL', nome: 'Sem tenant' }],
  }), new Date('2026-12-20T00:00:00Z'));
  assert.deepEqual(c.ambientes, [{ id: 'NRT', nome: 'Norte', tipo: 'Privada', nomes: ['NRT', 'norte', 'NORTE-PRD'] }]);
  assert.deepEqual(c.clientes.map((x) => [x.ambiente, x.tenant, x.nome]), [['NRT', '1', 'Loja Azul'], ['SUL', undefined, 'Sem tenant']]);
  assert.throws(() => parseCatalog('{'), /JSON válido/);
  assert.throws(() => parseCatalog('{"ambientes":[{"nome":"x"}]}'), /sem "id"/);
  assert.throws(() => parseCatalog('{"clientes":[{"ambiente":"x"}]}'), /"ambiente" e "nome"/);
  assert.throws(() => parseCatalog('[]'), /objeto/);
});

test('visão de clientes: versão pelo tipo principal, divergência, cadastro e clientes dos logs', () => {
  const agora = new Date('2026-12-20T12:00:00Z');
  const store = new LogStore(':memory:');
  const cfg = withDefaults({
    fontes: [{ id: 'a', nome: 'API', indice: 'x', ativo: true }, { id: 'b', nome: 'Jobs', indice: 'y', ativo: true }],
    tiposServidor: 'WEB = web\nSER = ser\nignorar = auth',
  });
  const h = (ambiente: string, host: string, versao: string, ultima = '2026-12-20T11:00:00Z', fonte = 'API') =>
    ({ ambiente, host, versao, ultima, documentos: 1, fontes: [fonte], desde: '2026-12-18T10:00:00Z' });
  const inv: Inventory = {
    em: agora.toISOString(), horas: 24, avisos: [],
    hosts: [
      h('norte', 'NRT-WEB-01', '3.2.0'), h('NORTE-PRD', 'NRT-WEB-02', '3.2.0'), h('norte', 'NRT-WEB-03', '3.1.0'),
      h('norte', 'NRT-SER-01', '3.3.0'), h('norte', 'NRT-AUTH-01', '9.9.9'),
      h('norte', 'NRT-JOB-01', '7.0.0', undefined, 'Jobs'),
      h('sul', 'SUL-SER-01', '2.0.0'),
      h('leste', 'LST-WEB-01', '3.2.0', '2026-12-15T00:00:00Z'),
    ],
    clientes: [
      { ambiente: 'norte', tenant: '1', nome: 'Loja Azul (log)', fonte: 'API', primeira: '2026-12-01T00:00:00Z', ultima: '2026-12-20T10:00:00Z' },
      { ambiente: 'sul', tenant: '9', fonte: 'API', primeira: '2026-12-01T00:00:00Z', ultima: '2026-12-20T10:00:00Z' },
      { ambiente: 'sul', nome: 'Padaria Lua', fonte: 'API', primeira: '2026-12-01T00:00:00Z', ultima: '2026-12-20T09:00:00Z' },
    ],
  };
  const catalogo = parseCatalog(JSON.stringify({
    ambientes: [{ id: 'NRT', nome: 'Norte', tipo: 'Privada', nomes: ['norte', 'NORTE-PRD'] }, { id: 'OES', nome: 'Oeste', tipo: 'Pública' }],
    clientes: [{ ambiente: 'NRT', tenant: '001', nome: 'Loja Azul', alias: 'azul' }, { ambiente: 'OES', tenant: '5', nome: 'Mercado Sol' }],
  }));
  const v = clientsView(store, cfg, catalogo, inv, 24, agora);
  const nrt = v.ambientes.find((a) => a.id === 'NRT')!;
  assert.equal(nrt.nome, 'Norte');
  assert.deepEqual(nrt.nomes, ['NORTE-PRD', 'norte']);
  // WEB vem antes de SER nas regras: a versão é a mais comum entre os WEB; auth fica fora
  assert.equal(nrt.versoes[0]!.fonte, 'API');
  assert.equal(nrt.versoes[0]!.versao, '3.2.0');
  assert.equal(nrt.versoes[0]!.tipoPrincipal, 'WEB');
  assert.equal(nrt.versoes[0]!.linha, '3.2.0');
  assert.deepEqual(nrt.versoes[0]!.outras.map((o) => [o.tipo, o.versao, o.hosts.length]), [['WEB', '3.1.0', 1], ['SER', '3.3.0', 1]]);
  assert.equal(nrt.versoes[1]!.fonte, 'Jobs');
  assert.ok(!nrt.servidores.some((s) => s.host === 'NRT-AUTH-01'));
  assert.equal(nrt.status, 'divergente');
  // sem servidor WEB, a versão sai dos SER
  assert.equal(v.ambientes.find((a) => a.id === 'sul')!.versoes[0]!.versao, '2.0.0');
  assert.equal(v.ambientes.find((a) => a.id === 'leste')!.status, 'sem-atividade');
  assert.equal(v.ambientes.find((a) => a.id === 'OES')!.status, 'sem-log');
  assert.deepEqual(v.tipos, ['Privada', 'Pública']);

  const por = new Map(v.clientes.map((c) => [c.nome ?? `#${c.tenant}`, c]));
  // cliente do cadastro que aparece nos logs: um só, com o nome do cadastro
  assert.equal(por.get('Loja Azul')!.origem, 'ambos');
  assert.equal(por.get('Loja Azul')!.ultima, '2026-12-20T10:00:00Z');
  assert.ok(!por.has('Loja Azul (log)'));
  assert.equal(por.get('Mercado Sol')!.origem, 'cadastro');
  assert.equal(por.get('#9')!.origem, 'logs');
  assert.equal(por.get('Padaria Lua')!.ambiente, 'sul');
  assert.equal(nrt.clientes, 1);

  // sem cadastro e sem regras: cada nome dos logs é um ambiente, e a versão é a mais comum
  const simples = clientsView(store, withDefaults({}), null, inv, 24, agora);
  assert.ok(simples.ambientes.some((a) => a.id === 'norte') && simples.ambientes.some((a) => a.id === 'NORTE-PRD'));
  assert.equal(simples.ambientes.find((a) => a.id === 'norte')!.versoes[0]!.tipoPrincipal, undefined);
});


test('coleta: páginas planejadas pela contagem por fatia, sem baixar documento duas vezes', async () => {
  // planejamento puro
  const de = new Date('2026-12-10T10:00:00Z');
  const ate = new Date('2026-12-10T11:00:00Z');
  const m = (min: number) => de.getTime() + min * 60e3;
  const plano = planPages([{ inicio: m(0), n: 3 }, { inicio: m(1), n: 3 }, { inicio: m(5), n: 12 }, { inicio: m(9), n: 2 }], 60e3, de, ate, 5);
  assert.deepEqual(plano.paginas.map(([a, b]) => [a.toISOString().slice(11, 16), b.toISOString().slice(11, 16)]), [['10:00', '10:01'], ['10:01', '10:05'], ['10:06', '11:00']]);
  assert.deepEqual(plano.grandes.map(([a, b]) => [a.toISOString().slice(11, 16), b.toISOString().slice(11, 16)]), [['10:05', '10:06']]);

  // janela com muitos erros: cada documento baixado uma vez (fora a primeira página, que traz a contagem)
  const docs: { ts: string; msg: string; amb: string; host: string; versao: string }[] = [];
  for (let i = 0; i < 300; i++) docs.push({ ts: new Date(de.getTime() + i * 11_000).toISOString(), msg: erro('Pico'), amb: 'norte', host: 'srv', versao: '1.0' });
  // rajada: 40 erros no mesmo minuto (maior que a página), recontada por segundo
  for (let i = 0; i < 40; i++) docs.push({ ts: new Date(m(30) + i * 1000).toISOString(), msg: erro('Rajada'), amb: 'norte', host: 'srv', versao: '1.0' });
  const { fetch, baixados } = fakeCluster(docs);
  const cfg = config();
  const con = connection(cfg, undefined, fetch);
  const lidos: string[] = [];
  for await (const parte of fetchErrors(con, cfg, cfg.fontes[0]!, de, ate, 0, 25)) lidos.push(...parte.map((o) => o.docId));
  assert.equal(new Set(lidos).size, docs.length);
  assert.equal(lidos.length, docs.length);
  assert.ok(baixados.length <= docs.length + 25, `baixou ${baixados.length} para ${docs.length}`);
});

test('coleta: pico com mais erros que uma página no mesmo segundo e no mesmo milissegundo não trava', async () => {
  const de = new Date('2026-12-16T14:00:00Z');
  const ate = new Date('2026-12-16T15:00:00Z');
  const seg = Date.parse('2026-12-16T14:03:21.000Z');
  const docs: { ts: string; msg: string; amb: string; host: string; versao: string }[] = [];
  for (let i = 0; i < 200; i++) docs.push({ ts: new Date(de.getTime() + i * 17_000).toISOString(), msg: erro('Normal'), amb: 'norte', host: 'srv', versao: '1.0' });
  // 90 erros espalhados pelos milissegundos do mesmo segundo (mais que a página de 25)
  for (let i = 0; i < 90; i++) docs.push({ ts: new Date(seg + i * 7).toISOString(), msg: erro('Pico'), amb: 'norte', host: 'srv', versao: '1.0' });
  // 70 erros com o mesmo instante exato (log gravado com precisão de segundo, por exemplo)
  for (let i = 0; i < 70; i++) docs.push({ ts: new Date(seg + 999).toISOString(), msg: erro('Mesmo'), amb: 'sul', host: 'srv', versao: '1.0' });
  const { fetch, baixados } = fakeCluster(docs);
  const cfg = config();
  const con = connection(cfg, undefined, fetch);
  const avisos: string[] = [];
  const lidos: string[] = [];
  for await (const parte of fetchErrors(con, cfg, cfg.fontes[0]!, de, ate, 0, 25, (m) => avisos.push(m))) lidos.push(...parte.map((o) => o.docId));
  assert.equal(new Set(lidos).size, docs.length, 'nenhum erro fica de fora');
  assert.equal(lidos.length, docs.length, 'nenhum erro vem duas vezes');
  assert.deepEqual(avisos, []);
  assert.ok(baixados.length <= docs.length * 2, `baixou ${baixados.length} para ${docs.length}`);
});

test('coleta: milissegundo com mais erros que o Elasticsearch entrega traz o máximo e avisa, sem travar', async () => {
  const de = new Date('2026-12-16T14:00:00Z');
  const ate = new Date('2026-12-16T15:00:00Z');
  const instante = '2026-12-16T14:03:21.000Z';
  const docs: { ts: string; msg: string; amb: string; host: string; versao: string }[] = [];
  for (let i = 0; i < 10_050; i++) docs.push({ ts: instante, msg: erro('Rajada'), amb: 'norte', host: 'srv', versao: '1.0' });
  docs.push({ ts: '2026-12-16T14:30:00.000Z', msg: erro('Depois'), amb: 'norte', host: 'srv', versao: '1.0' });
  const cfg = config();
  const con = connection(cfg, undefined, fakeCluster(docs).fetch);
  const avisos: string[] = [];
  const lidos = new Set<string>();
  for await (const parte of fetchErrors(con, cfg, cfg.fontes[0]!, de, ate, 0, 4000, (m) => avisos.push(m))) for (const o of parte) lidos.add(o.docId);
  assert.equal(lidos.size, 10_001); // os 10 000 que o Elasticsearch entrega e o erro de depois
  assert.equal(avisos.length, 1);
  assert.match(avisos[0]!, /10\.050 erros no mesmo milissegundo \(2026-12-16T14:03:21\.000Z\).*50 ficaram de fora/);

  // pela coleta: o aviso aparece uma vez, a janela é gravada e o cursor anda
  const agora = new Date('2026-12-16T15:10:00Z');
  const store = new LogStore(':memory:');
  const cfgColeta = withDefaults({ ...cfg, horasPrimeiraColeta: 2, minutosAtraso: 0 });
  const r = await collect({ store, cfg: cfgColeta, noise: new Noise([]), con: connection(cfgColeta, undefined, fakeCluster(docs).fetch), agora, esperaMs: 0 });
  assert.equal(r.documentos, 10_001);
  assert.equal(r.avisos.filter((a) => a.includes('mesmo milissegundo')).length, 1);
  assert.equal(store.cursor(cfgColeta.fontes[0]!.id)!.ate, '2026-12-16T15:10:00.000Z');
});

test('filtro da coleta vai na consulta: ambientes fora, só alguns ambientes e a consulta do Kibana', () => {
  const de = new Date('2026-12-10T10:00:00Z');
  const ate = new Date('2026-12-10T11:00:00Z');
  const base = withDefaults({ campos: { ...withDefaults({}).campos, ambiente: 'ambiente', mensagem: 'excecao.Mensagem' } });
  assert.equal(base.filtro.modoAmbientes, 'excluir');
  assert.equal(hasCollectFilter(base.filtro), false);
  const semFiltro = errorQuery(base, de, ate) as any;
  assert.equal(semFiltro.query.bool.must_not, undefined);

  const fora = errorQuery({ ...base, filtro: { modoAmbientes: 'excluir', ambientes: ['sup-80', 'DRT'], consulta: 'not host : *TST* and timeout' } }, de, ate) as any;
  assert.deepEqual(fora.query.bool.must_not, [{ terms: { ambiente: ['sup-80', 'DRT'] } }, { terms: { 'ambiente.keyword': ['sup-80', 'DRT'] } }]);
  const qs = fora.query.bool.filter.find((f: any) => f.query_string).query_string;
  assert.equal(qs.query, 'NOT host:*TST* AND timeout');
  assert.equal(qs.default_field, 'excecao.Mensagem', 'termo sem campo procura na mensagem');
  assert.ok(fora.query.bool.filter.some((f: any) => f.range), 'a janela continua no filtro');

  const so = errorQuery({ ...base, filtro: { modoAmbientes: 'somente', ambientes: ['loja-sul'], consulta: '' } }, de, ate) as any;
  assert.equal(so.query.bool.must_not, undefined);
  assert.deepEqual(so.query.bool.filter.find((f: any) => f.bool).bool.should, [{ terms: { ambiente: ['loja-sul'] } }, { terms: { 'ambiente.keyword': ['loja-sul'] } }]);
  assert.equal(so.query.bool.filter.some((f: any) => f.query_string), false);
});

test('consulta do Kibana: KQL vira Lucene sem mexer no que está entre aspas; aspas e parênteses sem par são acusados', () => {
  assert.equal(toLucene('ambiente : "sup-80" and not host : TST*'), 'ambiente:"sup-80" AND NOT host:TST*');
  assert.equal(toLucene('nivel: (ERROR or FATAL) and duracao >= 10'), 'nivel:(ERROR OR FATAL) AND duracao:>=10');
  assert.equal(toLucene('NOT ambiente:(DRT OR STG) AND msg:"a and b : c"'), 'NOT ambiente:(DRT OR STG) AND msg:"a and b : c"');
  assert.equal(toLucene('  timeout  '), 'timeout');
  assert.equal(checkQuery('a:"b'), 'Tem aspas sem fechar.');
  assert.equal(checkQuery('(a or b'), 'Tem um "(" sem ")".');
  assert.equal(checkQuery('a)'), 'Tem um ")" sem "(".');
  assert.equal(checkQuery('"x (" and y'), undefined);
});

test('consulta de erro sem nível não usa curinga no começo do termo', () => {
  const q = JSON.stringify(errorQuery(withDefaults({}), new Date('2026-12-10T10:00:00Z'), new Date('2026-12-10T11:00:00Z')));
  assert.ok(!/[ "(]\*\w/.test(q), q);
});

test('filtros do painel: busca, ambiente, versão, fonte, agrupamento e novos, no banco local', async () => {
  const agora = new Date('2026-12-10T12:00:00Z');
  const t = (h: number) => new Date(agora.getTime() - h * H).toISOString();
  const docs: { ts: string; msg: string; amb: string; host: string; versao: string; tenant?: string }[] = [];
  for (let h = 70; h > 1; h -= 3) docs.push({ ts: t(h), msg: erro('Antigo'), amb: 'norte', host: 'srv-a', versao: '1.0', tenant: 't1' });
  for (let h = 5; h > 1; h--) docs.push({ ts: t(h), msg: erro('Novo'), amb: 'sul', host: 'srv-b', versao: '2.0', tenant: 't2' });
  docs.push({ ts: t(3), msg: 'ERROR Tempo esgotado ao chamar 10.0.0.1', amb: 'sul', host: 'srv-b', versao: '2.0' });
  const store = new LogStore(':memory:');
  const cfg = withDefaults({ ...config(), horasPrimeiraColeta: 72 });
  await collect({ store, cfg, noise: new Noise([]), con: connection(cfg, undefined, fakeCluster(docs).fetch), agora, esperaMs: 0 });
  const estado = { configurado: true, coletando: false };
  const ver = (f: object, horas = 24) => overview(store, cfg, estado, horas, [], agora, f);

  const tudo = ver({});
  assert.equal(tudo.totais.assinaturas, 3);
  assert.deepEqual(tudo.opcoes.ambientes.map((a) => a.chave).sort(), ['norte', 'sul']);
  assert.deepEqual(tudo.opcoes.fontes.map((f) => f.nome), ['API']);
  // a busca acha pelo método do stack, sem diferenciar maiúsculas; curinga do LIKE é texto comum
  assert.deepEqual(ver({ texto: 'acme.novo' }).assinaturas.map((a) => a.frames[0]?.metodo), ['Acme.Novo.Executar']);
  assert.equal(ver({ texto: '%' }).assinaturas.length, 0);
  assert.equal(ver({ texto: 'tempo esgotado' }).assinaturas[0]!.base, 'mensagem');
  const sul = ver({ ambiente: 'sul' });
  assert.equal(sul.totais.erros, 5);
  assert.equal(sul.totais.ambientes, 1);
  assert.equal(sul.serie.reduce((s, x) => s + x.n, 0), 5);
  assert.equal(ver({ versao: '1.0' }).totais.assinaturas, 1);
  assert.equal(ver({ base: 'stack' }).totais.assinaturas, 2);
  assert.equal(ver({ fonte: 'outra' }).totais.erros, 0);
  // novos: primeira ocorrência dentro da janela (o "Antigo" começou 70 h atrás)
  assert.equal(ver({ novos: true }, 24).totais.assinaturas, 2);
  assert.deepEqual(cleanFilter({ texto: '  x ', base: 'outra', novos: 'sim', ambiente: '' }), { texto: 'x' });
});

test('rótulo do ambiente: nome real do cliente, sigla e tenant', () => {
  assert.equal(environmentLabel('AURORA', 'Lojas Aurora', [{ nome: 'LOJAS AURORA', tenant: '2' }]), 'LOJAS AURORA - AURORA - tenant 2');
  assert.equal(environmentLabel('PUB', 'Nuvem Pública', [{ nome: 'A', tenant: '1' }, { nome: 'B', tenant: '2' }]), 'Nuvem Pública - PUB');
  assert.equal(environmentLabel('xyz', undefined, []), 'xyz');
  // vários tenants nos logs, um só no cadastro: o do cadastro é o principal
  assert.equal(environmentLabel('MER', 'Mercado Bom', [{ nome: 'MERCADO BOM ATACADISTA', tenant: '1', cadastro: true }, { nome: 'MERCADO BOM INATIVOS', tenant: '3' }]), 'MERCADO BOM ATACADISTA - MER - tenant 1');
  const cat = parseCatalog(JSON.stringify({
    ambientes: [{ id: 'AUR', nome: 'Lojas Aurora', nomes: ['AURORA'] }, { id: 'CUI', nome: 'Cuida', nomes: ['Cuida'] }, { id: 'GCU', nome: 'Grupo Cuidar', nomes: ['Cuida'] }],
    clientes: [{ ambiente: 'AUR', tenant: 2, nome: 'LOJAS AURORA' }],
  }));
  const r = logEnvironmentLabels(cat, ['AURORA', 'cuida', 'outro']);
  assert.equal(r.get('AURORA'), 'LOJAS AURORA - AURORA - tenant 2');
  assert.equal(r.get('cuida'), 'cuida / Grupo Cuidar - cuida');
  assert.ok(!r.has('outro'));
});

test('tipos e e-mails: varredura linear dá o mesmo resultado das regex antigas', async () => {
  const { findTypes, maskEmails } = await import('../src/core/logs/signature.ts');
  const TIPO = /((?:[A-Za-z_][\w`$]*\.)*[A-Za-z_][\w`$]*?(?:Exception|Error))(?=[\s:,;)'"]|$)/g;
  const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
  const casos = [DOTNET, DOTNET_PT, JAVA, NODE, PY, 'Acme.X.FooErrorException: a', 'a.12.BException:', '9ab.BException ', 'ana.dev+x@exemplo.com.br e b@c.d', 'x@y', '@a.b', 'a@b.'];
  const partes = ['a', 'B', '_', '9', '.', '`', '$', ' ', ':', '(', ')', "'", '"', '-', '@', '+', 'Exception', 'Error', 'Ns.', '..', '\n'];
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 20000; i++) {
    let s = '';
    for (let k = 1 + Math.floor(rnd() * 12); k > 0; k--) s += partes[Math.floor(rnd() * partes.length)];
    casos.push(s);
  }
  for (const s of casos) {
    assert.deepEqual(findTypes(s), [...s.matchAll(TIPO)].map((m) => m[1]), JSON.stringify(s));
    assert.equal(maskEmails(s), s.replace(EMAIL, '<email>'), JSON.stringify(s));
  }
});

test('radar: coleta parada analisa até o fim do histórico; histórico curto diz o que falta', async () => {
  const agora = new Date('2026-12-10T12:00:00Z');
  const t = (horasAtras: number) => new Date(agora.getTime() - horasAtras * H).toISOString();
  const docs: { ts: string; msg: string; amb: string; host: string; versao: string; tenant?: string }[] = [];
  for (let h = 110; h > 30; h -= 6) docs.push({ ts: t(h), msg: erro('Antigo'), amb: 'cliente-norte', host: 'srv-a', versao: '3.1.0', tenant: 't1' });
  for (let h = 20; h > 0; h -= 2) docs.push({ ts: t(h), msg: erro('Novo'), amb: 'cliente-norte', host: 'srv-a', versao: '3.2.0', tenant: 't1' });
  docs.push({ ts: t(3), msg: erro('Antigo'), amb: 'cliente-norte', host: 'srv-b', versao: '3.1.0', tenant: 't3' });
  const cfg = config();
  const store = new LogStore(':memory:');
  await collect({ store, cfg, noise: new Noise([]), con: connection(cfg, undefined, fakeCluster(docs).fetch), agora, esperaMs: 0 });

  // 15 h depois, sem coletar: a análise vai até onde há dados e acha o mesmo que acharia na hora
  const tarde = detect(store, cfg, new Date(agora.getTime() + 15 * H));
  assert.equal(tarde.radar?.atrasada, true);
  assert.equal(tarde.radar?.ate, store.historyEnd(['api']));
  assert.ok(tarde.avisos.some((a) => /A coleta parou/.test(a)), tarde.avisos.join(' | '));
  const tipos = tarde.achados.map((a) => a.detector);
  assert.ok(tipos.includes('nova') && tipos.includes('divergencia'), JSON.stringify(tipos));

  // só 10 h de histórico: os detectores que comparam com o passado esperam, a divergência já roda
  const curto = new LogStore(':memory:');
  await collect({ store: curto, cfg: { ...cfg, horasPrimeiraColeta: 10 }, noise: new Noise([]), con: connection(cfg, undefined, fakeCluster(docs).fetch), agora, esperaMs: 0 });
  const r = detect(curto, cfg, agora);
  assert.equal(r.radar?.atrasada, false);
  assert.deepEqual([...r.radar!.esperando].sort(), ['canario', 'espalhamento', 'nova', 'pico', 'regressao']);
  assert.deepEqual(r.radar!.ligados, ['divergencia']);
  assert.ok(r.achados.some((a) => a.detector === 'divergencia'));
});

test('coleta: uma fonte que cai não derruba a outra, e conexão lenta é tentada de novo', async () => {
  const agora = new Date('2026-12-10T12:00:00Z');
  const docs = [1, 2, 3].map((h) => ({ ts: new Date(agora.getTime() - h * H).toISOString(), msg: erro('Pedido'), amb: 'cliente-norte', host: 'srv-a', versao: '3.1.0' }));
  const { fetch: base } = fakeCluster(docs);
  const timeout = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
  let lentas = 2;
  const fetch = (async (url: string, init?: RequestInit) => {
    const indice = JSON.parse(String(init?.body)).params.index as string;
    if (indice.startsWith('fora')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    if (lentas > 0) { lentas--; throw timeout(); }
    return base(url, init);
  }) as typeof globalThis.fetch;
  const cfg = withDefaults({
    url: 'https://k.test', horasPrimeiraColeta: 6, minutosAtraso: 0,
    fontes: [{ id: 'api', nome: 'API', indice: 'logs-*', ativo: true }, { id: 'fora', nome: 'Fora', indice: 'fora-*', ativo: true }],
  });
  const store = new LogStore(':memory:');
  const r = await collect({ store, cfg, noise: new Noise([]), con: connection(cfg, undefined, fetch), agora, esperaMs: 0 });
  assert.equal(r.documentos, 3);
  assert.equal(lentas, 0);
  assert.equal(r.avisos.length, 1);
  assert.match(r.avisos[0]!, /^Fora: .*ENOTFOUND/);
  assert.ok(store.cursor('api'));
  assert.equal(store.cursor('fora'), undefined);

  // as duas caem: a coleta falha com o motivo
  const soFora = withDefaults({ ...cfg, fontes: [cfg.fontes[1]!] });
  await assert.rejects(collect({ store: new LogStore(':memory:'), cfg: soFora, noise: new Noise([]), con: connection(soFora, undefined, fetch), agora, esperaMs: 0 }), /ENOTFOUND/);
});
