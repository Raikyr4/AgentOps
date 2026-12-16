import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  configPaths, deleteSkill, diffConfig, parseAgent, parseWorkflow, readConfig, saveAgent, saveSkill, saveWorkflow, serializeAgent, serializeWorkflow,
} from '../src/core/config.ts';
import { cloneRepo, initRepo, loadUpdates, repoStatus } from '../src/core/git.ts';

function write(root: string, rel: string, text: string) {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
}

function sampleRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'agentops-cfg-'));
  write(root, 'agents/backend.md', '---\nnome: backend\nmotor: claude   # claude | codex\nmodelo: opus\nskills: [backend, testes]\n---\nVocê cuida da API.\n');
  write(root, 'agents/qa.md', '---\nnome: qa\nmotor: codex\nskills: [testes]\n---\nVocê testa.\n');
  write(root, 'skills/backend/SKILL.md', '---\nname: backend\ndescription: Padrões da API\n---\nUse Fastify.\n');
  write(root, 'skills/testes/SKILL.md', 'Rode npm test.\n');
  write(root, 'workflows/corrigir-tarefa.yaml', 'nome: corrigir-tarefa\npassos:\n  - agente: backend\n  - agente: qa\n    modelo: sonnet   # override opcional\n');
  return root;
}

test('lê agentes, skills e workflows no formato do escopo', () => {
  const cfg = readConfig(sampleRepo());
  assert.deepEqual(cfg.problemas, []);
  const backend = cfg.agents.find((a) => a.nome === 'backend')!;
  assert.equal(backend.motor, 'claude');
  assert.equal(backend.modelo, 'opus');
  assert.deepEqual(backend.skills, ['backend', 'testes']);
  assert.equal(backend.instrucoes, 'Você cuida da API.');
  assert.equal(cfg.skills.find((s) => s.nome === 'backend')!.descricao, 'Padrões da API');
  assert.equal(cfg.skills.find((s) => s.nome === 'testes')!.conteudo, 'Rode npm test.');
  assert.deepEqual(cfg.workflows[0]!.passos, [{ agente: 'backend' }, { agente: 'qa', modelo: 'sonnet' }]);
});

test('problemas ficam listados sem derrubar o resto', () => {
  const root = sampleRepo();
  write(root, 'agents/ruim.md', '---\nnome: ruim\nmotor: gpt\n---\nx');
  write(root, 'workflows/quebrado.yaml', 'nome: quebrado\npassos:\n  - agente: fantasma\n');
  const cfg = readConfig(root);
  assert.equal(cfg.agents.length, 2);
  assert.ok(cfg.problemas.some((p) => p.arquivo === 'agents/ruim.md' && /motor/.test(p.mensagem)));
  assert.ok(cfg.problemas.some((p) => p.arquivo === 'workflows/quebrado.yaml' && /fantasma/.test(p.mensagem)));
});

test('agente e workflow: gravar e ler de volta dá o mesmo', () => {
  const a = { nome: 'front', motor: 'codex' as const, modelo: 'gpt-5.5', skills: ['ui', 'a b'], instrucoes: 'Faça telas.\n\nCom carinho.' };
  const back = parseAgent(serializeAgent(a), 'agents/front.md');
  assert.deepEqual({ ...back, arquivo: undefined }, { ...a, arquivo: undefined });
  const w = { nome: 'novo', passos: [{ agente: 'front' }, { agente: 'qa', modelo: 'haiku' }] };
  assert.deepEqual(parseWorkflow(serializeWorkflow(w), 'workflows/novo.yaml').passos, w.passos);
});

test('saveAgent renomeia o arquivo e recusa nome repetido', () => {
  const root = sampleRepo();
  const arq = saveAgent(root, { nome: 'api', motor: 'claude', skills: [], instrucoes: 'x' }, 'agents/backend.md');
  assert.equal(arq, 'agents/api.md');
  assert.ok(!existsSync(join(root, 'agents/backend.md')));
  assert.throws(() => saveAgent(root, { nome: 'qa', motor: 'claude', skills: [], instrucoes: '' }), /Já existe/);
  assert.throws(() => saveAgent(root, { nome: 'Nome Ruim', motor: 'claude', skills: [], instrucoes: '' }), /Nome inválido/);
  assert.throws(() => saveWorkflow(root, { nome: 'vazio', passos: [] }), /pelo menos um passo/);
});

