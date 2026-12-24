import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { claudeHostDecision, isSensitivePath, MAX_READ_FOLDERS, parseReadFolders, safeGrants } from '../src/engine/host-permissions.ts';
import { cleanupStaleBridges, leadingSkill, machinePlugins, prepareSkillBridge } from '../src/core/skill-bridge.ts';
import { runTurn } from '../src/engine/run.ts';
import { Store } from '../src/core/db.ts';
import { Runner, type PendingApproval, type RunEvent } from '../src/core/runner.ts';
import type { RunOptions } from '../src/engine/types.ts';
import type { Skill } from '../src/core/config.ts';

const HOME = process.platform === 'win32' ? 'C:\\Users\\dev' : '/home/dev';
const h = (...p: string[]) => join(HOME, ...p);
const ctx = (permission: 'editar' | 'comandos' = 'editar') => ({ permission, home: HOME, accountDir: h('.agentops', 'accounts', 'claude', 'conta-1') });
const req = (tool_name: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ subtype: 'can_use_tool', tool_name, input, ...extra });

// ---------------------------------------------------------------- decisões do modo host

test('host: pergunta do agente vira cartão de pergunta, com as opções validadas', () => {
  const d = claudeHostDecision(req('AskUserQuestion', { questions: [
    { question: 'Qual ambiente?', header: 'Amb', options: [{ label: 'hml', description: 'Homologação' }, { label: 'prd' }, { nada: 1 }], multiSelect: true },
    { header: 'sem texto' },
  ] }), ctx());
  assert.deepEqual(d, { action: 'question', questions: [
    { question: 'Qual ambiente?', header: 'Amb', options: [{ label: 'hml', description: 'Homologação' }, { label: 'prd' }], multiSelect: true },
  ] });
  assert.equal(claudeHostDecision(req('AskUserQuestion', { questions: [] }), ctx()).action, 'deny');
});

test('host: comandos só no nível Comandos, e lá a pessoa decide', () => {
  const editar = claudeHostDecision(req('Bash', { command: 'python config_local.py' }), ctx('editar'));
  assert.equal(editar.action, 'deny');
  assert.match((editar as { message: string }).message, /nível Comandos/);
  assert.deepEqual(claudeHostDecision(req('PowerShell', { command: 'claude mcp list' }), ctx('comandos')),
    { action: 'approval', kind: 'comando', command: 'claude mcp list', grant: [] });
});

test('host: credenciais e configuração do CLI nunca são lidas nem gravadas', () => {
  for (const p of [
    h('.claude', '.credentials.json'), h('.claude.json'), h('.ssh', 'id_ed25519'), h('.claude', 'settings.json'),
    h('.agentops', 'accounts', 'claude', 'conta-1', 'history.jsonl'), h('.agentops', 'accounts', 'claude', 'conta-1', 'projects', 'x', 'sessao.jsonl'),
    h('.codex', 'auth.json'),
  ]) {
    assert.equal(isSensitivePath(p, ctx()), true, p);
    assert.equal(claudeHostDecision(req('Read', { file_path: p }), ctx()).action, 'deny', p);
    assert.equal(claudeHostDecision(req('Write', { file_path: p, content: 'x' }), ctx()).action, 'deny', p);
  }
  // Uma pasta dentro de ~/.claude (a de um plugin, uma skill) é outra conversa: pede aprovação.
  for (const p of [h('.claude', 'minha-skill', 'config.json'), h('.claude', 'skills', 'x', 'SKILL.md'), h('.agentops', 'accounts', 'claude', 'conta-1', 'skills', 'x', 'SKILL.md')]) {
    assert.equal(isSensitivePath(p, ctx()), false, p);
  }
  assert.equal(claudeHostDecision(req('Grep', { pattern: 'token', path: HOME }), ctx()).action, 'deny');
  assert.equal(claudeHostDecision(req('Grep', { pattern: 'token', path: h('.claude') }), ctx()).action, 'deny');
});

