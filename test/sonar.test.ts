import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  combinedRisk, matchFile, projectKeyFromProperties, projectView, sonarBrief, sonarConnection, SonarStore, suggestFolder, summaries, syncSonar, testSonar, toIssue,
} from '../src/core/sonar/index.ts';
import type { SonarConfig } from '../src/shared/sonar.ts';

type Rota = (q: URLSearchParams) => unknown;

/** Sonar falso: responde por caminho e conta as chamadas. */
function fakeSonar(rotas: Record<string, Rota>, opts: { token?: string } = {}) {
  const chamadas: string[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    chamadas.push(`${u.pathname}?${u.searchParams}`);
    const auth = (init?.headers as Record<string, string>)?.Authorization;
    if (opts.token && auth !== `Basic ${Buffer.from(`${opts.token}:`).toString('base64')}`) return new Response('{}', { status: 401 });
    const rota = rotas[u.pathname];
    if (!rota) return new Response(JSON.stringify({ errors: [{ msg: 'Component not found' }] }), { status: 404 });
    const r = rota(u.searchParams);
    if (r instanceof Response) return r;
    return new Response(JSON.stringify(r), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch, chamadas };
}

const issue = (key: string, type: string, severity: string, path: string, line: number, msg = 'problema') =>
  ({ key, type, severity, rule: `csharpsquid:S${key.length}`, component: `vendas-api:${path}`, line, message: msg, creationDate: '2026-12-01T10:00:00+0000', tags: ['cwe'] });

function rotasVendas(analise = '2026-12-15T09:00:00+0000') {
  return {
    '/api/system/status': () => ({ status: 'UP', version: '10.6.0.92116' }),
    '/api/users/current': () => ({ isLoggedIn: true, login: 'ana', name: 'Ana Lima' }),
    '/api/components/search': () => ({ paging: { pageIndex: 1, pageSize: 500, total: 2 }, components: [{ key: 'vendas-api', name: 'Vendas API' }, { key: 'estoque', name: 'Estoque' }] }),
    '/api/components/show': (q: URLSearchParams) => q.get('component') === 'vendas-api'
      ? { component: { key: 'vendas-api', name: 'Vendas API', analysisDate: analise, version: '5.4.0' } }
      : new Response(JSON.stringify({ errors: [{ msg: 'not found' }] }), { status: 404 }),
    '/api/qualitygates/project_status': () => ({ projectStatus: { status: 'ERROR', conditions: [{ status: 'ERROR', metricKey: 'new_coverage', comparator: 'LT', errorThreshold: '80', actualValue: '61.2' }] } }),
    '/api/measures/component': () => ({ component: { measures: [
      { metric: 'bugs', value: '3' }, { metric: 'vulnerabilities', value: '1' }, { metric: 'code_smells', value: '40' }, { metric: 'coverage', value: '58.4' },
      { metric: 'reliability_rating', value: '3.0' }, { metric: 'security_rating', value: '2.0' }, { metric: 'sqale_rating', value: '1.0' }, { metric: 'ncloc', value: '12000' },
    ] } }),
    '/api/issues/search': (q: URLSearchParams) => {
      const bugs = [
        issue('AX1', 'BUG', 'CRITICAL', 'src/Vendas/Pedido/PedidoService.cs', 42, 'Possível NullReference em cliente'),
        issue('AX2', 'VULNERABILITY', 'BLOCKER', 'src/Vendas/Pagamento/Gateway.cs', 10, 'Senha fixa no código'),
        issue('AX3', 'BUG', 'MINOR', 'src/Vendas/Nota/NotaService.cs', 7),
      ];
      const smells = [issue('AX4', 'CODE_SMELL', 'MAJOR', 'src/Vendas/Pedido/PedidoService.cs', 90, 'Método muito longo')];
      const lista = q.get('types') === 'CODE_SMELL' ? smells : bugs;
      return { total: lista.length, paging: { total: lista.length }, issues: lista, components: [] };
    },
    '/api/hotspots/search': () => ({ hotspots: [{ key: 'H1', component: 'vendas-api:src/Vendas/Pagamento/Gateway.cs', securityCategory: 'weak-cryptography', vulnerabilityProbability: 'HIGH', message: 'Use um algoritmo forte', line: 22 }], components: [] }),
    '/api/measures/component_tree': () => ({ components: [
      { path: 'src/Vendas/Pedido/PedidoService.cs', measures: [{ metric: 'coverage', value: '12.5' }, { metric: 'uncovered_lines', value: '140' }] },
      { path: 'src/Vendas/Nota/NotaService.cs', measures: [{ metric: 'coverage', value: '91.0' }, { metric: 'uncovered_lines', value: '5' }] },
    ] }),
  };
}

const cfg = (projetos: SonarConfig['projetos'] = [{ chave: 'vendas-api', nome: 'Vendas API', pasta: 'C:/dev/vendas-api' }]): SonarConfig => ({ url: 'https://sonar.test/', projetos, intervaloHoras: 6 });

test('sonar: teste da conexão diz versão, usuário e projetos; token recusado tem mensagem clara', async () => {
  const { fetch } = fakeSonar(rotasVendas(), { token: 'squ_ok' });
  const r = await testSonar(sonarConnection(cfg(), 'squ_ok', fetch));
  assert.deepEqual(r, { versao: '10.6.0.92116', usuario: 'Ana Lima', projetos: 2 });
  await assert.rejects(testSonar(sonarConnection(cfg(), 'squ_errado', fetch)), /recusou o token \(401\)/);
  assert.throws(() => sonarConnection({ url: 'sonar.test' }, 'x'), /http:\/\/ ou https:\/\//);
});

test('sonar: sincroniza, não baixa de novo sem análise nova, e um projeto que falha não derruba o outro', async () => {
  const store = new SonarStore(':memory:');
  const s = fakeSonar(rotasVendas());
  const con = sonarConnection(cfg(), 't', s.fetch);
  const r1 = await syncSonar({ con, store, cfg: cfg() });
  assert.equal(r1.atualizados, 1);
  const p = store.project('vendas-api')!;
  assert.equal(p.gate, 'ERROR');
  assert.equal(p.medidas.coverage, 58.4);
  assert.equal(store.issues('vendas-api').total, 4);
  assert.equal(store.issues('vendas-api').lista[0]!.chave, 'AX2', 'bloqueante primeiro');
  assert.equal(store.issues('vendas-api', { severidade: 'MAJOR' }).total, 3);
  assert.equal(store.issues('vendas-api', { texto: 'senha' }).lista[0]!.arquivo, 'src/Vendas/Pagamento/Gateway.cs');

  const antes = s.chamadas.filter((c) => c.startsWith('/api/issues/search')).length;
  const r2 = await syncSonar({ con, store, cfg: cfg() });
  assert.equal(r2.atualizados, 0);
  assert.equal(s.chamadas.filter((c) => c.startsWith('/api/issues/search')).length, antes, 'mesma análise: não baixa os apontamentos');
  await syncSonar({ con, store, cfg: cfg(), forcar: true });
  assert.ok(s.chamadas.filter((c) => c.startsWith('/api/issues/search')).length > antes);

  // estoque não existe no Sonar: aviso e erro guardado, vendas continua
  const dois = cfg([{ chave: 'vendas-api', nome: 'Vendas API', pasta: 'C:/dev/vendas-api' }, { chave: 'estoque', nome: 'Estoque', pasta: 'C:/dev/estoque' }]);
  const r3 = await syncSonar({ con, store, cfg: dois, forcar: true });
  assert.equal(r3.atualizados, 1);
  assert.match(r3.avisos[0]!, /Estoque: Não encontrado no SonarQube \(404\)/);
  assert.match(store.project('estoque')!.erro!, /404/);
  await assert.rejects(syncSonar({ con, store, cfg: cfg([{ chave: 'estoque', nome: 'Estoque' }]) }), /404/, 'todos falharam');
  // projeto que saiu da lista sai do banco
  assert.equal(store.project('vendas-api'), undefined);
});

test('sonar: apontamento de servidor 10.x só com impactos vira tipo e gravidade', () => {
  const i = toIssue({ key: 'K', rule: 'r', component: 'p:src/a.ts', message: 'm', impacts: [{ softwareQuality: 'SECURITY', severity: 'HIGH' }] }, new Map());
  assert.equal(i?.tipo, 'VULNERABILITY');
  assert.equal(i?.severidade, 'CRITICAL');
  assert.equal(i?.arquivo, 'src/a.ts');
  assert.equal(toIssue({ key: 'K', message: 'sem tipo' }, new Map()), null);
});

test('sonar: arquivo do stack casa com o do repositório pelo fim do caminho', () => {
  const arquivos = ['src/Vendas/Pedido/PedidoService.cs', 'src/Compras/Pedido/PedidoService.cs', 'src/Vendas/Nota/NotaService.cs', 'web/app/pedido.ts'];
  assert.equal(matchFile({ local: 'Pedido/PedidoService.cs', arquivo: 'C:\\agent\\_work\\1\\s\\src\\Vendas\\Pedido\\PedidoService.cs' }, arquivos), 'src/Vendas/Pedido/PedidoService.cs');
  assert.equal(matchFile({ local: 'x', arquivo: 'D:/build/Nota/NotaService.cs' }, arquivos), 'src/Vendas/Nota/NotaService.cs', 'nome único basta');
  assert.equal(matchFile({ local: 'x', arquivo: '/build/Pedido/PedidoService.cs' }, arquivos), undefined, 'dois candidatos empatados: não chuta');
  assert.equal(matchFile({ local: 'Acme.Vendas.NotaService' }, arquivos), 'src/Vendas/Nota/NotaService.cs', 'sem arquivo: pela classe');
  assert.equal(matchFile({ local: 'Acme.Vendas.PedidoService' }, arquivos), undefined, 'classe ambígua');
});

test('sonar: risco combinado, visões da tela e contexto do agente', async () => {
  const store = new SonarStore(':memory:');
  const con = sonarConnection(cfg(), 't', fakeSonar(rotasVendas()).fetch);
  await syncSonar({ con, store, cfg: cfg() });
  const pontos = [
    { local: 'Pedido/PedidoService.cs', arquivo: 'C:\\build\\src\\Vendas\\Pedido\\PedidoService.cs', n: 1800, assinaturas: 2, ambientes: 3 },
    { local: 'Nota/NotaService.cs', arquivo: 'C:\\build\\src\\Vendas\\Nota\\NotaService.cs', n: 20, assinaturas: 1, ambientes: 1 },
    { local: 'Acme.Estoque.Reserva', n: 500, assinaturas: 1, ambientes: 1 },
  ];
  const risco = combinedRisk(store, 'vendas-api', pontos);
  assert.deepEqual(risco.map((r) => r.arquivo), ['src/Vendas/Pedido/PedidoService.cs', 'src/Vendas/Nota/NotaService.cs']);
  assert.deepEqual(risco[0]!.sonar, { bugs: 1, vulnerabilidades: 0, smells: 1, hotspots: 0, graves: 1, cobertura: 12.5 });
  assert.equal(risco[0]!.producao.erros, 1800);

  const [resumo] = summaries(store, cfg(), () => 2);
  assert.deepEqual(resumo!.issues, { BUG: 2, VULNERABILITY: 1, CODE_SMELL: 1 });
  assert.equal(resumo!.hotspots, 1);
  const v = projectView(store, cfg(), 'vendas-api', { tipo: 'BUG' }, pontos)!;
  assert.equal(v.totalIssues, 2);
  assert.equal(v.porTipo.CODE_SMELL, 1, 'os chips contam todos os tipos');
  assert.equal(v.url, 'https://sonar.test/dashboard?id=vendas-api');
  assert.equal(projectView(store, cfg(), 'vendas-api', {}, undefined)!.temLogs, false);

  const link = cfg().projetos[0]!;
  const brief = sonarBrief(store, cfg(), link, {}, pontos);
  assert.match(brief, /Quality gate: Reprovado \(new_coverage 61\.2, limite 80\)/);
  assert.match(brief, /Confiabilidade C \(3 bugs\)/);
  assert.match(brief, /## Risco combinado[\s\S]*PedidoService\.cs: 1 bug\(s\), 1 smell\(s\), cobertura 12,5%; em produção 1\.800 erros/);
  assert.match(brief, /\[Vulnerabilidade · Bloqueante\] src\/Vendas\/Pagamento\/Gateway\.cs:10: Senha fixa/);
  assert.doesNotMatch(brief, /NotaService\.cs:7|Método muito longo/, 'padrão: bug e vulnerabilidade de alto para cima');
  assert.match(brief, /Hotspots de segurança[\s\S]*Use um algoritmo forte/);
  const smells = sonarBrief(store, cfg(), link, { tipos: ['CODE_SMELL'], severidade: 'MINOR', max: 5 });
  assert.match(smells, /Método muito longo/);
  assert.doesNotMatch(smells, /Senha fixa|Risco combinado|Hotspots/);
  assert.match(sonarBrief(new SonarStore(':memory:'), cfg(), link, {}), /ainda não foi sincronizado/);
});

test('sonar: pasta sugerida pela chave do sonar-project.properties ou pelo nome', () => {
  assert.equal(projectKeyFromProperties('# x\nsonar.projectName=Vendas\n  sonar.projectKey = acme:vendas-api \n'), 'acme:vendas-api');
  assert.equal(projectKeyFromProperties('sonar.host.url=x'), undefined);
  const pastas = [
    { caminho: 'C:/dev/vendas', nome: 'vendas', chaveSonar: 'acme:vendas-api' },
    { caminho: 'C:/dev/estoque-service', nome: 'estoque-service' },
    { caminho: 'C:/dev/web', nome: 'web', repositorio: 'portal-acme' },
  ];
  assert.equal(suggestFolder({ chave: 'acme:vendas-api', nome: 'Vendas' }, pastas), 'C:/dev/vendas');
  assert.equal(suggestFolder({ chave: 'estoque_service', nome: 'Estoque Service' }, pastas), 'C:/dev/estoque-service');
  assert.equal(suggestFolder({ chave: 'portal', nome: 'Portal Acme' }, pastas), 'C:/dev/web');
  assert.equal(suggestFolder({ chave: 'outro', nome: 'Outro' }, pastas), undefined);
});

test('sonar: a pasta da conversa acha o projeto ligado (a mais funda vence) e a configuração é saneada', async () => {
  const { linkForFolder, withSonarDefaults } = await import('../src/main/sonar.ts');
  const projetos = [
    { chave: 'mono', nome: 'Monorepo', pasta: 'C:\\dev\\acme' },
    { chave: 'vendas-api', nome: 'Vendas API', pasta: 'C:/dev/acme/vendas-api/' },
    { chave: 'solto', nome: 'Sem pasta' },
  ];
  assert.equal(linkForFolder(projetos, 'c:\\dev\\acme\\vendas-api\\src')?.chave, 'vendas-api');
  assert.equal(linkForFolder(projetos, 'C:/dev/acme/web')?.chave, 'mono');
  assert.equal(linkForFolder(projetos, 'C:/dev/acme-outro'), undefined, 'prefixo de nome não conta');
  const c = withSonarDefaults({ url: ' https://sonar.test ', organizacao: ' ', projetos: [{ chave: ' x ', nome: '' }, { chave: '', nome: 'vazio' }] as never, intervaloHoras: -3 });
  assert.deepEqual(c, { url: 'https://sonar.test', projetos: [{ chave: 'x', nome: 'x' }], intervaloHoras: 6 });
});