test('diffConfig aponta adicionados, removidos e alterados', () => {
  const root = sampleRepo();
  const a = readConfig(root);
  write(root, 'agents/qa.md', '---\nnome: qa\nmotor: codex\n---\nVocê testa tudo.\n');
  write(root, 'agents/front.md', '---\nnome: front\n---\nx\n');
  saveWorkflow(root, { nome: 'outro', passos: [{ agente: 'qa' }] });
  const d = diffConfig(a, readConfig(root));
  assert.deepEqual(d.agents, { adicionados: ['front'], removidos: [], alterados: ['qa'] });
  assert.deepEqual(d.workflows.adicionados, ['outro']);
});

function g(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
}

test('Carregar: clona, detecta atualização e faz pull mostrando o que mudou', async () => {
  const origin = sampleRepo();
  g(origin, 'init', '-q', '-b', 'main');
  g(origin, 'add', '.');
  g(origin, 'commit', '-qm', 'inicial');

  const local = join(mkdtempSync(join(tmpdir(), 'agentops-clone-')), 'cfg');
  await cloneRepo(origin, local);
  assert.equal(readConfig(local).agents.length, 2);

  write(origin, 'agents/front.md', '---\nnome: front\nmotor: claude\n---\nTelas.\n');
  g(origin, 'add', '.');
  g(origin, 'commit', '-qm', 'agente front');

  // Edição local não commitada sobrevive ao pull.
  writeFileSync(join(local, 'agents/qa.md'), '---\nnome: qa\nmotor: codex\n---\nEditado aqui.\n');

  const st = await repoStatus(local);
  assert.equal(st.behind, 1);
  assert.deepEqual(st.dirty, ['agents/qa.md']);

  const r = await loadUpdates(local);
  assert.equal(r.commits.length, 1);
  assert.match(r.commits[0]!, /agente front/);
  assert.deepEqual(r.changes.agents.adicionados, ['front']);
  assert.match(readFileSync(join(local, 'agents/qa.md'), 'utf8'), /Editado aqui/);
  assert.equal((await repoStatus(local)).behind, 0);
});

test('acha skills em pastas de área e no layout de plugin do Claude Code', () => {
  const root = sampleRepo();
  write(root, 'plugins/time/.claude-plugin/plugin.json', '{"name":"time"}');
  write(root, 'plugins/time/skills/back/back-implementar/SKILL.md', '---\nname: back-implementar\ndescription: Implementa\n---\nPasso a passo.\n');
  write(root, 'plugins/time/skills/back/back-implementar/scripts/run.py', 'print(1)\n');
  write(root, 'plugins/time/skills/back/back-implementar/scripts/__pycache__/run.cpython-312.pyc', 'x');
  write(root, 'skills/qa/qa-casos/SKILL.md', '---\nname: qa-casos\n---\nCasos.\n');
  const cfg = readConfig(root);
  assert.deepEqual(cfg.problemas, []);
  const back = cfg.skills.find((k) => k.nome === 'back-implementar')!;
  assert.equal(back.arquivo, 'plugins/time/skills/back/back-implementar/SKILL.md');
  assert.equal(back.grupo, 'back');
  assert.equal(back.plugin, 'time');
  assert.deepEqual(back.apoio, ['scripts/run.py']);
  assert.equal(cfg.skills.find((k) => k.nome === 'qa-casos')!.grupo, 'qa');
  assert.equal(cfg.skills.find((k) => k.nome === 'backend')!.grupo, undefined);
  assert.deepEqual(configPaths(root), ['agents', 'workflows', 'skills', 'plugins/time/skills']);
});

test('nome de skill repetido vira problema', () => {
  const root = sampleRepo();
  write(root, 'skills/outra/SKILL.md', '---\nname: backend\n---\nx\n');
  assert.ok(readConfig(root).problemas.some((p) => p.arquivo === 'skills' && p.mensagem.includes('backend')));
});

