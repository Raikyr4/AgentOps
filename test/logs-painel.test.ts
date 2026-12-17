import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDeleteTarget, computeSignature, DEFAULT_LOGS_CONFIG, deleteTargetHours, detect, LOGS_SCHEMA_VERSION, LogStore, panel, parseCatalog, retentionCut, signatureDetail, signaturePage, tenantNames, withDefaults, type Inventory, type Occurrence } from '../src/core/logs/index.ts';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, localDayOfUtcHour, localParts, periodDays, periodRangeLabel, resolvePeriod, shiftPeriod, windowHoursFor } from '../src/shared/period.ts';
import { classifySeverity } from '../src/shared/severity.ts';
import { classifyCategory } from '../src/shared/category.ts';

// Dados sintéticos: ambientes, tenants e erros inventados.

const EXT = DEFAULT_LOGS_CONFIG.framesExternos;
const H = 3600e3;
const agora = new Date('2026-12-16T15:00:00Z'); // quarta-feira, 12:00 em São Paulo

function occ(ts: string, msg: string, amb = 'sul', tenant = 't1', nivel = 'ERROR'): Occurrence {
  return { docId: `${ts}-${msg}-${amb}-${tenant}-${Math.random()}`, ts, fonte: 'api', ambiente: amb, host: 'srv-1', tenant, versao: '1.0', processo: 'svc', nivel, mensagem: msg };
}

function popular(store: LogStore, horas = 24 * 20) {
  const tipos = ['System.TimeoutException: tempo esgotado', 'Acme.ValidationException: campo vazio', 'System.OutOfMemoryException: sem memória', 'Acme.PedidoException: falhou'];
  for (let h = horas; h >= 0; h -= 1) {
    const ts = new Date(agora.getTime() - h * H).toISOString();
    tipos.forEach((m, i) => {
      if ((h + i) % (i + 1)) return;
      const o = occ(ts, m, i % 2 ? 'norte' : 'sul', `t${h % 3}`);
      store.addOccurrence(o, computeSignature(o, EXT), null);
    });
  }
}

test('período: semana começa na segunda no fuso de São Paulo, e domingo 23h ainda é a semana anterior', () => {
  assert.deepEqual(periodDays({ tipo: 'semana' }, agora), ['2026-12-14', '2026-12-16']);
  // domingo 20/12 às 23:30 em São Paulo = segunda 02:30 UTC
  assert.deepEqual(periodDays({ tipo: 'semana' }, new Date('2026-12-21T02:30:00Z')), ['2026-12-14', '2026-12-20']);
  assert.deepEqual(periodDays({ tipo: 'hoje' }, new Date('2026-12-21T02:30:00Z')), ['2026-12-20', '2026-12-20']);
  assert.equal(localParts(Date.parse('2026-12-21T02:30:00Z')).semana, 0);
  const p = resolvePeriod({ tipo: 'semana' }, agora);
  assert.equal(p.horaIni, '2026-12-14T03'); // meia-noite de São Paulo
  assert.deepEqual(p.atual, { dias: ['2026-12-14', '2026-12-16'] });
  // anterior: segunda a quarta da semana passada, cortada na mesma hora de agora
  assert.deepEqual(p.anterior, { dias: ['2026-12-07', '2026-12-08'], horas: [['2026-12-09T03', '2026-12-09T15']] });
  const mes = resolvePeriod({ tipo: 'mes' }, new Date('2026-03-31T15:00:00Z'));
  assert.equal(mes.anteriorRotulo, '01/02 a 28/02');
  // intervalo invertido ou no futuro é ajustado
  assert.deepEqual(periodDays({ tipo: 'intervalo', de: '2026-12-30', ate: '2026-12-10' }, agora), ['2026-12-10', '2026-12-16']);
  // rollup ainda incompleto: os dias antes dele saem da tabela por hora
  const parcial = resolvePeriod({ tipo: 'semana' }, agora, '2026-12-15');
  assert.deepEqual(parcial.atual, { dias: ['2026-12-15', '2026-12-16'], horas: [['2026-12-14T03', '2026-12-15T03']] });
});

test('severidade derivada: nível, tipo e mensagem', () => {
  assert.equal(classifySeverity({ nivel: 'FATAL', tipo: 'Acme.Qualquer' }), 'critica');
  assert.equal(classifySeverity({ tipo: 'System.OutOfMemoryException' }), 'critica');
  assert.equal(classifySeverity({ tipo: 'System.TimeoutException' }), 'alta');
  assert.equal(classifySeverity({ tipo: 'Acme.ValidationException' }), 'baixa');
  assert.equal(classifySeverity({ tipo: 'Acme.PedidoException', mensagem: 'falhou' }), 'media');
  assert.equal(classifySeverity({ tipo: 'Acme.PedidoException', mensagem: 'Connection refused' }), 'alta');
});

