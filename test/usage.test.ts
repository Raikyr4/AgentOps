import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseClaudeCredit, parseClaudeRateLimitEvent, parseClaudeUsage, parseCodexUsage, windowName } from '../src/engine/usage.ts';
import { claudeAdapter } from '../src/engine/claude.ts';
import { chooseAccount, shortWindowPct } from '../src/engine/switch.ts';
import type { UsageInfo } from '../src/engine/usage.ts';
import { createUsageGate } from '../src/engine/usage-gate.ts';

test('limites do Claude: 5 horas e a semanal que mais aperta', () => {
  const u = parseClaudeUsage({
    subscription_type: 'max',
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 34, resets_at: '2026-12-08T01:13:00Z' },
      seven_day: { utilization: 21, resets_at: '2026-12-11T22:13:00Z' },
      seven_day_opus: { utilization: 40, resets_at: null },
    },
  });
  assert.equal(u.plano, 'Max');
  assert.deepEqual(u.janelas.map((j) => [j.nome, j.usadoPct]), [['5 horas', 34], ['Semanal', 40]]);
  assert.equal(u.janelas[0]!.renovaEm, Date.parse('2026-12-08T01:13:00Z'));
  assert.match(parseClaudeUsage({ rate_limits_available: false, rate_limits: null }).erro!, /não tem limites/);
});

test('conta enterprise por crédito: sem janelas, o crédito do mês vem do bloco spend', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/claude-usage-credito.json', import.meta.url), 'utf8'));
  const u = parseClaudeUsage(raw);
  assert.equal(u.plano, 'Enterprise');
  assert.deepEqual(u.janelas, []);
  assert.equal(u.erro, undefined);
  assert.deepEqual(u.credito, { usado: 312.5, limite: 500, moeda: 'USD', usadoPct: 63, esgotado: false });
});

test('crédito: extra_usage quando não há spend, teto atingido e conta sem teto', () => {
  const esgotado = parseClaudeCredit({ extra_usage: { is_enabled: true, used_credits: 1000, monthly_limit: 1000, currency: 'BRL', decimal_places: 2, spend_limit_reached: true } });
  assert.deepEqual(esgotado, { usado: 10, limite: 10, moeda: 'BRL', usadoPct: 100, esgotado: true });
  const semTeto = parseClaudeCredit({ spend: { enabled: true, used: { amount_minor: 4200, currency: 'USD', exponent: 2 }, limit: null } });
  assert.deepEqual(semTeto, { usado: 42, limite: null, moeda: 'USD', usadoPct: null, esgotado: false });
  assert.equal(parseClaudeCredit({ spend: { enabled: false }, extra_usage: { is_enabled: false } }), undefined);
  // Plano com janelas e crédito extra ligado: as duas coisas aparecem.
  const ambos = parseClaudeUsage({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 10 }, spend: { enabled: true, used: { amount_minor: 100, exponent: 2 } } } });
  assert.equal(ambos.janelas.length, 1);
  assert.equal(ambos.credito?.usado, 1);
  // Nem janela nem crédito: avisa em vez de ficar mudo.
  assert.match(parseClaudeUsage({ rate_limits_available: true, rate_limits: { five_hour: null } }).erro!, /nem crédito/);
});

test('troca automática: crédito esgotado conta como conta cheia; crédito parcial não troca', async () => {
  const data = { claude: { default: 'a', accounts: { a: '/contas/a', b: '/contas/b' } } };
  const info = (credito?: UsageInfo['credito'], pct?: number): UsageInfo => ({ motor: 'claude', janelas: pct === undefined ? [] : [{ nome: '5 horas', minutos: 300, usadoPct: pct }], credito, lidoEm: 0 });
  const cheio = { usado: 10, limite: 10, moeda: 'USD', usadoPct: 100, esgotado: true };
  const meio = { usado: 5, limite: 10, moeda: 'USD', usadoPct: 50, esgotado: false };
  assert.equal(shortWindowPct(info(cheio)), 100);
  assert.equal(shortWindowPct(info(meio)), undefined);
  const r = await chooseAccount(data, 'claude', async (dir) => (dir?.endsWith('a') ? info(cheio) : info(undefined, 20)));
  assert.equal(r.nome, 'b');
  assert.match(r.aviso!, /sem crédito/);
  const fica = await chooseAccount(data, 'claude', async (dir) => (dir?.endsWith('a') ? info(meio) : info(undefined, 20)));
  assert.equal(fica.nome, 'a');
});