test('host: leitura fora das pastas pede aprovação e libera só a pasta, só na sessão', () => {
  const pasta = h('.claude', 'minha-skill');
  const regra = process.platform === 'win32' ? '//c/Users/dev/.claude/minha-skill/**' : '/home/dev/.claude/minha-skill/**';
  const sessao = { type: 'addRules', rules: [{ toolName: 'Read', ruleContent: regra }], behavior: 'allow', destination: 'session' };
  const local = { type: 'addRules', rules: [{ toolName: 'Read', ruleContent: regra }], behavior: 'allow', destination: 'localSettings' };
  const d = claudeHostDecision(req('Read', { file_path: join(pasta, 'config.json') }, { permission_suggestions: [sessao, local] }), ctx());
  assert.equal(d.action, 'approval');
  assert.ok(d.action === 'approval');
  assert.equal(d.kind, 'leitura');
  assert.equal(d.command, join(pasta, 'config.json'));
  assert.deepEqual(d.grant, [sessao]);
  assert.match(d.detail ?? '', /minha-skill/);
  // Depois de aprovada, outra leitura na mesma pasta (mesmo pedida ao mesmo tempo) passa sem cartão; fora dela, pergunta.
  const liberadas = [d.detail!];
  assert.deepEqual(claudeHostDecision(req('Read', { file_path: join(pasta, 'outro.json') }), { ...ctx(), liberadas }), { action: 'allow' });
  assert.deepEqual(claudeHostDecision(req('Glob', { pattern: '*.md', path: join(pasta, 'sub') }), { ...ctx(), liberadas }), { action: 'allow' });
  assert.equal(claudeHostDecision(req('Read', { file_path: h('.claude', 'outra', 'x.json') }), { ...ctx(), liberadas }).action, 'approval');
  assert.equal(claudeHostDecision(req('Read', { file_path: h('.claude', 'minha-skill-2', 'x.json') }), { ...ctx(), liberadas }).action, 'approval');
  // Pasta que guarda credenciais (a de usuário, a do Claude, a raiz do disco) não é liberada inteira.
  for (const r of process.platform === 'win32' ? ['//c/Users/dev/**', '//c/Users/dev/.claude/**', '//c/**', '//c/Users/**'] : ['/home/dev/**', '/home/dev/.claude/**', '/**']) {
    assert.deepEqual(safeGrants([{ ...sessao, rules: [{ toolName: 'Read', ruleContent: r }] }], ctx()), [], r);
  }
});

test('host: outra ferramenta (MCP, web) vira cartão de ferramenta com o motivo', () => {
  const d = claudeHostDecision(req('mcp__kibana__buscar', { query: 'erro 500' }, { display_name: 'Kibana: buscar', decision_reason: 'Ferramenta MCP sem regra' }), ctx());
  assert.deepEqual(d, { action: 'approval', kind: 'ferramenta', command: 'Kibana: buscar: erro 500', grant: [], detail: 'Ferramenta MCP sem regra' });
});

test('leitura liberada da máquina: aceita subpastas, recusa as que guardam credenciais e caminho relativo', () => {
  const c = { home: HOME };
  assert.deepEqual(parseReadFolders([h('.claude', 'minha-skill'), `  ${h('projetos', 'config')}  `, '', h('.claude', 'minha-skill')], c),
    [h('.claude', 'minha-skill'), h('projetos', 'config')]);
  assert.deepEqual(parseReadFolders(['~/.claude/minha-skill'], c), [h('.claude', 'minha-skill')]);
  assert.deepEqual(parseReadFolders([], c), []);
  const raiz = process.platform === 'win32' ? 'C:\\' : '/';
  for (const ruim of [HOME, raiz, h('.claude'), h('.codex'), h('.agentops'), h('.agentops', 'accounts', 'claude', 'conta-1'), h('.ssh'), h('.ssh', 'chaves'), join(HOME, '..')]) {
    assert.throws(() => parseReadFolders([ruim], c), /credenciais/, ruim);
  }
  assert.throws(() => parseReadFolders(['config/suporte'], c), /caminho completo/);
  assert.throws(() => parseReadFolders(Array.from({ length: MAX_READ_FOLDERS + 1 }, (_, i) => h('p', String(i))), c), /até/);
});

