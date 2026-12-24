import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { folderRoot, readLibraries, scopedConfig } from '../src/core/library.ts';
import { workflowProblems } from '../src/core/config.ts';
import { evalCondition } from '../src/core/workflow.ts';
import { createSupportTeam, readSupportProfile, SUPPORT_TEAM, SUPPORT_WORKFLOWS, supportTeamPlan } from '../src/core/support-team.ts';
import { profileNotes, profileSkill, SUPPORT_SKILLS } from '../src/core/support-kit.ts';
import { loadSupportTools, SUPPORT_TOOLS_DIR } from '../src/core/support-tools.ts';
import { cleanProducts, cleanProfile, EMPTY_PROFILE, profileGaps, SUPPORT_PROFILE_SKILL, visibleFields, type SupportProfile } from '../src/shared/support-profile.ts';
import { DEFAULT_PRESET, SUPPORT_PRESETS } from '../src/shared/support-presets.ts';
import { SUPPORT_TOOLS, toolSkillsFor } from '../src/shared/support-tools.ts';

const preset = (id: string) => SUPPORT_PRESETS.find((p) => p.id === id)!.perfil;
/** Uma equipe fictícia com o perfil inteiro: o modelo do GitHub e os endereços dela. */
const VENDAS: SupportProfile = {
  ...preset('github'),
  produto: 'Vendas',
  chamados: 'https://acme.zendesk.com',
  kibana: 'https://kibana.exemplo.com',
  indice: 'logs-vendas-*',
  grafana: 'https://grafana.exemplo.com',
  quadroUrl: 'https://github.com/acme',
  bases: 'Uma base por cliente (<cliente>_prd).',
  repositorio: 'acme/vendas',
  linguagem: 'C# / .NET',
  framework: 'System., Microsoft.',
  arquivoVersao: 'src/Vendas/Properties/AssemblyInfo.cs',
  marcoVersao: 'AssemblyFileVersion("<versão>")',
  base: 'develop',
};
/** Uma equipe que atende vários produtos: o modelo do Azure DevOps e o catálogo dela. */
const VARIOS: SupportProfile = {
  ...preset('azure-varios-produtos'),
  produto: 'Produtos Acme',
  chamados: 'https://acme.zendesk.com',
  kibana: 'https://kibana.exemplo.com',
  indice: 'logs-*',
  repositorio: 'acme',
  produtos: cleanProducts([
    { codigo: 'vendas', nome: 'Vendas / Pedidos', apelidos: 'vendas, pedidos, frente de caixa', indices: 'logs-vendas-*', repositorio: 'acme/vendas', dependencias: 'plataforma' },
    { codigo: 'plataforma', nome: 'Plataforma', apelidos: 'login, SSO', indices: 'logs-plataforma-*', repositorio: 'acme/plataforma' },
  ]),
};
const FERRAMENTAS_VENDAS = ['verificador-de-sql', 'comparar-extracoes'];
const EXOTICOS = /[\u00a0\u00ad\u2000-\u200f\u2014\u202a-\u202f\u205f\u2060-\u2069\u3000\ufeff]/;

