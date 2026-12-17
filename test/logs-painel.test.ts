import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSignature, DEFAULT_LOGS_CONFIG, LogStore, panel, retentionCut, signaturePage, withDefaults, type Occurrence } from '../src/core/logs/index.ts';
import { addDays, localParts, periodDays, resolvePeriod } from '../src/shared/period.ts';
import { classifySeverity } from '../src/shared/severity.ts';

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
  assert.equal(corte, '2026-12-10T03');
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
  assert.equal(addDays('2026-12-16', -6) <= corte.slice(0, 10), true);
});