test('host: pasta da lista da máquina é lida sem cartão, mas as credenciais continuam bloqueadas', () => {
  const liberadas = parseReadFolders([h('.claude', 'minha-skill'), h('dados')], { home: HOME });
  assert.deepEqual(claudeHostDecision(req('Read', { file_path: h('.claude', 'minha-skill', 'config.json') }), { ...ctx(), liberadas }), { action: 'allow' });
  assert.deepEqual(claudeHostDecision(req('Grep', { pattern: 'senha', path: h('dados') }), { ...ctx(), liberadas }), { action: 'allow' });
  assert.equal(claudeHostDecision(req('Read', { file_path: h('.claude', '.credentials.json') }), { ...ctx(), liberadas }).action, 'deny');
  assert.equal(claudeHostDecision(req('Read', { file_path: h('dados', '.credentials.json') }), { ...ctx(), liberadas }).action, 'deny');
  assert.equal(claudeHostDecision(req('Read', { file_path: h('.claude', 'outra', 'x.json') }), { ...ctx(), liberadas }).action, 'approval');
});

// ---------------------------------------------------------------- ponte de skills

function skillDir(root: string, nome: string, frontmatter: string): string {
  const d = join(root, nome);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'SKILL.md'), `---\n${frontmatter}\n---\nFaça ${nome}.\n`);
  writeFileSync(join(d, 'apoio.md'), 'arquivo de apoio');
  return d;
}

const skill = (nome: string, pasta: string, descricao?: string): Skill => ({ nome, pasta, descricao, conteudo: `Faça ${nome}.`, arquivo: `skills/${nome}/SKILL.md` });

test('ponte: skills do AgentOps e do Claude da máquina viram /nome, e apagar não toca nas pastas de verdade', () => {
  const t = mkdtempSync(join(tmpdir(), 'agentops-ponte-'));
  const doAgentOps = join(t, 'equipe', '.agentops', 'skills');
  const configurar = skillDir(doAgentOps, 'configurar', 'name: configurar\ndescription: Configura o suporte');
  const semDescricao = skillDir(doAgentOps, 'sem-desc', 'name: sem-desc');
  const home = join(t, 'home', '.claude');
  const revisar = skillDir(join(home, 'skills'), 'revisar', 'name: revisar\ndescription: Revisa');
  skillDir(join(home, 'skills'), 'configurar', 'name: configurar\ndescription: Outra com o mesmo nome');
  skillDir(join(home, 'skills'), 'ja-na-conta', 'name: ja-na-conta\ndescription: x');
  mkdirSync(join(home, 'commands'), { recursive: true });
  writeFileSync(join(home, 'commands', 'deploy.md'), 'Faça o deploy.');
  const conta = join(t, 'conta');
  skillDir(join(conta, 'skills'), 'ja-na-conta', 'name: ja-na-conta\ndescription: x');
  const base = join(t, 'pontes');

  const ponte = prepareSkillBridge({
    skills: [skill('configurar', configurar, 'Configura o suporte'), skill('sem-desc', semDescricao), skill('../fora', configurar, 'x')],
    claudeHome: home, accountDir: conta, cwd: join(t, 'projeto'), base,
  });
  const raiz = ponte.addDirs[0]!;
  const skills = join(raiz, '.claude', 'skills');
  assert.deepEqual(readdirSync(skills).sort(), ['configurar', 'revisar', 'sem-desc']);
  // Com descrição: link para a pasta (os arquivos de apoio vêm junto). Sem descrição: cópia do SKILL.md com descrição.
  assert.equal(lstatSync(join(skills, 'configurar')).isSymbolicLink(), true);
  assert.equal(readFileSync(join(skills, 'configurar', 'apoio.md'), 'utf8'), 'arquivo de apoio');
  assert.equal(lstatSync(join(skills, 'sem-desc')).isSymbolicLink(), false);
  assert.match(readFileSync(join(skills, 'sem-desc', 'SKILL.md'), 'utf8'), /^---\nname: sem-desc\ndescription: ".+"\n---\nPasta desta skill .*sem-desc/s);
  // A do AgentOps vence a do Claude da máquina com o mesmo nome; a que a conta já tem não entra de novo.
  assert.equal(ponte.pastas.get('configurar'), configurar);
  assert.equal(ponte.pastas.get('revisar'), revisar);
  // Os comandos de ~/.claude/commands vão num plugin.
  assert.equal(ponte.pluginDirs.length, 1);
  assert.equal(readFileSync(join(ponte.pluginDirs[0]!, 'commands', 'deploy.md'), 'utf8'), 'Faça o deploy.');

  ponte.cleanup();
  assert.equal(existsSync(raiz), false);
  assert.equal(readFileSync(join(configurar, 'apoio.md'), 'utf8'), 'arquivo de apoio');
  assert.equal(existsSync(join(revisar, 'SKILL.md')), true);
  assert.equal(readFileSync(join(home, 'commands', 'deploy.md'), 'utf8'), 'Faça o deploy.');
});