test('migração v1 sobe, desce e sobe de novo sem perder contagens (rollup montado aos poucos)', () => {
  const store = new LogStore(':memory:');
  store.migrateTo(0);
  assert.equal(store.schemaVersion(), 0);
  // banco no formato antigo: só as tabelas da versão 0
  const ins = store.db.prepare(`INSERT INTO assinaturas(id, fonte, tipo, tipo_raiz, base, chave, frames, mensagem_norm, primeira_vez, ultima_vez, total) VALUES (?, 'api', ?, ?, 'stack', ?, '[]', 'msg', ?, ?, 1)`);
  ins.run('a1', 'System.TimeoutException', 'System.TimeoutException', 'a1', '2026-12-01T10:00:00Z', '2026-12-16T10:00:00Z');
  ins.run('a2', 'Acme.Erro', 'Acme.Erro', 'a2', '2026-12-01T10:00:00Z', '2026-12-16T10:00:00Z');
  const c = store.db.prepare('INSERT INTO contagens(assinatura, hora, ambiente, tenant, versao, host, n) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (let h = 0; h < 24 * 10; h++) c.run(h % 2 ? 'a1' : 'a2', new Date(agora.getTime() - h * H).toISOString().slice(0, 13), h % 3 ? 'sul' : 'norte', 't1', '1.0', 'srv', 1 + (h % 5));
  const soma = () => store.db.prepare('SELECT COUNT(*) AS l, SUM(n) AS n FROM contagens').get() as { l: number; n: number };
  const antes = soma();

  store.migrateTo(1);
  assert.equal(store.schemaVersion(), 1);
  assert.equal(store.rollupFrom(), '9999-99-99');
  assert.equal((store.db.prepare(`SELECT severidade FROM assinaturas WHERE id = 'a1'`).get() as { severidade: number }).severidade, 2); // alta
  let dias = 0;
  while (store.backfillRollupStep()) dias++;
  assert.ok(dias >= 10);
  assert.equal(store.rollupFrom(), '0000-00-00');
  const rollup = store.db.prepare('SELECT SUM(n) AS n FROM contagens_dia').get() as { n: number };
  assert.deepEqual(soma(), antes);
  assert.equal(rollup.n, antes.n);

  store.migrateTo(0);
  assert.deepEqual(soma(), antes);
  assert.equal(store.db.prepare(`SELECT name FROM sqlite_master WHERE name = 'contagens_dia'`).get(), undefined);
  store.migrateTo(1);
  while (store.backfillRollupStep());
  assert.deepEqual(soma(), antes);
  assert.equal((store.db.prepare('SELECT SUM(n) AS n FROM contagens_dia').get() as { n: number }).n, antes.n);
});

test('painel por período: totais iguais aos da tabela por hora, série por severidade, mapa de calor e paginação', () => {
  const store = new LogStore(':memory:');
  popular(store);
  const cfg = withDefaults({});
  const estado = { configurado: true, coletando: false };
  for (const tipo of ['hoje', 'semana', '7d', '30d', 'mes'] as const) {
    const p = panel(store, cfg, estado, { tipo }, {}, [], agora);
    const conf = store.db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM contagens WHERE hora >= ? AND hora < ?').get(p.periodo.horaIni, p.periodo.horaFim) as { n: number };
    assert.equal(p.kpis.ocorrencias, conf.n, tipo);
    const somaSerie = p.serie.reduce((s, x) => s + x.critica + x.alta + x.media + x.baixa, 0);
    assert.equal(somaSerie, conf.n, `série ${tipo}`);
    assert.equal(p.heatmap.flat().reduce((s, x) => s + x, 0), conf.n, `mapa ${tipo}`);
    assert.equal(p.porSeveridade.reduce((s, x) => s + x.n, 0), conf.n);
    assert.equal(p.granularidade, p.periodo.dias <= 7 ? 'hora' : 'dia');
  }
  const semana = panel(store, cfg, estado, { tipo: 'semana' }, {}, [], agora);
  assert.equal(semana.porSeveridade.find((x) => x.severidade === 'critica')!.assinaturas, 1);
  assert.ok(semana.kpis.ocorrenciasAnterior > 0);
  // filtro por severidade e drill-down por célula do mapa
  const altas = panel(store, cfg, estado, { tipo: 'semana' }, { severidade: 'alta' }, [], agora);
  assert.equal(altas.kpis.assinaturas, 1);
  const celula = panel(store, cfg, estado, { tipo: 'semana' }, { celula: { semana: 1, hora: 10 } }, [], agora);
  assert.equal(celula.kpis.ocorrencias, semana.heatmap[1]![10]);

  const pag = signaturePage(store, { tipo: '30d' }, {}, 'frequencia', 1, 25, agora);
  assert.equal(pag.total, 4);
  assert.deepEqual(pag.itens.map((x) => x.n), [...pag.itens.map((x) => x.n)].sort((a, b) => b - a));
  assert.ok(pag.itens.every((x) => x.severidade));
  const impacto = signaturePage(store, { tipo: '30d' }, {}, 'impacto', 1, 25, agora);
  // impacto = (peso da severidade) x (ambientes + clientes): o timeout (alta, 3 tenants) passa o falta de memória (crítica, 1 tenant)
  const peso = (x: (typeof impacto.itens)[number]) => (['baixa', 'media', 'alta', 'critica'].indexOf(x.severidade!) + 1) * (x.ambientes + x.tenants);
  assert.deepEqual(impacto.itens.map(peso), [...impacto.itens.map(peso)].sort((a, b) => b - a));
  assert.equal(impacto.itens[0]!.severidade, 'alta');
  assert.equal(signaturePage(store, { tipo: '30d' }, {}, 'frequencia', 99, 25, agora).pagina, 1);
});

test('retenção: prévia e limpeza em lotes apagam só o antigo e ficam registradas', async () => {
  const store = new LogStore(':memory:');
  popular(store, 24 * 20);
  const corte = retentionCut(7, agora);
  assert.equal(corte, '2026-12-09T03'); // hoje (16/12) + 7 dias inteiros: guarda desde 09/12 00:00 de São Paulo
  // nunca corta mais que o prazo fixo antigo (agora - N dias), em qualquer hora do dia
  for (let h = 0; h < 24; h++) {
    const t = new Date(Date.UTC(2026, 11, 16, h, 30));
    assert.ok(retentionCut(45, t) <= new Date(t.getTime() - 45 * 24 * H).toISOString().slice(0, 13), `45 dias às ${h}h UTC`);
    assert.ok(retentionCut(7, t) <= new Date(t.getTime() - 7 * 24 * H).toISOString().slice(0, 13), `7 dias às ${h}h UTC`);
  }
  const previa = store.retentionPreview(corte);
  const antigas = store.db.prepare('SELECT SUM(n) AS n FROM contagens WHERE hora < ?').get(corte) as { n: number };
  assert.equal(previa.ocorrencias, antigas.n);
  const novas = store.db.prepare('SELECT SUM(n) AS n FROM contagens WHERE hora >= ?').get(corte) as { n: number };
  let cedeu = 0;
  const r = await store.cleanup(corte, { origem: 'manual', lote: 50, ceder: async () => { cedeu++; } });
  assert.ok(cedeu > 3, 'apaga em vários lotes');
  assert.equal(r.detalhe.contagens, previa.linhas);
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM contagens WHERE hora < ?').get(corte) as { n: number }).n, 0);
  assert.equal((store.db.prepare('SELECT SUM(n) AS n FROM contagens').get() as { n: number }).n, novas.n);
  assert.equal((store.db.prepare('SELECT SUM(n) AS n FROM contagens_dia').get() as { n: number }).n, novas.n);
  assert.equal(store.cleanupRuns(5).length, 1);
  assert.ok(store.cleanupRuns(1)[0]!.fim);
  assert.equal(addDays('2026-12-16', -7), corte.slice(0, 10));
});

test('rollup com dois escritores: a coleta gravando entre os passos da montagem não perde nem duplica', () => {
  const arq = join(tmpdir(), `agentops-rollup-${process.pid}-${Date.now()}.db`);
  const a = new LogStore(arq); // processo principal: monta o rollup
  try {
    popular(a, 24 * 6);
    // banco recém-migrado: rollup vazio, montado do dia mais novo para trás
    a.db.exec('DELETE FROM contagens_dia');
    a.db.prepare('INSERT OR REPLACE INTO meta(chave, valor) VALUES (?, ?)').run('rollup_desde', '9999-99-99');
    const b = new LogStore(arq); // a conexão da thread de coleta
    try {
      const gravar = (ts: string) => { const o = occ(ts, 'Acme.PedidoException: falhou', 'sul', 't9'); b.addOccurrence(o, computeSignature(o, EXT), null); };
      for (let passo = 0; ; passo++) {
        gravar(new Date(agora.getTime() - passo * 13 * H).toISOString()); // num dia ainda não montado ou já montado
        const dia = a.backfillRollupStep();
        if (!dia) break;
        gravar(`${dia}T15:00:00.000Z`); // no dia que acabou de ser montado
      }
      assert.equal(a.rollupFrom(), '0000-00-00');
      const porHora = new Map<string, number>();
      for (const r of a.db.prepare('SELECT hora, SUM(n) AS n FROM contagens GROUP BY hora').all() as { hora: string; n: number }[]) {
        const dia = localDayOfUtcHour(r.hora);
        porHora.set(dia, (porHora.get(dia) ?? 0) + Number(r.n));
      }
      const porDia = new Map((a.db.prepare('SELECT dia, SUM(n) AS n FROM contagens_dia GROUP BY dia').all() as { dia: string; n: number }[]).map((r) => [r.dia, Number(r.n)]));
      assert.deepEqual([...porDia].sort(), [...porHora].sort());
      for (const tipo of ['hoje', 'semana', '7d', '30d', 'mes'] as const) {
        const t = panel(a, withDefaults({} as never), { configurado: true, coletando: false }, { tipo }, {}, [], agora);
        const [ini, fim] = [t.periodo.horaIni, t.periodo.horaFim];
        const soma = (a.db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM contagens WHERE hora >= ? AND hora < ?').get(ini, fim) as { n: number }).n;
        assert.equal(t.kpis.ocorrencias, Number(soma), tipo);
      }
    } finally {
      b.close();
    }
  } finally {
    a.close();
    for (const s of ['', '-wal', '-shm']) rmSync(arq + s, { force: true });
  }
});

test('tela de um erro abre com a janela que cobre o período do painel', () => {
  assert.equal(windowHoursFor({ tipo: 'hoje' }, agora), 24);
  assert.equal(windowHoursFor({ tipo: 'semana' }, agora), 168);
  assert.equal(windowHoursFor({ tipo: '7d' }, agora), 168);
  assert.equal(windowHoursFor({ tipo: '30d' }, agora), 720);
  assert.equal(windowHoursFor({ tipo: 'intervalo', de: '2026-12-01', ate: '2026-12-05' }, agora), 720);
});

test('setas do período: mês, semana e dias encostados, voltando ao atalho quando chegam em hoje', () => {
  // agora = quarta 16/12/2026, 12h em São Paulo
  assert.deepEqual(shiftPeriod({ tipo: 'hoje' }, -1, agora), { tipo: 'intervalo', de: '2026-12-15', ate: '2026-12-15' });
  assert.deepEqual(shiftPeriod({ tipo: 'intervalo', de: '2026-12-15', ate: '2026-12-15' }, 1, agora), { tipo: 'hoje' });
  assert.equal(shiftPeriod({ tipo: 'hoje' }, 1, agora), null);
  // semana em curso (seg 14 a qua 16): a anterior é a semana inteira de 07 a 13
  assert.deepEqual(shiftPeriod({ tipo: 'semana' }, -1, agora), { tipo: 'intervalo', de: '2026-12-07', ate: '2026-12-13' });
  assert.deepEqual(shiftPeriod({ tipo: 'intervalo', de: '2026-12-07', ate: '2026-12-13' }, 1, agora), { tipo: 'semana' });
  assert.deepEqual(shiftPeriod({ tipo: '7d' }, -1, agora), { tipo: 'intervalo', de: '2026-12-03', ate: '2026-12-09' });
  assert.deepEqual(shiftPeriod({ tipo: 'intervalo', de: '2026-12-03', ate: '2026-12-09' }, 1, agora), { tipo: '7d' });
  assert.deepEqual(shiftPeriod({ tipo: '30d' }, -1, agora), { tipo: 'intervalo', de: '2026-10-18', ate: '2026-11-16' });
  // mês em curso: o anterior é novembro inteiro, e o seguinte a novembro volta ao mês atual
  assert.deepEqual(shiftPeriod({ tipo: 'mes' }, -1, agora), { tipo: 'intervalo', de: '2026-11-01', ate: '2026-11-30' });
  assert.deepEqual(shiftPeriod({ tipo: 'intervalo', de: '2026-11-01', ate: '2026-11-30' }, 1, agora), { tipo: 'mes' });
  assert.deepEqual(shiftPeriod({ tipo: 'intervalo', de: '2026-02-01', ate: '2026-02-28' }, -1, agora), { tipo: 'intervalo', de: '2026-01-01', ate: '2026-01-31' });
  // intervalo qualquer: anda o mesmo número de dias e para em hoje
  assert.deepEqual(shiftPeriod({ tipo: 'intervalo', de: '2026-12-10', ate: '2026-12-12' }, 1, agora), { tipo: 'intervalo', de: '2026-12-13', ate: '2026-12-15' });
  assert.deepEqual(shiftPeriod({ tipo: 'intervalo', de: '2026-12-12', ate: '2026-12-14' }, 1, agora), { tipo: 'intervalo', de: '2026-12-15', ate: '2026-12-16' });
  assert.equal(periodRangeLabel({ tipo: 'semana' }, agora), '14/12 a 16/12');
  assert.equal(periodRangeLabel({ tipo: 'hoje' }, agora), '16/12');
});

test('categoria por regras: tipo, mensagem e stack', () => {
  const casos: [string, string, string][] = [
    ['System.Data.SqlClient.SqlException', 'ERROR - Could not execute query: SELECT X.ID as ID<n>', 'banco'],
    ['SemTipo', 'ERROR - Invalid object name dbo.Pedido', 'banco'],
    ['SemTipo', 'ERROR - The SELECT permission was denied on the object', 'banco'],
    ['SemTipo', '[DIAG-ALERTA] Tenant=<n> fila parada', 'alerta'],
    ['Microsoft.CSharp.RuntimeBinder.RuntimeBinderException', 'CallSite.Target', 'codigo'],
    ['System.NullReferenceException', 'Object reference not set to an instance of an object', 'nulo'],
    ['System.Net.Http.HttpRequestException', 'Connection refused', 'rede'],
    ['System.TimeoutException', 'tempo esgotado', 'tempo'],
    ['SemTipo', 'Timeout expired. The timeout period elapsed', 'tempo'],
    ['System.UnauthorizedAccessException', 'Access to the path is denied', 'acesso'],
    ['System.FormatException', 'Input string was not in a correct format', 'dados'],
    ['System.IO.FileNotFoundException', 'Could not find file', 'arquivo'],
    ['System.OutOfMemoryException', 'sem memória', 'recurso'],
    ['System.IO.FileLoadException', 'Could not load file or assembly', 'config'],
    ['System.InvalidOperationException', 'Collection was modified', 'concorrencia'],
    ['System.InvalidOperationException', 'Nullable object must have a value.', 'nulo'],
    ['System.InvalidOperationException', 'Sequence contains no elements', 'concorrencia'],
    ['Acme.PedidoNaoEncontradoException', 'pedido não encontrado', 'negocio'],
    ['TypeError', 'Cannot read properties of undefined', 'nulo'],
    ['SemTipo', 'qualquer coisa', 'outros'],
  ];
  for (const [tipo, mensagem, esperado] of casos) assert.equal(classifyCategory({ tipo, mensagem }), esperado, `${tipo}: ${mensagem}`);
  assert.equal(classifyCategory({ tipo: 'SemTipo', mensagem: 'falhou', frames: 'Acme.RepositorioFolha.Salvar' }), 'banco');
});

test('migração v2: categoria gravada, filtro e distribuição no painel, volta sem perder dados e reclassifica quando as regras mudam', () => {
  const store = new LogStore(':memory:');
  popular(store, 24 * 3);
  assert.equal(store.schemaVersion(), LOGS_SCHEMA_VERSION);
  const cats = () => Object.fromEntries((store.db.prepare('SELECT tipo_raiz, categoria FROM assinaturas').all() as { tipo_raiz: string; categoria: string }[]).map((r) => [r.tipo_raiz, r.categoria]));
  assert.deepEqual(cats(), { 'System.TimeoutException': 'tempo', 'Acme.ValidationException': 'dados', 'System.OutOfMemoryException': 'recurso', 'Acme.PedidoException': 'outros' });

  const cfg = withDefaults({});
  const estado = { configurado: true, coletando: false };
  const p = panel(store, cfg, estado, { tipo: 'semana' }, {}, [], agora);
  assert.equal(p.porCategoria.reduce((s, x) => s + x.n, 0), p.kpis.ocorrencias);
  assert.deepEqual(p.porCategoria.map((x) => x.n), [...p.porCategoria.map((x) => x.n)].sort((a, b) => b - a));
  const soTempo = panel(store, cfg, estado, { tipo: 'semana' }, { categoria: 'tempo' }, [], agora);
  assert.equal(soTempo.kpis.ocorrencias, p.porCategoria.find((x) => x.categoria === 'tempo')!.n);
  const pag = signaturePage(store, { tipo: 'semana' }, { categoria: 'recurso' }, 'frequencia', 1, 25, agora);
  assert.deepEqual(pag.itens.map((x) => x.categoria), ['recurso']);
  assert.equal(store.signature(pag.itens[0]!.id)!.categoria, 'recurso');
  // categoria inventada no filtro é ignorada
  assert.equal(panel(store, cfg, estado, { tipo: 'semana' }, { categoria: 'inventada' }, [], agora).kpis.ocorrencias, p.kpis.ocorrencias);

  const soma = () => (store.db.prepare('SELECT SUM(n) AS n FROM contagens').get() as { n: number }).n;
  const antes = soma();
  store.migrateTo(1);
  assert.equal(store.schemaVersion(), 1);
  assert.ok(!(store.db.prepare('PRAGMA table_info(assinaturas)').all() as { name: string }[]).some((c) => c.name === 'categoria'));
  assert.equal(soma(), antes);
  store.migrateTo(2);
  assert.equal(cats()['System.TimeoutException'], 'tempo');

  // regras mudaram (versão gravada diferente): a próxima abertura reclassifica
  store.db.prepare(`UPDATE assinaturas SET categoria = 'outros'`).run();
  store.db.prepare(`UPDATE meta SET valor = '0' WHERE chave = 'categoria_regras'`).run();
  store.reclassifyCategories();
  assert.equal(cats()['System.OutOfMemoryException'], 'recurso');
});

test('clientes de um erro: tenant por ambiente, com o nome do cadastro ou dos logs', () => {
  const store = new LogStore(':memory:');
  const ts = new Date(agora.getTime() - 2 * H).toISOString();
  // o mesmo tenant "1" em dois ambientes é cliente diferente; "007" e "7" são o mesmo tenant
  for (const [amb, tenant, vezes] of [['MER', '1', 3], ['TRP', '1', 2], ['TRP', '7', 1], ['XYZ', '5', 1]] as const) {
    for (let i = 0; i < vezes; i++) { const o = occ(ts, 'Acme.PedidoException: falhou', amb, tenant); store.addOccurrence(o, computeSignature(o, EXT), null); }
  }
  const id = signaturePage(store, { tipo: 'semana' }, {}, 'frequencia', 1, 25, agora).itens[0]!.id;
  const det = signatureDetail(store, id, 24, agora)!;
  assert.deepEqual(det.tenants.map((t) => `${t.ambiente}|${t.chave}|${t.n}`), ['MER|1|3', 'TRP|1|2', 'TRP|7|1', 'XYZ|5|1']);

  const cat = parseCatalog(JSON.stringify({
    ambientes: [{ id: 'MER', nome: 'Mercado Bom', nomes: ['MER'] }, { id: 'TRP', nome: 'TRP', nomes: ['trp-prod', 'TRP'] }],
    clientes: [{ ambiente: 'MER', tenant: 1, nome: 'MERCADO BOM ATACADISTA' }, { ambiente: 'trp-prod', tenant: '001', nome: 'TRP LOGÍSTICA' }],
  }));
  const inv: Inventory = { em: ts, horas: 24, hosts: [], avisos: [], clientes: [
    { ambiente: 'TRP', tenant: '007', nome: 'TRP PORTOS', fonte: 'api', primeira: ts, ultima: ts },
    { ambiente: 'MER', tenant: '1', nome: 'nome dos logs perde para o cadastro', fonte: 'api', primeira: ts, ultima: ts },
    // outra fonte grava o mesmo ambiente com outro nome (trp-prod) e traz o nome do cliente
    { ambiente: 'trp-prod', tenant: '9', nome: 'TRP MINERAÇÃO', fonte: 'core', primeira: ts, ultima: ts },
    { ambiente: 'XYZ', tenant: '9', nome: 'de outro ambiente: não serve', fonte: 'core', primeira: ts, ultima: ts },
  ] };
  const nomes = tenantNames(cat, inv, det.tenants.map((t) => ({ ambiente: t.ambiente!, tenant: t.chave })));
  assert.equal(nomes.get('MER\n1'), 'MERCADO BOM ATACADISTA');
  assert.equal(nomes.get('TRP\n1'), 'TRP LOGÍSTICA');
  assert.equal(nomes.get('TRP\n7'), 'TRP PORTOS');
  assert.ok(!nomes.has('XYZ\n5'));
  assert.equal(tenantNames(cat, inv, [{ ambiente: 'TRP', tenant: '9' }]).get('TRP\n9'), 'TRP MINERAÇÃO');
  assert.ok(!tenantNames(cat, inv, [{ ambiente: 'MER', tenant: '9' }]).has('MER\n9'));
  assert.equal(tenantNames(null, null, [{ ambiente: 'MER', tenant: '1' }]).size, 0);
  assert.deepEqual(det.alcance, { ambientes: 3, tenants: 4, versoes: 1, hosts: 1 });
  store.close();
});

test('alcance de um erro conta todos, mesmo com a lista cortada', () => {
  const store = new LogStore(':memory:');
  const ts = new Date(agora.getTime() - 2 * H).toISOString();
  // 600 clientes em 3 ambientes, mais ocorrências sem tenant (N/A), que não contam
  for (let i = 0; i < 600; i++) { const o = occ(ts, 'Acme.PedidoException: falhou', `amb${i % 3}`, String(i % 200)); store.addOccurrence(o, computeSignature(o, EXT), null); }
  const sem = occ(ts, 'Acme.PedidoException: falhou', 'amb0', 'N/A');
  store.addOccurrence(sem, computeSignature(sem, EXT), null);
  const id = signaturePage(store, { tipo: 'semana' }, {}, 'frequencia', 1, 25, agora).itens[0]!.id;
  const det = signatureDetail(store, id, 24, agora)!;
  assert.equal(det.alcance.tenants, 600);
  assert.equal(det.alcance.ambientes, 3);
  assert.equal(det.tenants.length, 500);
  assert.ok(det.tenants.every((t) => t.chave !== 'N/A' || t.n === 1));
  store.close();
});

const conta = (store: LogStore, sql: string, ...args: string[]) => Number((store.db.prepare(sql).get(...args) as { n: number | null }).n ?? 0);

test('apagar um período: só os dias escolhidos saem, na virada do dia de São Paulo, e os ids já contados ficam', async () => {
  const store = new LogStore(':memory:');
  popular(store, 24 * 20);
  // um erro que só existe no período (some com a amostra e o achado) e outro que aparece antes e dentro dele
  const so = occ('2026-12-11T12:00:00.000Z', 'Acme.SoNoPeriodoException: some');
  const sigSo = computeSignature(so, EXT);
  store.addOccurrence(so, sigSo, 'amostra do período');
  const antes = occ('2026-12-05T12:00:00.000Z', 'Acme.AntesEDentroException: fica');
  const sigAntes = computeSignature(antes, EXT);
  store.addOccurrence(antes, sigAntes, null);
  const dentro = occ('2026-12-11T13:00:00.000Z', 'Acme.AntesEDentroException: fica');
  store.addOccurrence(dentro, computeSignature(dentro, EXT), null);
  // e um que começou no período e continuou depois: a primeira vez fica (não vira "novo" na semana seguinte)
  const comeca = occ('2026-12-11T12:00:00.000Z', 'Acme.ComecaNoPeriodoException: segue');
  const sigComeca = computeSignature(comeca, EXT);
  store.addOccurrence(comeca, sigComeca, null);
  const segue = occ('2026-12-14T12:00:00.000Z', 'Acme.ComecaNoPeriodoException: segue');
  store.addOccurrence(segue, computeSignature(segue, EXT), null);
  store.saveFinding({ chave: `nova|${sigSo.id}`, detector: 'nova', assinatura: sigSo.id, pontuacao: 1, titulo: 'novo', detalhe: {} }, agora.toISOString());
  store.markSeen('doc-1', '2026-12-11T12:00:00.000Z');
  store.advanceCursor('api', '2026-11-26T15:00:00.000Z', '2026-12-16T15:00:00.000Z');
  // outra fonte parada antes do período: nada dela foi apagado, o histórico dela fica como está
  store.advanceCursor('web', '2026-11-26T15:00:00.000Z', '2026-12-09T15:00:00.000Z');

  const alvo = cleanDeleteTarget({ tipo: 'periodo', de: '2026-12-10', ate: '2026-12-12' }, agora);
  const [ini, fim] = deleteTargetHours(alvo);
  assert.deepEqual([ini, fim], ['2026-12-10T03', '2026-12-13T03']); // 00:00 de São Paulo = 03:00 UTC
  const fora = conta(store, 'SELECT SUM(n) AS n FROM contagens WHERE hora < ? OR hora >= ?', ini, fim);
  const previa = store.deletePreview(ini, fim);
  assert.equal(previa.ocorrencias, conta(store, 'SELECT SUM(n) AS n FROM contagens WHERE hora >= ? AND hora < ?', ini, fim));
  assert.deepEqual([previa.assinaturas, previa.amostras, previa.achados], [1, 1, 1]);
  assert.deepEqual([previa.desde, previa.ate], [ini, '2026-12-13T02']);

  let cedeu = 0;
  const r = await store.deleteLogs(alvo, { lote: 50, agora: () => agora, ceder: async () => { cedeu++; } });
  assert.ok(cedeu > 3, 'apaga em vários lotes');
  assert.deepEqual([r.tipo, r.origem, r.corte, r.ate], ['periodo', 'manual', ini, fim]);
  assert.equal(r.detalhe.contagens, previa.linhas);
  assert.equal(conta(store, 'SELECT COUNT(*) AS n FROM contagens WHERE hora >= ? AND hora < ?', ini, fim), 0);
  assert.equal(conta(store, 'SELECT SUM(n) AS n FROM contagens'), fora);
  // rollup: os dias 10, 11 e 12 saem inteiros e o resto continua batendo com a tabela por hora
  assert.equal(conta(store, `SELECT COUNT(*) AS n FROM contagens_dia WHERE dia BETWEEN '2026-12-10' AND '2026-12-12'`), 0);
  assert.equal(conta(store, 'SELECT SUM(n) AS n FROM contagens_dia'), fora);
  assert.equal(conta(store, 'SELECT COUNT(*) AS n FROM amostras'), 0);
  assert.equal(store.signature(sigSo.id), undefined);
  assert.equal(conta(store, 'SELECT COUNT(*) AS n FROM achados'), 0);
  // o tipo de erro que fica perde o que saiu, e a última vez volta para fora do trecho
  const ficou = store.signature(sigAntes.id)!;
  assert.equal(ficou.total, 1);
  assert.equal(ficou.primeiraVez, '2026-12-05T12:00:00.000Z');
  assert.equal(ficou.ultimaVez, '2026-12-05T12:00:00.000Z');
  const comecou = store.signature(sigComeca.id)!;
  assert.deepEqual([comecou.total, comecou.primeiraVez, comecou.ultimaVez], [1, '2026-12-11T12:00:00.000Z', '2026-12-14T12:00:00.000Z']);
  // a releitura da coleta não conta de novo o que já foi visto
  assert.equal(conta(store, 'SELECT COUNT(*) AS n FROM docs_vistos'), 1);
  // o histórico contínuo recomeça depois do trecho; a coleta segue de onde estava
  assert.deepEqual({ ...store.cursor('api') }, { inicio: '2026-12-13T03:00:00.000Z', ate: '2026-12-16T15:00:00.000Z' });
  assert.equal(store.cursor('web')!.inicio, '2026-11-26T15:00:00.000Z');
  assert.deepEqual(store.cleanupRuns(5).map((x) => x.tipo), ['periodo']);
  // a retenção automática não conta a exclusão à mão como a última limpeza dela
  assert.equal(store.lastRetentionStart(), undefined);
  // período antigo, antes do começo do histórico: o cursor não anda
  await store.deleteLogs({ tipo: 'periodo', de: '2026-11-01', ate: '2026-11-02' }, { agora: () => agora });
  assert.equal(store.cursor('api')!.inicio, '2026-12-13T03:00:00.000Z');
  // período até hoje: o histórico recomeça no cursor, mas a releitura dos últimos 30 min continua valendo
  await store.deleteLogs({ tipo: 'periodo', de: '2026-12-16', ate: '2026-12-16' }, { agora: () => agora });
  assert.deepEqual({ ...store.cursor('api') }, { inicio: '2026-12-16T14:30:00.000Z', ate: '2026-12-16T15:00:00.000Z' });
  assert.equal(conta(store, 'SELECT COUNT(*) AS n FROM docs_vistos'), 1);
});

test('apagar tudo: banco vazio (ids vistos inclusive), o histórico dos detectores recomeça e a coleta segue de onde parou', async () => {
  const store = new LogStore(':memory:');
  popular(store, 24 * 5);
  const o = occ(new Date(agora.getTime() - 2 * H).toISOString(), 'Acme.PedidoException: falhou');
  store.addOccurrence(o, computeSignature(o, EXT), 'amostra');
  store.saveFinding({ chave: 'divergencia|sul', detector: 'divergencia', ambiente: 'sul', pontuacao: 1, titulo: 'versões', detalhe: {} }, agora.toISOString());
  store.markSeen('doc-1', agora.toISOString());
  store.advanceCursor('api', '2026-12-11T15:00:00.000Z', '2026-12-16T15:00:00.000Z');
  store.db.prepare(`INSERT OR REPLACE INTO meta(chave, valor) VALUES ('rollup_desde', '2026-12-14')`).run();
  assert.deepEqual(store.storedDays(), { desde: '2026-12-11', ate: '2026-12-16' });

  const alvo = cleanDeleteTarget({ tipo: 'tudo' }, agora);
  const [ini, fim] = deleteTargetHours(alvo);
  const previa = store.deletePreview(ini, fim, true);
  assert.deepEqual([previa.assinaturas, previa.amostras, previa.achados], [4, 1, 1]);
  assert.equal(previa.ocorrencias, conta(store, 'SELECT SUM(n) AS n FROM contagens'));

  const r = await store.deleteLogs(alvo, { lote: 100, agora: () => agora });
  assert.deepEqual([r.tipo, r.corte], ['tudo', '2026-12-16T16']);
  for (const t of ['contagens', 'contagens_dia', 'amostras', 'ruido', 'assinaturas', 'achados']) assert.equal(conta(store, `SELECT COUNT(*) AS n FROM ${t}`), 0, t);
  // os ids já vistos saem também; a releitura recomeça do cursor e a coleta não baixa de novo o que saiu
  assert.equal(conta(store, 'SELECT COUNT(*) AS n FROM docs_vistos'), 0);
  assert.equal(r.detalhe.docs_vistos, 1);
  assert.deepEqual({ ...store.cursor('api') }, { inicio: '2026-12-16T15:00:00.000Z', ate: '2026-12-16T15:00:00.000Z' });
  assert.equal(store.rollupFrom(), '0000-00-00');
  assert.deepEqual(store.storedDays(), {});
  store.compact();
  // sem histórico, o radar espera em vez de ver tudo o que chegar como novo
  const cfg = withDefaults({ url: 'http://kibana', fontes: [{ id: 'api', nome: 'api', indice: 'logs-*', ativo: true }] });
  assert.ok(detect(store, cfg, agora).avisos.some((a) => a.startsWith('Histórico curto')));
});

test('apagar: alvo inválido é recusado, nunca vira um padrão', () => {
  assert.throws(() => cleanDeleteTarget({ tipo: 'periodo', de: '2026-12-12', ate: '2026-12-10' }, agora), /antes da final/);
  assert.throws(() => cleanDeleteTarget({ tipo: 'periodo', de: '2026-12-10', ate: '2026-12-17' }, agora), /hoje/);
  assert.throws(() => cleanDeleteTarget({ tipo: 'periodo', de: 'ontem', ate: '2026-12-10' }, agora), /inválidas/);
  assert.throws(() => cleanDeleteTarget({ tipo: 'semana' }, agora));
  assert.throws(() => cleanDeleteTarget(undefined, agora));
  assert.deepEqual(cleanDeleteTarget({ tipo: 'periodo', de: '2026-12-16', ate: '2026-12-16', extra: 1 }, agora), { tipo: 'periodo', de: '2026-12-16', ate: '2026-12-16' });
  assert.deepEqual(cleanDeleteTarget({ tipo: 'tudo', de: 'x' }, agora), { tipo: 'tudo' });
});

test('migração v3: tipo das limpezas e índice das amostras sobem e descem sem perder dados', async () => {
  const store = new LogStore(':memory:');
  popular(store, 24 * 3);
  assert.equal(store.schemaVersion(), 3);
  await store.cleanup(retentionCut(1, agora), { origem: 'manual', agora: () => agora });
  await store.deleteLogs({ tipo: 'periodo', de: '2026-12-16', ate: '2026-12-16' }, { agora: () => agora });
  assert.deepEqual(store.cleanupRuns(5).map((r) => r.tipo), ['periodo', 'retencao']);
  assert.equal(store.lastRetentionStart(), agora.toISOString());
  const soma = () => conta(store, 'SELECT SUM(n) AS n FROM contagens');
  const antes = soma();
  const indice = () => !!store.db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'ix_amostras_ts'`).get();
  assert.ok(indice());

  store.migrateTo(2);
  const colunas = (store.db.prepare('PRAGMA table_info(limpezas)').all() as { name: string }[]).map((c) => c.name);
  assert.ok(!colunas.includes('tipo') && !colunas.includes('ate'));
  assert.ok(!indice());
  // a v2 só entende "anterior a": a exclusão do período sai do histórico das limpezas
  assert.equal(conta(store, 'SELECT COUNT(*) AS n FROM limpezas'), 1);
  assert.equal(soma(), antes);

  store.migrateTo(3);
  assert.deepEqual(store.cleanupRuns(5).map((r) => r.tipo), ['retencao']);
  assert.ok(indice());
  assert.equal(soma(), antes);
});