test('salva skill nova, edita mantendo o frontmatter, renomeia e apaga a pasta', () => {
  const root = sampleRepo();
  const novo = saveSkill(root, { nome: 'deploy', descricao: 'Sobe\na versão', conteudo: 'Rode o deploy.' });
  assert.equal(novo, 'skills/deploy/SKILL.md');
  assert.equal(readFileSync(join(root, novo), 'utf8'), '---\nname: deploy\ndescription: Sobe a versão\n---\n\nRode o deploy.\n');
  assert.throws(() => saveSkill(root, { nome: 'deploy', conteudo: 'x' }), /Já existe/);

  write(root, 'plugins/time/skills/back/back-x/SKILL.md', '---\nname: back-x\ndescription: antiga\nallowed-tools: Bash\n---\nCorpo.\n');
  write(root, 'plugins/time/skills/back/back-x/scripts/a.py', '');
  const ed = saveSkill(root, { nome: 'back-x', descricao: 'nova', conteudo: 'Corpo novo.' }, 'plugins/time/skills/back/back-x/SKILL.md');
  assert.equal(ed, 'plugins/time/skills/back/back-x/SKILL.md');
  const k = readConfig(root).skills.find((s) => s.nome === 'back-x')!;
  assert.equal(k.descricao, 'nova');
  assert.equal(k.conteudo, 'Corpo novo.');
  assert.match(readFileSync(join(root, ed), 'utf8'), /allowed-tools: Bash/);

  const ren = saveSkill(root, { nome: 'back-y', conteudo: 'Corpo novo.' }, ed);
  assert.equal(ren, 'plugins/time/skills/back/back-y/SKILL.md');
  assert.ok(existsSync(join(root, 'plugins/time/skills/back/back-y/scripts/a.py')));
  assert.ok(!existsSync(join(root, 'plugins/time/skills/back/back-x')));

  deleteSkill(root, ren);
  assert.ok(!existsSync(join(root, 'plugins/time/skills/back/back-y')));
  assert.throws(() => deleteSkill(root, 'agents/backend.md'), /inválido/);
  assert.throws(() => deleteSkill(root, 'skills/../agents/SKILL.md'), /inválido/);
  assert.throws(() => deleteSkill(root, 'SKILL.md'), /fora/);
});

test('validação: regra com campo que nenhum passo anterior responde, tipo errado, agente apagado', async () => {
  const { workflowProblems } = await import('../src/core/config.ts');
  const agents = [{ nome: 'a' }, { nome: 'b' }];
  const ok = workflowProblems({ passos: [
    { agente: 'a', respostas: [{ nome: 'pronto', tipo: 'sim/nao' }, { nome: 'status', tipo: 'opcoes', opcoes: ['aprovado', 'reprovado'] }] },
    { agente: 'b', se: { modo: 'todas', regras: [{ campo: 'pronto', op: '=', valor: true }, { campo: 'status', op: '!=', valor: 'Reprovado' }] } },
  ] }, agents);
  assert.deepEqual(ok, []);
  const ruim = workflowProblems({ passos: [
    { agente: 'a', se: { modo: 'todas', regras: [{ campo: 'pronto', op: '=', valor: true }] } },
    { agente: 'x', respostas: [{ nome: 'pronto', tipo: 'sim/nao' }, { nome: 'status', tipo: 'opcoes', opcoes: ['ok'] }] },
    { agente: 'b', se: { modo: 'alguma', regras: [{ campo: 'pronto', op: '>', valor: 1 }, { campo: 'status', op: '=', valor: 'talvez' }] } },
  ] }, agents);
  assert.equal(ruim.length, 4);
  assert.match(ruim[0]!, /passo 1: .*"pronto" não é respondido/);
  assert.match(ruim[1]!, /passo 2: agente "x"/);
  assert.match(ruim[2]!, /passo 3: .*não é número/);
  assert.match(ruim[3]!, /passo 3: .*"talvez" não é uma opção/);
});

test('agente com titulo (nome de exibição) grava e lê de volta', () => {
  const root = sampleRepo();
  saveAgent(root, { nome: 'time-qa', titulo: 'Time · QA', motor: 'claude', skills: [], instrucoes: 'Testa.' });
  const txt = readFileSync(join(root, 'agents/time-qa.md'), 'utf8');
  assert.match(txt, /^---\nnome: time-qa\ntitulo: "Time · QA"\nmotor: claude\n/);
  assert.equal(readConfig(root).agents.find((a) => a.nome === 'time-qa')!.titulo, 'Time · QA');
  assert.equal(parseAgent('---\nnome: x\n---\nY', 'agents/x.md').titulo, undefined);
});

test('initRepo cria o repositório da equipe com a estrutura e o remoto', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'agentops-novo-')), 'config');
  await initRepo(dir, 'https://example.com/equipe/config.git');
  for (const p of ['README.md', 'agents', 'skills', 'workflows']) assert.ok(existsSync(join(dir, p)), p);
  assert.equal(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: dir }).toString().trim(), 'https://example.com/equipe/config.git');
  assert.deepEqual(readConfig(dir), { agents: [], skills: [], workflows: [], problemas: [] });
  // Skill criada pelo formulário entra na pasta skills/ que já existe.
  saveSkill(dir, { nome: 'nova', conteudo: 'x' });
  assert.equal(readConfig(dir).skills[0]!.nome, 'nova');
  await assert.rejects(initRepo(dir), /não está vazia/);
});