test('ponte: no login da máquina só entram as do AgentOps (o CLI já vê ~/.claude)', () => {
  const t = mkdtempSync(join(tmpdir(), 'agentops-ponte-'));
  const home = join(t, 'home', '.claude');
  skillDir(join(home, 'skills'), 'revisar', 'name: revisar\ndescription: Revisa');
  const minha = skillDir(join(t, 'equipe'), 'minha', 'name: minha\ndescription: Minha');
  for (const accountDir of [undefined, home]) {
    const ponte = prepareSkillBridge({ skills: [skill('minha', minha, 'Minha')], claudeHome: home, accountDir, cwd: t, base: join(t, 'pontes') });
    assert.deepEqual(readdirSync(join(ponte.addDirs[0]!, '.claude', 'skills')), ['minha']);
    assert.deepEqual(ponte.pluginDirs, []);
    ponte.cleanup();
  }
});

test('ponte: plugins da máquina ligados para o usuário ou instalados para este projeto', () => {
  const t = mkdtempSync(join(tmpdir(), 'agentops-ponte-'));
  const home = join(t, '.claude');
  const instalado = (n: string) => { const d = join(home, 'plugins', 'cache', 'loja', n, '1.0.0'); mkdirSync(d, { recursive: true }); return d; };
  const [ligado, desligado, doProjeto, deOutro, daConta] = ['ligado', 'desligado', 'projeto', 'outro', 'conta'].map(instalado);
  const projeto = join(t, 'projeto');
  mkdirSync(join(home, 'plugins'), { recursive: true });
  writeFileSync(join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'ligado@loja': [{ scope: 'user', installPath: ligado }],
    'desligado@loja': [{ scope: 'user', installPath: desligado }],
    'projeto@loja': [{ scope: 'project', projectPath: projeto, installPath: doProjeto }],
    'outro@loja': [{ scope: 'project', projectPath: join(t, 'outro'), installPath: deOutro }],
    'conta@loja': [{ scope: 'user', installPath: daConta }],
  } }));
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ enabledPlugins: { 'ligado@loja': true, 'desligado@loja': false, 'conta@loja': true } }));
  const conta = join(t, 'conta');
  mkdirSync(join(conta, 'plugins'), { recursive: true });
  writeFileSync(join(conta, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'conta@loja': [{ scope: 'user', installPath: 'x' }] } }));
  assert.deepEqual(machinePlugins(home, projeto, conta).sort(), [ligado, doProjeto].sort());
});

test('ponte: limpa as pastas de turnos antigos e reconhece a skill chamada no começo', () => {
  const base = mkdtempSync(join(tmpdir(), 'agentops-ponte-'));
  mkdirSync(join(base, 'antiga'));
  mkdirSync(join(base, 'nova'));
  cleanupStaleBridges(base, Date.now() + 2 * 24 * 60 * 60 * 1000);
  assert.deepEqual(readdirSync(base), []);
  assert.equal(leadingSkill('/configurar kibana'), 'configurar');
  assert.equal(leadingSkill('  /suporte:investigar-chamado 123'), 'investigar-chamado');
  assert.equal(leadingSkill('rode /configurar'), undefined);
  assert.equal(leadingSkill('/'), undefined);
});