function comPasta(fn: (pasta: string, root: string) => void) {
  const pasta = mkdtempSync(join(tmpdir(), 'agentops-suporte-'));
  try {
    fn(pasta, folderRoot(pasta));
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

test('time de suporte: o perfil da equipe gera skills, agentes e workflows válidos', () => {
  comPasta((pasta, root) => {
    const gravados = createSupportTeam(root, { motor: 'claude', perfil: VENDAS });
    for (const k of SUPPORT_SKILLS) {
      assert.ok(existsSync(join(root, 'skills', k.nome, 'SKILL.md')), k.nome);
      for (const rel of Object.keys(k.arquivos)) assert.ok(existsSync(join(root, 'skills', k.nome, rel)), `${k.nome}/${rel}`);
    }
    assert.ok(gravados.includes('skills/analise-de-chamado/metodo/stack-trace.md'));
    assert.ok(gravados.includes(`skills/${SUPPORT_PROFILE_SKILL}/perfil.yaml`));
    assert.equal(gravados.filter((c) => c.startsWith('agents/')).length, SUPPORT_TEAM('claude').length);
    assert.equal(gravados.filter((c) => c.startsWith('workflows/')).length, SUPPORT_WORKFLOWS.length);

    const cfg = readLibraries([pasta]);
    assert.deepEqual(cfg.problemas, [], 'tudo lido sem problemas');
    const nomesSkills = new Set(cfg.skills.map((k) => k.nome));
    for (const a of cfg.agents) {
      assert.ok(a.skills.includes(SUPPORT_PROFILE_SKILL), `${a.nome} carrega o perfil`);
      for (const s of a.skills) assert.ok(nomesSkills.has(s), `${a.nome}: skill ${s} existe`);
    }
    const analista = cfg.agents.find((a) => a.nome === 'analista-de-chamados')!;
    assert.equal(analista.casos, true);
    assert.equal(analista.logs?.modo, 'consulta');
    assert.deepEqual(cfg.agents.find((a) => a.nome === 'verificador-de-versao')!.navegador, { modo: 'leitura' });
    assert.deepEqual(cfg.agents.find((a) => a.nome === 'implementador-de-correcao')!.skills,
      ['correcao-de-bug', 'pull-request', 'versao-da-correcao', SUPPORT_PROFILE_SKILL]);
    assert.deepEqual(analista.skills.slice(-2), FERRAMENTAS_VENDAS, 'ferramentas só em quem usa');
    assert.ok(!cfg.agents.find((a) => a.nome === 'revisor-de-codigo')!.skills.some((s) => FERRAMENTAS_VENDAS.includes(s)));
    for (const w of cfg.workflows) assert.deepEqual(workflowProblems(w, scopedConfig(cfg, pasta).agents), [], w.nome);
    const pr = cfg.workflows.find((w) => w.nome === 'chamado-ate-pr')!;
    assert.equal(pr.passos.length, 11);
    assert.equal(pr.passos[9]!.agente, 'implementador-de-correcao');
    // As condições como o runner lê do YAML ("!= sim", "!= falharam"), não só os objetos em memória.
    const implementar = pr.passos[5]!.se!;
    assert.equal(evalCondition(implementar, { desfecho: 'bug', revisao: 'aprovada' }).ok, true, 'versão não verificada: implementa');
    assert.equal(evalCondition(implementar, { desfecho: 'bug', revisao: 'aprovada', correcao_existe: true }).ok, false);
    assert.equal(evalCondition(implementar, { desfecho: 'bug', revisao: 'devolver', correcao_existe: false }).ok, false);
    const abrirPr = pr.passos[9]!.se!;
    assert.equal(evalCondition(abrirPr, { implementado: true, testes: 'passaram' }).ok, true);
    assert.equal(evalCondition(abrirPr, { implementado: true, testes: 'falharam' }).ok, false);
    assert.equal(evalCondition(abrirPr, { implementado: true, testes: 'sem_testes', revisao_codigo: 'devolver' }).ok, false);

    const perfilMd = readFileSync(join(root, 'skills', SUPPORT_PROFILE_SKILL, 'SKILL.md'), 'utf8');
    assert.match(perfilMd, /^---\nname: perfil-da-equipe\ndescription: .*Vendas/);
    assert.match(perfilMd, /https:\/\/acme\.zendesk\.com/);
    assert.match(perfilMd, /AssemblyFileVersion\("<versão>"\)/);
    assert.match(perfilMd, /fix\/<issue>-<resumo>/);
    assert.match(perfilMd, /## Notas da equipe/);
    assert.doesNotMatch(perfilMd, EXOTICOS);
    assert.deepEqual(readSupportProfile(root), cleanProfile(VENDAS), 'o perfil.yaml volta igual');
  });
});

test('time de suporte: plano, perfil atualizado com as notas da equipe e substituição só do pedido', () => {
  comPasta((_pasta, root) => {
    const antes = supportTeamPlan(root, { motor: 'claude', perfil: VENDAS });
    assert.ok(antes.every((i) => i.estado === 'novo'));
    assert.equal(antes.length, SUPPORT_SKILLS.length + 1 + FERRAMENTAS_VENDAS.length + SUPPORT_TEAM('claude').length + SUPPORT_WORKFLOWS.length);
    assert.equal(antes.find((i) => i.nome === 'verificador-de-sql')!.nota, 'Ferramenta da equipe');
    createSupportTeam(root, { motor: 'claude', perfil: VENDAS });

    const depois = supportTeamPlan(root, { motor: 'claude', perfil: VENDAS });
    assert.equal(depois.find((i) => i.nome === SUPPORT_PROFILE_SKILL)!.estado, 'atualiza');
    assert.ok(depois.filter((i) => i.nome !== SUPPORT_PROFILE_SKILL).every((i) => i.estado === 'existe'));

    // A equipe edita as notas do perfil, um agente e um arquivo de apoio.
    const perfilMd = join(root, 'skills', SUPPORT_PROFILE_SKILL, 'SKILL.md');
    writeFileSync(perfilMd, readFileSync(perfilMd, 'utf8').replace(/## Notas da equipe\n[\s\S]*$/, '## Notas da equipe\n\nUse o verificador de SQL da equipe.\n'));
    const agente = join(root, 'agents', 'revisor-de-codigo.md');
    writeFileSync(agente, readFileSync(agente, 'utf8') + '\nRegra local.\n');
    const apoio = join(root, 'skills', 'analise-de-chamado', 'metodo', 'codigo.md');
    writeFileSync(apoio, 'editado pela equipe\n');

    const gravados = createSupportTeam(root, { motor: 'claude', perfil: { ...VENDAS, produto: 'Vendas Web' }, substituir: ['agente:revisor-de-codigo'] });
    assert.deepEqual(gravados.sort(), [
      'agents/revisor-de-codigo.md', `skills/${SUPPORT_PROFILE_SKILL}/SKILL.md`, `skills/${SUPPORT_PROFILE_SKILL}/perfil.yaml`,
    ].sort());
    const novo = readFileSync(perfilMd, 'utf8');
    assert.match(novo, /# Perfil da equipe: Vendas Web/);
    assert.match(novo, /## Notas da equipe\n\nUse o verificador de SQL da equipe\./);
    assert.doesNotMatch(readFileSync(agente, 'utf8'), /Regra local/);
    assert.equal(readFileSync(apoio, 'utf8'), 'editado pela equipe\n', 'apoio editado fica');

    createSupportTeam(root, { motor: 'claude', perfil: VENDAS, substituir: ['skill:analise-de-chamado'] });
    assert.notEqual(readFileSync(apoio, 'utf8'), 'editado pela equipe\n', 'substituir a skill regrava os arquivos de apoio');
  });
});

test('time de suporte: sem perfil, o perfil sai com marcadores para a equipe completar', () => {
  comPasta((_pasta, root) => {
    createSupportTeam(root, { motor: 'codex' });
    const texto = readFileSync(join(root, 'skills', SUPPORT_PROFILE_SKILL, 'SKILL.md'), 'utf8');
    assert.match(texto, /Sistema de chamados: <não informado>/);
    assert.match(readFileSync(join(root, 'agents', 'analista-de-chamados.md'), 'utf8'), /motor: codex/);
  });
});

test('chamado-ate-pr: implementa só bug revisado sem correção existente, mesmo com a verificação de versão pulada', () => {
  const wf = SUPPORT_WORKFLOWS.find((w) => w.nome === 'chamado-ate-pr')!;
  const passo = (agente: string, n = 1) => wf.passos.filter((p) => p.agente === agente)[n - 1]!;
  const implementar = passo('implementador-de-correcao', 1);
  assert.equal(evalCondition(implementar.se!, { desfecho: 'bug', revisao: 'aprovada' }).ok, true, 'versão não verificada: segue');
  assert.equal(evalCondition(implementar.se!, { desfecho: 'bug', revisao: 'ressalvas', correcao_existe: false }).ok, true);
  assert.equal(evalCondition(implementar.se!, { desfecho: 'bug', revisao: 'aprovada', correcao_existe: true }).ok, false, 'correção já existe');
  assert.equal(evalCondition(implementar.se!, { desfecho: 'bug', revisao: 'devolver' }).ok, false);
  assert.equal(evalCondition(implementar.se!, { desfecho: 'configuracao' }).ok, false);

  const abrirPr = passo('implementador-de-correcao', 3);
  assert.equal(evalCondition(abrirPr.se!, { implementado: true, testes: 'passaram', revisao_codigo: 'ressalvas' }).ok, true);
  assert.equal(evalCondition(abrirPr.se!, { implementado: true, testes: 'falharam', revisao_codigo: 'aprovada' }).ok, false);
  assert.equal(evalCondition(abrirPr.se!, { implementado: true, testes: 'passaram', revisao_codigo: 'devolver' }).ok, false);
  assert.equal(evalCondition(abrirPr.se!, { implementado: false }).ok, false);

  const parecer = wf.passos[wf.passos.length - 1]!;
  assert.equal(parecer.agente, 'redator-de-parecer');
  assert.equal(evalCondition(parecer.se!, { desfecho: 'bug', revisao: 'aprovada', implementado: false }).ok, true, 'não quis implementar: parecer');
  assert.equal(evalCondition(parecer.se!, { desfecho: 'bug', revisao: 'aprovada', implementado: true }).ok, false);
});

test('perfil da equipe: limpeza, campos visíveis, lacunas e notas', () => {
  const p = cleanProfile({ produto: '  Vendas\u200b ', banco: 'ORACLE', quadro: 'trello', plataforma: 'azure', extra: 'x', bases: 'a\r\nb  \n' });
  assert.equal(p.produto, 'Vendas');
  assert.equal(p.banco, 'oracle');
  assert.equal(p.quadro, 'github', 'opção inválida volta ao padrão');
  assert.equal(p.plataforma, 'azure');
  assert.equal(p.bases, 'a\nb');
  assert.equal((p as unknown as Record<string, unknown>).extra, undefined);
  assert.ok(!visibleFields(EMPTY_PROFILE).some((f) => f.chave === 'indice'), 'índice só com Kibana');
  assert.ok(visibleFields(VENDAS).some((f) => f.chave === 'indice'));
  assert.ok(profileGaps(EMPTY_PROFILE).length >= 3);
  assert.deepEqual(profileGaps(cleanProfile(VENDAS)), []);

  const skill = profileSkill(cleanProfile({ ...VENDAS, banco: 'postgres' }), 'Minhas notas.');
  assert.match(skill.conteudo, /PostgreSQL \(diferenças de sintaxe: `dialetos\.md`/);
  assert.equal(profileNotes(skill.conteudo), 'Minhas notas.');
  assert.equal(profileNotes('sem notas'), undefined);
});

test('ferramentas da equipe: scripts, guias e dados vão para a pasta; cada skill só no agente que a usa', () => {
  comPasta((pasta, root) => {
    const gravados = createSupportTeam(root, { motor: 'claude', perfil: VENDAS });
    for (const rel of [
      'skills/verificador-de-sql/verificar_sql.py', 'skills/verificador-de-sql/colunas_confirmadas.txt',
      'skills/verificador-de-sql/config.json', 'skills/comparar-extracoes/comparar.py',
    ]) assert.ok(gravados.includes(rel) && existsSync(join(root, rel)), rel);
    assert.ok(!gravados.some((g) => g.includes('__pycache__') || g.endsWith('.pyc')));
    assert.equal(readFileSync(join(root, 'skills', 'verificador-de-sql', '.gitignore'), 'utf8'), '__pycache__/\n*.pyc\n', 'cache do Python fora do Enviar');
    const cfg = readLibraries([pasta]);
    const sql = cfg.skills.find((k) => k.nome === 'verificador-de-sql')!;
    assert.equal(sql.descricao, SUPPORT_TOOLS.find((t) => t.id === 'verificador-de-sql')!.descricao);
    const perfilMd = readFileSync(join(root, 'skills', SUPPORT_PROFILE_SKILL, 'SKILL.md'), 'utf8');
    assert.match(perfilMd, /## Ferramentas da equipe\n[\s\S]*`verificador-de-sql` \(Verificador de SQL\)/);
    assert.doesNotMatch(perfilMd, /## Produtos/, 'sem catálogo, sem seção de produtos');
    assert.deepEqual(readSupportProfile(root)!.ferramentas, FERRAMENTAS_VENDAS);
  });
  assert.deepEqual(toolSkillsFor('analista-de-chamados', ['consultar-requisitos', 'comparar-extracoes']), ['comparar-extracoes', 'consultar-requisitos']);
  assert.deepEqual(toolSkillsFor('revisor-de-parecer', ['consultar-requisitos', 'comparar-extracoes']), ['consultar-requisitos']);
  assert.throws(() => loadSupportTools(join(tmpdir(), 'nao-existe-agentops'), ['verificador-de-sql']), /Verificador de SQL/);
  assert.deepEqual(loadSupportTools(SUPPORT_TOOLS_DIR, ['desconhecida']), [], 'id fora do catálogo é ignorado');
});

test('ferramentas da equipe: substituir a skill troca os scripts e deixa o que a equipe preencheu', () => {
  comPasta((_pasta, root) => {
    createSupportTeam(root, { motor: 'claude', perfil: VENDAS });
    const dir = join(root, 'skills', 'verificador-de-sql');
    const config = '{ "bases": { "principal": ["banco/scripts"] } }\n';
    writeFileSync(join(dir, 'config.json'), config);
    writeFileSync(join(dir, 'colunas_confirmadas.txt'), 'SITUACAO  # Pedido\n');
    writeFileSync(join(dir, 'verificar_sql.py'), '# versão antiga\n');
    createSupportTeam(root, { motor: 'claude', perfil: VENDAS, substituir: ['skill:verificador-de-sql'] });
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), config);
    assert.equal(readFileSync(join(dir, 'colunas_confirmadas.txt'), 'utf8'), 'SITUACAO  # Pedido\n');
    assert.notEqual(readFileSync(join(dir, 'verificar_sql.py'), 'utf8'), '# versão antiga\n');
  });
  for (const t of SUPPORT_TOOLS) for (const rel of t.daEquipe ?? []) assert.ok(existsSync(join(SUPPORT_TOOLS_DIR, t.id, rel)), `${t.id}/${rel}`);
});

test('perfis prontos: só convenções, sem endereço de ninguém, com ferramentas que existem', () => {
  assert.ok(SUPPORT_PRESETS.some((p) => p.id === DEFAULT_PRESET));
  assert.deepEqual(cleanProfile(preset(DEFAULT_PRESET)), cleanProfile(EMPTY_PROFILE));
  const ids = SUPPORT_TOOLS.map((t) => t.id);
  for (const p of SUPPORT_PRESETS) {
    assert.doesNotMatch(JSON.stringify(p), /https?:/, p.id);
    for (const f of p.perfil.ferramentas) assert.ok(ids.includes(f), `${p.id}: ${f}`);
    assert.ok(profileGaps(cleanProfile(p.perfil)).length > 0, `${p.id}: o assistente avisa o que falta`);
  }
});

test('ferramentas da equipe: agente que já existe só ganha a skill, sem perder as edições', () => {
  comPasta((_pasta, root) => {
    createSupportTeam(root, { motor: 'claude', perfil: { ...VENDAS, ferramentas: [] } });
    const analista = join(root, 'agents', 'analista-de-chamados.md');
    writeFileSync(analista, readFileSync(analista, 'utf8').replace(/modelo: .*\n/, '').replace(/\n$/, '\nRegra local da equipe.\n'));

    const comSql = { ...VENDAS, ferramentas: ['verificador-de-sql'] };
    const plano = supportTeamPlan(root, { motor: 'claude', perfil: comSql });
    const item = plano.find((i) => i.chave === 'agente:analista-de-chamados')!;
    assert.equal(item.estado, 'atualiza');
    assert.match(item.nota!, /Ganha a skill verificador-de-sql/);
    assert.equal(plano.find((i) => i.chave === 'agente:revisor-de-codigo')!.estado, 'existe');
    assert.equal(plano.find((i) => i.chave === 'skill:verificador-de-sql')!.estado, 'novo');

    const gravados = createSupportTeam(root, { motor: 'claude', perfil: comSql });
    assert.ok(gravados.includes('agents/analista-de-chamados.md'));
    assert.ok(!gravados.includes('agents/revisor-de-codigo.md'));
    const texto = readFileSync(analista, 'utf8');
    assert.match(texto, /Regra local da equipe\./, 'instruções editadas ficam');
    assert.match(texto, /skills: \[.*verificador-de-sql.*\]/);
    assert.match(texto, /casos: sim/, 'o resto do frontmatter fica');
    assert.equal(supportTeamPlan(root, { motor: 'claude', perfil: comSql }).find((i) => i.chave === 'agente:analista-de-chamados')!.estado, 'existe');
  });
});

test('ferramentas da equipe: uma ferramenta própria, fora do catálogo, sobrevive a uma atualização do time', () => {
  comPasta((pasta, root) => {
    createSupportTeam(root, { motor: 'claude', perfil: VENDAS });
    const skill = join(root, 'skills', 'ferramenta-da-casa', 'SKILL.md');
    mkdirSync(join(root, 'skills', 'ferramenta-da-casa'));
    writeFileSync(skill, '---\nname: ferramenta-da-casa\ndescription: Da equipe\n---\nUse.\n');
    const agente = join(root, 'agents', 'analista-de-chamados.md');
    writeFileSync(agente, readFileSync(agente, 'utf8').replace('verificador-de-sql', 'verificador-de-sql, ferramenta-da-casa'));
    const antes = readFileSync(agente, 'utf8');
    const perfil = { ...VENDAS, ferramentas: [...VENDAS.ferramentas, 'ferramenta-da-casa'] };
    createSupportTeam(root, { motor: 'claude', perfil });
    assert.ok(existsSync(skill));
    assert.equal(readFileSync(agente, 'utf8'), antes);
    assert.ok(readSupportProfile(root)!.ferramentas.includes('ferramenta-da-casa'));
    const analista = readLibraries([pasta]).agents.find((a) => a.nome === 'analista-de-chamados')!;
    assert.ok(analista.skills.includes('ferramenta-da-casa'));
  });
});

test('vários produtos: catálogo de produtos no perfil e em produtos.md, commit da equipe e ferramentas', () => {
  comPasta((pasta, root) => {
    createSupportTeam(root, { motor: 'claude', perfil: VARIOS });
    const dir = join(root, 'skills', SUPPORT_PROFILE_SKILL);
    const perfilMd = readFileSync(join(dir, 'SKILL.md'), 'utf8');
    assert.match(perfilMd, /## Produtos\nCatálogo com \d+ produto\(s\) em `produtos\.md`/);
    assert.match(perfilMd, /`validar-xml-api` \(Validar XML da API\)/);
    assert.match(perfilMd, /<tipo>\(<escopo>\)/, 'commit no padrão da equipe');
    const produtos = readFileSync(join(dir, 'produtos.md'), 'utf8');
    assert.match(produtos, /## Vendas \/ Pedidos \(`vendas`\)\n- Apelidos no chamado: .*frente de caixa/);
    assert.match(produtos, /Índices dos logs: `logs-vendas-/);
    assert.deepEqual(readSupportProfile(root), cleanProfile(VARIOS), 'o perfil.yaml volta igual, com os produtos');
    assert.ok(existsSync(join(root, 'skills', 'validar-xml-api', 'servicos', 'exemplo-pedidos', 'servico.wsdl')));
    assert.ok(existsSync(join(root, 'skills', 'consultar-requisitos', 'scripts', 'requisitos.py')));
    const cfg = readLibraries([pasta]);
    assert.deepEqual(cfg.problemas, []);
    assert.ok(cfg.agents.find((a) => a.nome === 'revisor-de-parecer')!.skills.includes('consultar-requisitos'));
    for (const w of cfg.workflows) assert.deepEqual(workflowProblems(w, scopedConfig(cfg, pasta).agents), [], w.nome);
    assert.deepEqual(profileGaps(cleanProfile(VARIOS)).filter((l) => l.startsWith('Produtos')), []);
  });
  const limpos = cleanProducts([{ codigo: ' Loja Web ', nome: 'Loja' }, { notas: 'só nota' }, 'x', { nome: 'Estoque', indices: 'log-*' }]);
  assert.deepEqual(limpos.map((p) => p.codigo), ['loja-web', '']);
  assert.equal(limpos[1]!.nome, 'Estoque');
  const p = cleanProfile({ ferramentas: ['verificador-de-sql', 'verificador-de-sql', '../fora', 7, 'Maiuscula'] });
  assert.deepEqual(p.ferramentas, ['verificador-de-sql']);
  assert.ok(profileGaps(cleanProfile({ produtos: [{ nome: 'Sem índice' }] })).some((l) => l.includes('Sem índice')));
});

test('ferramentas da equipe: modelos sem caracteres invisíveis, dados de cliente nem caminhos de outra máquina', () => {
  const texto: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else {
        assert.ok(!n.endsWith('.pyc'), `cache do Python em ${p}`);
        texto.push(`${p}\n${readFileSync(p, 'utf8')}`);
      }
    }
  };
  walk(SUPPORT_TOOLS_DIR);
  for (const t of SUPPORT_TOOLS) assert.ok(existsSync(join(SUPPORT_TOOLS_DIR, t.id, 'SKILL.md')), t.id);
  for (const lido of texto) {
    const nome = lido.slice(0, lido.indexOf('\n'));
    const arq = lido.slice(nome.length + 1);
    assert.doesNotMatch(arq, EXOTICOS, nome);
    assert.doesNotMatch(arq, /mcp__|\.claude[\\/]skills|(?<![A-Za-z])[A-Z]:\\\w|\/(home|Users)\/\w/, nome);
    if (nome.endsWith('.md')) assert.doesNotMatch(arq, /^---\n/, `${nome}: o frontmatter é gerado pelo AgentOps`);
  }
});

test('kit de suporte: textos sem caracteres invisíveis nem travessão', () => {
  assert.doesNotMatch(JSON.stringify(SUPPORT_SKILLS), EXOTICOS);
  assert.doesNotMatch(JSON.stringify(SUPPORT_PRESETS), EXOTICOS);
  assert.doesNotMatch(JSON.stringify(SUPPORT_TEAM('claude')), EXOTICOS);
  assert.doesNotMatch(JSON.stringify(SUPPORT_WORKFLOWS), EXOTICOS);
  assert.doesNotMatch(profileSkill(cleanProfile(VENDAS)).conteudo, EXOTICOS);
  const varios = profileSkill(cleanProfile(VARIOS));
  assert.doesNotMatch(varios.conteudo, EXOTICOS);
  assert.doesNotMatch(varios.arquivos['produtos.md']!, EXOTICOS);
});