test('limites do Codex: janelas por duração, reset em segundos', () => {
  const u = parseCodexUsage({ rateLimits: { primary: { usedPercent: 1, windowDurationMins: 43200, resetsAt: 1799076331 }, secondary: null, planType: 'free' } });
  assert.equal(u.plano, 'Free');
  assert.deepEqual(u.janelas, [{ nome: 'Mensal', minutos: 43200, usadoPct: 1, renovaEm: 1799076331000 }]);
  assert.equal(windowName(300), '5 horas');
  assert.equal(windowName(10080), 'Semanal');
});

test('conta com limites mas sem números é falha de leitura, não "sem limites"', () => {
  const u = parseClaudeUsage({ subscription_type: 'team', rate_limits_available: true, rate_limits: null });
  assert.equal(u.falhou, true);
  assert.match(u.erro!, /Não deu para ler/);
  assert.equal(u.plano, 'Team');
  assert.equal(parseClaudeUsage({ rate_limits_available: false, rate_limits: null }).falhou, undefined);
});

test('falha espera 5, 10, 20 min... até 1 hora, mesmo pelo botão, e mantém a última leitura boa', async () => {
  let agora = 0;
  let falha = false;
  let leituras = 0;
  const gate = createUsageGate(() => agora);
  const read = async (): Promise<UsageInfo> => {
    leituras++;
    return falha ? { motor: 'claude', janelas: [], falhou: true, erro: 'x', lidoEm: agora }
      : { motor: 'claude', janelas: [{ nome: '5 horas', minutos: 300, usadoPct: 40 }], lidoEm: agora };
  };
  const MIN = 60_000;
  const boa = await gate.get('c', read);
  agora += 3 * MIN;
  await gate.get('c', read);
  assert.equal(leituras, 1);

  falha = true;
  agora += MIN;
  assert.equal(await gate.get('c', read), boa);
  assert.equal(leituras, 2);
  for (const espera of [5, 10, 20, 40, 60, 60]) {
    const antes: number = leituras;
    agora += espera * MIN - 1;
    assert.equal(await gate.get('c', read, true), boa);
    assert.equal(leituras, antes);
    agora += 1;
    await gate.get('c', read);
    assert.equal(leituras, antes + 1);
  }

  gate.clear();
  assert.equal((await gate.get('c', read)).erro, 'x');
});

test('botão relê depois de 10 s, e janela renovada relê sozinha', async () => {
  let agora = 0;
  let leituras = 0;
  const gate = createUsageGate(() => agora);
  const read = async (): Promise<UsageInfo> => {
    leituras++;
    return { motor: 'claude', janelas: [{ nome: '5 horas', minutos: 300, usadoPct: 40, renovaEm: 60_000 }], lidoEm: agora };
  };
  await gate.get('c', read);
  agora = 9_000;
  await gate.get('c', read, true);
  assert.equal(leituras, 1);
  agora = 10_000;
  await gate.get('c', read, true);
  assert.equal(leituras, 2);
  agora = 60_000;
  await gate.get('c', read);
  assert.equal(leituras, 3);
});