// ---------------------------------------------------------------- motor: pergunta e leitura pelo protocolo do CLI

test('claude: pergunta e leitura fora das pastas passam pelo AgentOps (só a liberação de sessão vai ao CLI)', { timeout: 10_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentops-host-'));
  const fora = mkdtempSync(join(tmpdir(), 'agentops-fora-'));
  process.env.HOST_CLI_FORA = fora;
  const bin = fileURLToPath(new URL('./fixtures/host-cli.mjs', import.meta.url));
  const vistos: string[] = [];
  let skills: string[] | undefined;
  let final: string | undefined;
  let recusas: unknown;
  for await (const ev of runTurn({ engine: 'claude', bin, cwd: dir, permission: 'editar', prompt: '/configurar' })) {
    if (ev.type === 'error') assert.fail(ev.message);
    if (ev.type === 'skills') skills = ev.names;
    if (ev.type === 'question') {
      vistos.push(`pergunta: ${ev.questions[0]!.question} [${ev.questions[0]!.options.map((o) => o.label).join('|')}]`);
      ev.respond({ 'Qual ambiente?': 'Homologação' });
    }
    if (ev.type === 'approval') {
      vistos.push(`${ev.kind}: ${ev.command}`);
      ev.respond(true);
    }
    if (ev.type === 'done') {
      final = ev.text;
      recusas = ev.denials;
    }
  }
  delete process.env.HOST_CLI_FORA;
  assert.deepEqual(skills, ['configurar', 'claude-da-maquina:revisar']);
  assert.deepEqual(vistos, ['pergunta: Qual ambiente? [Homologação|Produção]', `leitura: ${fora}/config.json`]);
  assert.equal(final, 'resposta=Homologação; leitura liberada (session)');
  // O que a pessoa decidiu num cartão não aparece como recusa da permissão.
  assert.deepEqual(recusas, [{ tool: 'Bash', detail: 'claude mcp list' }]);
});

test('claude: pasta da lista da máquina é lida sem cartão, inclusive quando ninguém aprova', { timeout: 10_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentops-host-'));
  const fora = mkdtempSync(join(tmpdir(), 'agentops-fora-'));
  process.env.HOST_CLI_FORA = fora;
  const bin = fileURLToPath(new URL('./fixtures/host-cli.mjs', import.meta.url));
  const cartoes: string[] = [];
  let final: string | undefined;
  for await (const ev of runTurn({ engine: 'claude', bin, cwd: dir, permission: 'comandos', prompt: '/configurar', readDirs: [fora] })) {
    if (ev.type === 'error') assert.fail(ev.message);
    if (ev.type === 'question') ev.respond({ 'Qual ambiente?': 'Produção' });
    if (ev.type === 'approval') {
      cartoes.push(`${ev.kind}: ${ev.command}`);
      ev.respond(false);
    }
    if (ev.type === 'done') final = ev.text;
  }
  delete process.env.HOST_CLI_FORA;
  assert.deepEqual(cartoes, []);
  assert.equal(final, 'resposta=Produção; leitura liberada (só esta vez)');
});

// ---------------------------------------------------------------- runner