test('agente com logs: lê forma curta e com opções, ignora valor inválido e grava de volta', () => {
  const curto = parseAgent('---\nnome: cacador\nmotor: claude\nlogs: erros\n---\nAche bugs.\n', 'agents/cacador.md');
  assert.deepEqual(curto.logs, { modo: 'erros' });
  const longo = parseAgent('---\nnome: rev\nlogs: { modo: prevenção, horas: 168, max: 99 }\n---\nx\n', 'agents/rev.md');
  assert.deepEqual(longo.logs, { modo: 'prevencao', horas: 168, max: 25 }, 'acento aceito, max limitado');
  assert.equal(parseAgent('---\nnome: x\nlogs: tudo\n---\nx\n', 'agents/x.md').logs, undefined);
  const texto = serializeAgent({ nome: 'rev', motor: 'claude', skills: [], logs: { modo: 'prevencao', horas: 168 }, instrucoes: 'x' });
  assert.match(texto, /^logs: \{ modo: prevencao, horas: 168 \}$/m);
  assert.deepEqual(parseAgent(texto, 'agents/rev.md').logs, { modo: 'prevencao', horas: 168 });
  assert.match(serializeAgent({ nome: 'c', motor: 'claude', skills: [], logs: { modo: 'erros' }, instrucoes: 'x' }), /^logs: erros$/m);
  assert.doesNotMatch(serializeAgent({ nome: 'c', motor: 'claude', skills: [], instrucoes: 'x' }), /logs:/);
});

test('agente com sonar: forma curta, opções filtradas e volta igual', () => {
  assert.deepEqual(parseAgent('---\nnome: r\nsonar: sim\n---\nx\n', 'agents/r.md').sonar, {});
  assert.deepEqual(parseAgent('---\nnome: r\nsonar: true\n---\nx\n', 'agents/r.md').sonar, {});
  assert.equal(parseAgent('---\nnome: r\nsonar: nao\n---\nx\n', 'agents/r.md').sonar, undefined);
  const longo = parseAgent('---\nnome: r\nsonar: { projeto: "acme:vendas-api", tipos: [bug, code smell, outro], severidade: critical, max: 99 }\n---\nx\n', 'agents/r.md');
  assert.deepEqual(longo.sonar, { projeto: 'acme:vendas-api', tipos: ['BUG', 'CODE_SMELL'], severidade: 'CRITICAL', max: 50 });
  const texto = serializeAgent({ nome: 'r', motor: 'claude', skills: [], sonar: longo.sonar, instrucoes: 'x' });
  assert.match(texto, /^sonar: \{ projeto: "acme:vendas-api", tipos: \[BUG, CODE_SMELL\], severidade: CRITICAL, max: 50 \}$/m);
  assert.deepEqual(parseAgent(texto, 'agents/r.md').sonar, longo.sonar);
  assert.match(serializeAgent({ nome: 'r', motor: 'claude', skills: [], sonar: {}, instrucoes: 'x' }), /^sonar: sim$/m);
  assert.doesNotMatch(serializeAgent({ nome: 'r', motor: 'claude', skills: [], instrucoes: 'x' }), /sonar:/);
});

test('agente com logs por ambiente: lista grava e volta igual, inclusive nomes com espaço, acento e números', () => {
  const ambientes = ['SUL', 'loja-azul', 'Doceria Pão', '2024', 'yes', 'a:b'];
  const texto = serializeAgent({ nome: 'c', motor: 'claude', skills: [], logs: { modo: 'erros', max: 5, ambientes }, instrucoes: 'x' });
  assert.match(texto, /^logs: \{ modo: erros, max: 5, ambientes: \[SUL, loja-azul, "Doceria Pão", "2024", "yes", "a:b"\] \}$/m);
  assert.deepEqual(parseAgent(texto, 'agents/c.md').logs, { modo: 'erros', max: 5, ambientes });
  const solto = parseAgent('---\nnome: c\nlogs: { modo: erros, ambientes: OES }\n---\nx\n', 'agents/c.md');
  assert.deepEqual(solto.logs, { modo: 'erros', ambientes: ['OES'] }, 'um só valor vira lista');
  const repetido = parseAgent('---\nnome: c\nlogs: { modo: erros, ambientes: [SUL, SUL, "", 7] }\n---\nx\n', 'agents/c.md');
  assert.deepEqual(repetido.logs, { modo: 'erros', ambientes: ['SUL', '7'] });
});