test('rate_limit_event do turno: fração vira porcentagem, reset em segundos vira ms', () => {
  const j = parseClaudeRateLimitEvent({
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'allowed',
      unifiedWindows: {
        five_hour: { utilization: 0.06, resetsAt: 1797441600, status: 'allowed' },
        seven_day: { utilization: 0.17, resetsAt: 1797505200, status: 'allowed' },
        seven_day_opus: { utilization: 0.3, resetsAt: 1797505200 },
      },
    },
  })!;
  assert.deepEqual(j.map((w) => [w.nome, Math.round(w.usadoPct)]), [['5 horas', 6], ['Semanal', 30]]);
  assert.equal(j[0]!.renovaEm, 1797441600 * 1000);
  assert.equal(parseClaudeRateLimitEvent({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }), undefined);
  // o adaptador do Claude transforma a linha em evento de limites
  const ev = claudeAdapter.parse({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.5 } } } }, { text: '' } as never);
  assert.deepEqual(ev, [{ type: 'limits', janelas: [{ nome: '5 horas', minutos: 300, usadoPct: 50, renovaEm: undefined }] }]);
});

test('uso informado no turno atualiza a leitura sem consultar e mantém plano e crédito', async () => {
  let agora = 0;
  let leituras = 0;
  const salvas: Record<string, UsageInfo>[] = [];
  const gate = createUsageGate(() => agora, { onChange: (b) => salvas.push(b) });
  const credito = { usado: 1, limite: 10, moeda: 'USD', usadoPct: 10, esgotado: false };
  const read = async (): Promise<UsageInfo> => {
    leituras++;
    return { motor: 'claude', plano: 'Pro', credito, janelas: [{ nome: '5 horas', minutos: 300, usadoPct: 0 }, { nome: 'Semanal', minutos: 10_080, usadoPct: 17 }], lidoEm: agora };
  };
  await gate.get('c', read);
  agora = 30_000;
  const u = gate.patch('c', 'claude', [{ nome: '5 horas', minutos: 300, usadoPct: 12, renovaEm: 5 * 3_600_000 }])!;
  assert.deepEqual(u.janelas.map((w) => w.usadoPct), [12, 17]);
  assert.equal(u.plano, 'Pro');
  assert.equal(u.credito, credito);
  agora = 3 * 60_000;
  assert.equal((await gate.get('c', read)).janelas[0]!.usadoPct, 12);
  assert.equal(leituras, 1, 'o uso do turno vale como leitura nova');
  assert.equal(salvas.length, 2, 'cada leitura boa é guardada');
});

test('leitura falhando: o turno ainda atualiza o uso, e sem nada guardado diz quando tenta de novo', async () => {
  let agora = 0;
  const gate = createUsageGate(() => agora);
  const read = async (): Promise<UsageInfo> => ({ motor: 'claude', plano: 'Pro', janelas: [], falhou: true, erro: 'x', lidoEm: agora });
  const f = await gate.get('c', read);
  assert.equal(f.falhou, true);
  assert.equal(f.tentaEm, 5 * 60_000);
  agora = 60_000;
  assert.equal((await gate.get('c', read)).tentaEm, 5 * 60_000);
  const u = gate.patch('c', 'claude', [{ nome: '5 horas', minutos: 300, usadoPct: 40 }])!;
  assert.equal(u.falhou, undefined);
  assert.equal(u.plano, 'Pro');
  assert.equal((await gate.get('c', read)).janelas[0]!.usadoPct, 40);
});

test('leitura guardada de antes de abrir: vale se a primeira falhar, e janela já renovada volta a zero', async () => {
  let agora = 10 * 3_600_000;
  const gate = createUsageGate(() => agora);
  gate.seed({
    c: { motor: 'claude', janelas: [
      { nome: '5 horas', minutos: 300, usadoPct: 90, renovaEm: 8 * 3_600_000 },
      { nome: 'Semanal', minutos: 10_080, usadoPct: 50, renovaEm: 100 * 3_600_000 },
    ], lidoEm: 6 * 3_600_000 },
  });
  const read = async (): Promise<UsageInfo> => ({ motor: 'claude', janelas: [], falhou: true, erro: 'x', lidoEm: agora });
  const u = await gate.get('c', read);
  assert.deepEqual(u.janelas.map((w) => w.usadoPct), [0, 50]);
  assert.equal(u.falhou, undefined);
});