function runnerWith(opts: {
  nivel: 'leitura' | 'editar' | 'comandos';
  eventos: (registro: { respostas: unknown[] }) => AsyncIterable<import('../src/engine/types.ts').EngineEvent>;
  responder?: (p: PendingApproval, runner: Runner, chatId: string) => void;
  motor?: 'claude' | 'codex';
  skills?: Skill[];
  readFolders?: string[];
}) {
  const store = new Store(':memory:');
  const project = store.addProject('Teste', process.cwd());
  const chat = store.createChat(project.id, { tipo: 'direto', motor: opts.motor ?? 'claude' });
  const registro = { respostas: [] as unknown[], pedidos: [] as PendingApproval[], turnos: [] as RunOptions[], pontes: [] as unknown[], limpezas: 0, eventos: [] as RunEvent[] };
  const runner: Runner = new Runner({
    store, config: () => ({ agents: [], skills: opts.skills ?? [], workflows: [], problemas: [] }),
    accountDir: async () => '/contas/claude-1', permissionCeiling: () => opts.nivel, approvalTimeoutMs: 2_000, questionTimeoutMs: 2_000,
    ...(opts.readFolders ? { readFolders: () => opts.readFolders! } : {}),
    skillBridge: (input) => {
      registro.pontes.push({ ...input, skills: input.skills.map((s) => s.nome) });
      return { addDirs: ['/ponte'], pluginDirs: ['/plugin-da-maquina'], pastas: new Map([['configurar', '/equipe/skills/configurar']]), cleanup: () => { registro.limpezas++; } };
    },
    runTurn: (o) => { registro.turnos.push(o); return opts.eventos(registro); },
    emit: (ev: RunEvent) => {
      registro.eventos.push(ev);
      if (ev.tipo !== 'approval' || !ev.pedido) return;
      registro.pedidos.push(ev.pedido);
      opts.responder?.(ev.pedido, runner, chat.id);
    },
  });
  return { runner, chat, store, registro };
}

const sinal = () => new AbortController().signal;

for (const [nivel, pergunta] of [['editar', true], ['comandos', true], ['leitura', false]] as const) {
  test(`runner: pergunta do meio do turno ${pergunta ? 'vira o cartão' : 'não aparece'} no nível ${nivel}, e a resposta não vira mensagem`, async () => {
    const { runner, chat, store, registro } = runnerWith({
      nivel,
      eventos: async function* (r) {
        yield { type: 'question', questions: [{ question: 'Senha do banco?', options: [] }, { question: 'Ambiente?', options: [{ label: 'hml' }] }], signal: sinal(),
          respond: (a) => { r.respostas.push(a); } };
        yield { type: 'done', text: 'Fim' };
      },
      responder: (p, rn, id) => {
        assert.equal(p.tipo, 'pergunta');
        // Resposta extra (de uma pergunta que o agente não fez) é descartada; texto em branco também.
        rn.answerQuestion(id, p.id, { 'Senha do banco?': '  ', 'Ambiente?': 'hml', 'Outra?': 'x' });
      },
    });
    await runner.send(chat.id, 'Configure');
    assert.equal(registro.pedidos.length, pergunta ? 1 : 0);
    assert.deepEqual(registro.respostas, [pergunta ? { 'Ambiente?': 'hml' } : undefined]);
    assert.ok(!store.listMessages(chat.id).some((m) => m.texto.includes('hml')));
  });
}

test('runner: dispensar a pergunta e responder um pedido que não é pergunta', async () => {
  const { runner, chat, registro } = runnerWith({
    nivel: 'editar',
    eventos: async function* (r) {
      yield { type: 'question', questions: [{ question: 'Ambiente?', options: [{ label: 'hml' }] }], signal: sinal(), respond: (a) => { r.respostas.push(a); } };
      yield { type: 'approval', kind: 'leitura', command: '/fora/config.json', detail: '/fora', cwd: '/proj', signal: sinal(), respond: (a) => { r.respostas.push(a); } };
      yield { type: 'done', text: 'Fim' };
    },
    responder: (p, rn, id) => {
      if (p.tipo === 'pergunta') {
        assert.equal(rn.answerApproval(id, p.id, true), false);
        rn.answerQuestion(id, p.id, null);
      } else {
        assert.equal(rn.answerQuestion(id, p.id, { x: 'y' }), false);
        rn.answerApproval(id, p.id, true);
      }
    },
  });
  await runner.send(chat.id, 'Leia');
  assert.deepEqual(registro.respostas, [undefined, true]);
  assert.deepEqual(registro.pedidos.map((p) => [p.tipo, p.comando, p.detalhe]), [['pergunta', 'Ambiente?', undefined], ['leitura', '/fora/config.json', '/fora']]);
});

for (const [nivel, pede] of [['editar', true], ['comandos', true], ['leitura', false]] as const) {
  test(`runner: leitura fora e outra ferramenta ${pede ? 'pedem aprovação' : 'são negadas sem perguntar'} no nível ${nivel}`, async () => {
    const { runner, chat, registro } = runnerWith({
      nivel,
      eventos: async function* (r) {
        yield { type: 'approval', kind: 'leitura', command: '/fora/a.json', cwd: '/proj', signal: sinal(), respond: (a) => { r.respostas.push(a); } };
        yield { type: 'approval', kind: 'ferramenta', command: 'WebFetch: https://exemplo.com', cwd: '/proj', signal: sinal(), respond: (a) => { r.respostas.push(a); } };
        yield { type: 'done', text: 'Fim' };
      },
      responder: (p, rn, id) => rn.answerApproval(id, p.id, true),
    });
    await runner.send(chat.id, 'Leia');
    assert.deepEqual(registro.pedidos.map((p) => p.tipo), pede ? ['leitura', 'ferramenta'] : []);
    assert.deepEqual(registro.respostas, [pede, pede]);
  });
}

test('runner: no Claude as skills vão pela ponte (a chamada com /nome libera a pasta dela) e a ponte é apagada no fim', async () => {
  const configurar = skill('configurar', '/equipe/skills/configurar', 'Configura');
  const { runner, chat, registro } = runnerWith({
    nivel: 'editar', skills: [configurar],
    eventos: async function* () {
      yield { type: 'skills', names: ['configurar', 'revisar'] };
      yield { type: 'done', text: 'Fim' };
    },
  });
  await runner.send(chat.id, '/configurar kibana');
  assert.deepEqual(registro.pontes, [{ skills: ['configurar'], accountDir: '/contas/claude-1', cwd: process.cwd() }]);
  const turno = registro.turnos[0]!;
  assert.deepEqual(turno.addDirs, ['/ponte', '/equipe/skills/configurar']);
  assert.deepEqual(turno.pluginDirs, ['/plugin-da-maquina']);
  // O próprio CLI roda a skill: o texto dela não vai nas instruções.
  assert.equal(turno.instructions, undefined);
  assert.equal(registro.limpezas, 1);
  assert.deepEqual(runner.nativeSkills(), ['configurar', 'revisar']);
  assert.ok(registro.eventos.some((e) => e.tipo === 'skills' && e.nomes.length === 2));
});

test('runner: a lista de leitura liberada da máquina vai para o turno', async () => {
  const comLista = runnerWith({ nivel: 'editar', readFolders: ['/dados/minha-skill'], eventos: async function* () { yield { type: 'done', text: 'Fim' }; } });
  await comLista.runner.send(comLista.chat.id, 'Leia a configuração');
  assert.deepEqual(comLista.registro.turnos[0]!.readDirs, ['/dados/minha-skill']);
  const semLista = runnerWith({ nivel: 'editar', readFolders: [], eventos: async function* () { yield { type: 'done', text: 'Fim' }; } });
  await semLista.runner.send(semLista.chat.id, 'Leia');
  assert.equal(semLista.registro.turnos[0]!.readDirs, undefined);
});

test('runner: no Codex a skill chamada com /nome continua nas instruções, sem ponte', async () => {
  const { runner, chat, registro } = runnerWith({
    nivel: 'editar', motor: 'codex', skills: [skill('configurar', '/equipe/skills/configurar', 'Configura')],
    eventos: async function* () { yield { type: 'done', text: 'Fim' }; },
  });
  await runner.send(chat.id, '/configurar kibana');
  assert.deepEqual(registro.pontes, []);
  assert.match(registro.turnos[0]!.instructions ?? '', /Skills pedidas neste turno[\s\S]*Faça configurar\./);
  assert.equal(registro.turnos[0]!.pluginDirs, undefined);
});
