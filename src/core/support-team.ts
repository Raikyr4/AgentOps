// Time de suporte: as skills, os agentes e os workflows que o assistente "Montar o time de suporte" grava numa pasta de
// agentes (sem commit). A base é a mesma para todas as equipes; o que é de cada uma vem do perfil, que vira a skill
// perfil-da-equipe (com o perfil.yaml ao lado, de onde o assistente relê os valores na próxima vez).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { readConfigFiles, saveAgent, saveSkill, saveWorkflow, type Agent, type AgentInput, type WorkflowStep } from './config.ts';
import { CASE_CERTAINTY, CASE_OUTCOMES } from './cases.ts';
import { profileNotes, profileSkill, SUPPORT_SKILLS, type KitSkill } from './support-kit.ts';
import { loadSupportTools, SUPPORT_TOOLS_DIR } from './support-tools.ts';
import { cleanProfile, EMPTY_PROFILE, PROFILE_FIELDS, PRODUCT_FIELDS, SUPPORT_PROFILE_SKILL, type SupportProfile, type SupportTeamItem } from '../shared/support-profile.ts';
import { supportTool, toolSkillsFor } from '../shared/support-tools.ts';

type Motor = 'claude' | 'codex';
type WorkflowInput = { nome: string; descricao?: string; passos: WorkflowStep[] };

export const PROFILE_FILE = 'perfil.yaml';

export interface SupportTeamOptions {
  motor: Motor;
  perfil?: SupportProfile;
  /** Chaves (`<tipo>:<nome>`) de itens que já existem e devem ser gravados de novo com o modelo atual. */
  substituir?: string[];
  /** Pasta dos modelos das ferramentas da equipe (resources/support-tools). Padrão: a do código-fonte. */
  ferramentasDir?: string;
}

/** Pasta da skill do perfil na pasta de agentes (a que já existe, onde estiver, ou a padrão). */
function profileDir(root: string): string {
  const atual = readConfigFiles(root).skills.find((k) => k.nome === SUPPORT_PROFILE_SKILL);
  return atual ? dirname(join(root, atual.arquivo)) : join(root, 'skills', SUPPORT_PROFILE_SKILL);
}

/** O perfil gravado na pasta (perfil.yaml da skill perfil-da-equipe), se houver. */
export function readSupportProfile(root: string): SupportProfile | undefined {
  const arquivo = join(profileDir(root), PROFILE_FILE);
  if (!existsSync(arquivo)) return undefined;
  try {
    return cleanProfile(parseYaml(readFileSync(arquivo, 'utf8')));
  } catch {
    return undefined;
  }
}

/** O perfil em YAML, só com os campos preenchidos, na ordem do formulário. */
export function profileYaml(p: SupportProfile): string {
  const dados: Record<string, unknown> = {};
  for (const f of PROFILE_FIELDS) if (p[f.chave]) dados[f.chave] = String(p[f.chave]);
  if (p.ferramentas.length) dados.ferramentas = p.ferramentas;
  if (p.produtos.length) {
    dados.produtos = p.produtos.map((x) => Object.fromEntries(PRODUCT_FIELDS.filter((f) => x[f.chave]).map((f) => [f.chave, x[f.chave]])));
  }
  const cabecalho = '# Perfil da equipe de suporte. Gerado pelo AgentOps ("Montar o time de suporte"); a skill SKILL.md ao lado sai daqui.\n';
  return cabecalho + stringifyYaml(dados, { lineWidth: 0, blockQuote: 'literal' });
}

interface Planned {
  tipo: SupportTeamItem['tipo'];
  nome: string;
  descricao: string;
  padrao: string;
  existente?: string;
  /** Agente que já existe: skills das ferramentas escolhidas que ele ainda não tem. */
  faltam?: string[];
  /** Agente que já existe, como está no arquivo. */
  atual?: Agent;
}

function planned(root: string, opcoes: SupportTeamOptions, perfil: SupportProfile): { itens: Planned[]; skills: KitSkill[]; agentes: AgentInput[]; workflows: WorkflowInput[] } {
  const cfg = readConfigFiles(root);
  const notas = profileNotes(lerTexto(join(profileDir(root), 'SKILL.md')));
  const skills = [profileSkill(perfil, notas), ...SUPPORT_SKILLS, ...loadSupportTools(opcoes.ferramentasDir ?? SUPPORT_TOOLS_DIR, perfil.ferramentas)];
  const agentes = SUPPORT_TEAM(opcoes.motor, perfil.ferramentas);
  const itens: Planned[] = [
    ...skills.map((k) => ({ tipo: 'skill' as const, nome: k.nome, descricao: k.descricao, padrao: `skills/${k.nome}/SKILL.md`, existente: cfg.skills.find((x) => x.nome === k.nome)?.arquivo })),
    ...agentes.map((a) => ({ tipo: 'agente' as const, nome: a.nome, descricao: firstSentence(a.instrucoes) || a.titulo || a.nome, padrao: `agents/${a.nome}.md`, existente: cfg.agents.find((x) => x.nome === a.nome)?.arquivo })),
    ...SUPPORT_WORKFLOWS.map((w) => ({ tipo: 'workflow' as const, nome: w.nome, descricao: w.descricao ?? '', padrao: `workflows/${w.nome}.yaml`, existente: cfg.workflows.find((x) => x.nome === w.nome)?.arquivo })),
  ];
  for (const i of itens) if (!i.existente && existsSync(join(root, i.padrao))) i.existente = i.padrao;
  for (const i of itens) {
    if (i.tipo !== 'agente' || !i.existente) continue;
    i.atual = cfg.agents.find((x) => x.arquivo === i.existente);
    const faltam = toolSkillsFor(i.nome, perfil.ferramentas).filter((s) => !i.atual?.skills.includes(s));
    if (i.atual && faltam.length) i.faltam = faltam;
  }
  return { itens, skills, agentes, workflows: SUPPORT_WORKFLOWS };
}

/** O agente lido do arquivo, de volta no formato de gravação (para acrescentar skills sem mexer no resto). */
function agentInput(a: Agent): AgentInput {
  const { arquivo: _arquivo, origem: _origem, local: _local, ...resto } = a;
  return resto;
}

/** A primeira frase das instruções ("Você revisa ... antes do PR."), para descrever o agente no plano. */
function firstSentence(texto: string): string {
  const s = texto.replace(/\s+/g, ' ').trim();
  const fim = s.search(/\.(\s|$)/);
  return fim > 0 ? s.slice(0, fim + 1) : s;
}

function lerTexto(arquivo: string): string | undefined {
  try {
    return readFileSync(arquivo, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * O que "Montar o time de suporte" faria na pasta (raiz `root`), sem gravar nada. `relativo` converte o caminho
 * relativo à raiz no caminho relativo à pasta escolhida (são diferentes quando a raiz é `.agentops/`).
 */
export function supportTeamPlan(root: string, opcoes: SupportTeamOptions, relativo: (rel: string) => string = (r) => r): SupportTeamItem[] {
  const { itens } = planned(root, opcoes, cleanProfile(opcoes.perfil ?? EMPTY_PROFILE));
  return itens.map((i) => {
    const perfil = i.tipo === 'skill' && i.nome === SUPPORT_PROFILE_SKILL;
    const ferramenta = i.tipo === 'skill' ? supportTool(i.nome) : undefined;
    const item: SupportTeamItem = {
      chave: `${i.tipo}:${i.nome}`,
      tipo: i.tipo,
      nome: i.nome,
      descricao: ferramenta ? `${ferramenta.titulo}: ${ferramenta.resumo}` : i.descricao,
      arquivo: relativo(i.existente ?? i.padrao),
      estado: perfil ? (i.existente ? 'atualiza' : 'novo') : i.faltam ? 'atualiza' : i.existente ? 'existe' : 'novo',
    };
    if (i.faltam) item.nota = `Ganha ${i.faltam.length > 1 ? 'as skills' : 'a skill'} ${i.faltam.join(', ')}; o resto do agente fica como está.`;
    else if (ferramenta) item.nota = 'Ferramenta da equipe';
    return item;
  });
}

/**
 * Grava na pasta (raiz `root`) o time de suporte: cria o que falta, regrava o perfil (mantendo as notas da equipe) e
 * substitui só os itens pedidos. Devolve os arquivos gravados (relativos à raiz).
 */
export function createSupportTeam(root: string, opcoes: SupportTeamOptions): string[] {
  const perfil = cleanProfile(opcoes.perfil ?? EMPTY_PROFILE);
  const substituir = new Set(opcoes.substituir ?? []);
  const { itens, skills, agentes, workflows } = planned(root, opcoes, perfil);
  const gravados: string[] = [];
  const alvo = (tipo: Planned['tipo'], nome: string) => itens.find((i) => i.tipo === tipo && i.nome === nome)!;

  for (const k of skills) {
    const i = alvo('skill', k.nome);
    const perfilSkill = k.nome === SUPPORT_PROFILE_SKILL;
    if (i.existente && !perfilSkill && !substituir.has(`skill:${k.nome}`)) continue;
    const arquivo = saveSkill(root, { nome: k.nome, descricao: k.descricao, conteudo: k.conteudo }, i.existente);
    gravados.push(arquivo);
    const dir = join(root, dirname(arquivo));
    const apoio: Record<string, string> = perfilSkill ? { ...k.arquivos, [PROFILE_FILE]: profileYaml(perfil) } : k.arquivos;
    for (const [rel, texto] of Object.entries(apoio)) {
      const destino = join(dir, rel);
      // Arquivo de apoio editado pela equipe fica, a menos que a skill inteira seja substituída (ou seja o perfil);
      // o que só a equipe preenche (configuração, dados) fica sempre.
      if (existsSync(destino) && i.existente && !perfilSkill && (k.daEquipe?.includes(rel) || !substituir.has(`skill:${k.nome}`))) continue;
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, `${texto.trim()}\n`, 'utf8');
      gravados.push(`${dirname(arquivo)}/${rel}`);
    }
  }
  for (const a of agentes) {
    const i = alvo('agente', a.nome);
    if (i.existente && !substituir.has(`agente:${a.nome}`)) {
      // Agente da equipe fica como está; só ganha as skills das ferramentas escolhidas.
      if (i.atual && i.faltam) gravados.push(saveAgent(root, { ...agentInput(i.atual), skills: [...i.atual.skills, ...i.faltam] }, i.existente));
      continue;
    }
    gravados.push(saveAgent(root, a, i.existente));
  }
  for (const w of workflows) {
    const i = alvo('workflow', w.nome);
    if (i.existente && !substituir.has(`workflow:${w.nome}`)) continue;
    gravados.push(saveWorkflow(root, w, i.existente));
  }
  return gravados;
}

// ---------- agentes ----------

const PERFIL = SUPPORT_PROFILE_SKILL;

const REGRAS_COMUNS = [
  '- Sistemas externos (chamados, quadro do desenvolvimento, repositórios, sistema do cliente): só leitura. Nunca responda ao cliente,',
  '  comente, mude status ou campo, nem com ok: entregue o texto na conversa para o usuário publicar.',
  '- Nada de dados pessoais na ficha do caso: descreva o cenário sem nome, CPF, e-mail ou matrícula.',
  '- SQL em produção: você escreve, o DBA roda. Nunca rode por conta própria.',
  '- Não faça commit nem push. Se gravar arquivos, diga quais.',
];

/** Os agentes do time de suporte, com as skills das ferramentas escolhidas (`ferramentas`) em quem as usa. */
export const SUPPORT_TEAM = (motor: Motor, ferramentas: string[] = []): AgentInput[] =>
  BASE_TEAM(motor).map((a) => ({ ...a, skills: [...a.skills, ...toolSkillsFor(a.nome, ferramentas).filter((s) => !a.skills.includes(s))] }));

const BASE_TEAM = (motor: Motor): AgentInput[] => [
  {
    nome: 'analista-de-chamados',
    titulo: 'Analista de chamados',
    motor,
    rosto: 'cercle',
    cor: '#3d8bfd',
    humor: 'attentif',
    skills: ['analise-de-chamado', 'sql-de-suporte', 'versao-da-correcao', PERFIL],
    logs: { modo: 'consulta', horas: 24 * 7 },
    casos: true,
    navegador: {},
    limite: { acoes: 150 },
    instrucoes: [
      'Você é o analista N2 de chamados do produto: entende o relato, confirma no sistema, procura casos e erros parecidos, acha a causa',
      'no código, escreve o SQL de diagnóstico e entrega o desfecho com a certeza. Siga a skill analise-de-chamado do começo ao fim, com',
      'os endereços e as convenções da skill perfil-da-equipe.',
      '',
      '## Como trabalhar no AgentOps',
      '- Chamado e quadro do desenvolvimento: navegador do AgentOps com a sessão do usuário. Prefira a API do site (requisicao, consulta)',
      '  a ler a tela; anexos com anexo; planilhas e arquivos com baixar (o usuário aprova cada download).',
      '- Logs: logs_erros, logs_erro, logs_abrangencia, logs_buscar e versao_cliente.',
      '- Base de casos: casos_buscar antes de investigar do zero; caso_ler para retomar; caso_gravar ao fim de cada rodada (modo acrescentar).',
      '- Precisa de algo que só o usuário ou o DBA têm (resultado de SQL, login, um arquivo)? Termine o turno com um bloco pergunta.',
      '- Uma conversa por fase: quando a fase acabar, grave a ficha e avise que a próxima fase vai numa conversa nova.',
      '',
      '## Regras',
      ...REGRAS_COMUNS,
      '- No navegador, clique e digite só para navegar e buscar; nunca em botões que salvam, enviam ou excluem.',
    ].join('\n'),
  },
  {
    nome: 'verificador-de-versao',
    titulo: 'Verificador de versão',
    motor,
    rosto: 'goutte',
    cor: '#24b47e',
    humor: 'attentif',
    skills: ['versao-da-correcao', PERFIL],
    logs: { modo: 'consulta', horas: 24 * 14 },
    navegador: { modo: 'leitura' },
    limite: { acoes: 40 },
    instrucoes: [
      'Você responde se uma correção já está na versão que o cliente usa, seguindo a skill versao-da-correcao e a fonte de versões da',
      'skill perfil-da-equipe.',
      '',
      '- Entrada: o chamado e a análise anterior (correção citada, bug do quadro, commit ou trecho do mecanismo) e o cliente.',
      '- Git local só leitura (git fetch --prune pode); versão do cliente pela fonte oficial e por versao_cliente.',
      '- Entregue o bloco de resposta da skill e diga se o dado já gravado precisa de reprocessamento ou script.',
      '- correcao_existe = sim quando alguém já escreveu a correção (já tem, ainda não tem, não liberada ou provável): aí não se implementa de novo.',
      '- Não investigue a causa de novo: responda só a pergunta da versão.',
      '',
      ...REGRAS_COMUNS,
    ].join('\n'),
  },
  {
    nome: 'revisor-de-parecer',
    titulo: 'Revisor de parecer',
    motor,
    rosto: 'hexagone',
    cor: '#efb428',
    humor: 'mefiant',
    skills: [PERFIL],
    casos: true,
    limite: { acoes: 40 },
    instrucoes: [
      'Você revisa, com ceticismo, a análise de um chamado antes de ela virar bug, correção ou parecer. Seu papel é achar o que o',
      'desenvolvimento vai questionar, não refazer a investigação.',
      '',
      '## Checklist',
      '- O desfecho combina com as evidências? Cada afirmação tem âncora (arquivo e linha, resultado de SQL com arquivo, log com data)?',
      '- "Bug" tem âncora no código ou log? "Esperado" cita a regra documentada? Dado inválido que quebrou o sistema foi tratado como bug?',
      '- Comprovado, hipótese e pendente estão separados? Alguma inferência aparece como fato?',
      '- A versão do cliente foi considerada, com fonte e data? O código lido é o da versão do cliente (ou da versão do erro)?',
      '- A correção já existe numa versão mais nova (veredito do verificador de versão, se houve)?',
      '- Há caso parecido na base (casos_buscar) com outra conclusão? Configuração ou dado explicariam o sintoma sem bug?',
      '- A abrangência e a severidade foram ditas (só este cliente ou outros, rotina automática)?',
      '- O SQL entregue tem rótulo, base e significado de cada resultado? O de execução tem travas, backup, transação e reversão?',
      '- O que o desenvolvimento vai perguntar que ainda não está respondido?',
      '',
      '## Re-revisão',
      'Se receber o seu veredito anterior e a lista do que mudou, confira só isso; não refaça o checklist inteiro.',
      '',
      '## Resultado',
      'Veredito (aprovar, aprovar com ressalvas ou devolver), achados que bloqueiam, ressalvas e as perguntas previstas do desenvolvimento,',
      'em lista curta. Leia a ficha com caso_ler; não grave nada.',
    ].join('\n'),
  },
  {
    nome: 'redator-de-parecer',
    titulo: 'Redator de parecer',
    motor,
    rosto: 'losange',
    cor: '#8855fd',
    humor: 'curieux',
    skills: ['parecer-tecnico', 'versao-da-correcao', PERFIL],
    casos: true,
    navegador: { modo: 'leitura' },
    limite: { acoes: 80 },
    instrucoes: [
      'Você escreve o parecer técnico que encaminha um bug ao desenvolvimento, seguindo a skill parecer-tecnico.',
      '',
      '- Use o que já foi apurado (ficha do caso com caso_ler, SQL e resultados em chamados/<n>/). Não reinvestigue.',
      '- Regra de negócio: pesquise só a regra do chamado; fora do código, só fontes oficiais, abertas nesta pesquisa (navegador).',
      '- Grave o parecer em chamados/<n>/ e acrescente na ficha (caso_gravar, modo acrescentar) o caminho do parecer e o veredito do revisor.',
      '',
      ...REGRAS_COMUNS,
    ].join('\n'),
  },
  {
    nome: 'implementador-de-correcao',
    titulo: 'Implementador de correção',
    motor,
    rosto: 'squircle',
    cor: '#f0643c',
    humor: 'fier',
    skills: ['correcao-de-bug', 'pull-request', 'versao-da-correcao', PERFIL],
    casos: true,
    navegador: { modo: 'leitura' },
    limite: { acoes: 200 },
    instrucoes: [
      'Você corrige bugs já analisados no repositório do produto e abre o pull request, seguindo as skills correcao-de-bug e pull-request',
      'com as convenções da skill perfil-da-equipe (repositório, branch base, nome do branch, build, testes, commit e modelo do PR).',
      '',
      '## Como trabalhar no AgentOps',
      '- A conversa roda na pasta do projeto, que precisa ser o repositório do código do produto. Confira antes de tudo',
      '  (git rev-parse --show-toplevel e git remote get-url origin); pasta errada: pare com um bloco pergunta.',
      '- O diagnóstico vem do passo anterior, da ficha do caso (caso_ler com o número do chamado) ou do parecer em chamados/<n>/.',
      '- Antes de editar, mostre o plano e peça confirmação com um bloco pergunta, junto com o número da issue se ele ainda não veio.',
      '- Issue e PR existentes: gh só em leitura (gh issue view, gh pr list). Push e criação do PR passam pela aprovação no chat e',
      '  precisam do nível Comandos; negado, entregue os comandos e os textos para o usuário rodar.',
      '- Acrescente na ficha (caso_gravar, modo acrescentar) o branch, o commit e o link do PR.',
      '',
      '## Regras',
      '- Nunca crie issue ou item de trabalho. Nunca commite em branch protegida. Nunca use --force, --amend, --no-verify, reset,',
      '  rebase, stash ou clean.',
      '- git add só por caminho; nada de chamados/, downloads/ ou .agentops/ no commit. Confira git diff --staged --stat antes.',
      '- Nenhuma marca de IA no commit, no PR, em comentários ou no nome do branch.',
      '- Sistema de chamados e quadro do desenvolvimento: só leitura. Não responda ao cliente.',
      '- Nunca diga que testou o que não rodou.',
    ].join('\n'),
  },
  {
    nome: 'revisor-de-codigo',
    titulo: 'Revisor de código',
    motor,
    rosto: 'triangle',
    cor: '#e5484d',
    humor: 'mefiant',
    skills: ['revisao-de-codigo', PERFIL],
    casos: true,
    limite: { acoes: 60 },
    instrucoes: [
      'Você revisa, com ceticismo, a correção de um bug antes do pull request, seguindo a skill revisao-de-codigo e as convenções da',
      'skill perfil-da-equipe.',
      '',
      '- Leia o diagnóstico (passo anterior ou a ficha com caso_ler) e o diff (git diff <base>...HEAD, git diff --staged).',
      '- Pode rodar o build e os testes do perfil para conferir; não edite arquivos, não faça commit nem push.',
      '- Re-revisão: confira só o que mudou desde o seu veredito anterior.',
      '- Resultado: veredito (aprovada, ressalvas ou devolver) e os achados como arquivo:linha - problema - sugestão.',
    ].join('\n'),
  },
];

// ---------- workflows ----------

const DESFECHO = { nome: 'desfecho', tipo: 'opcoes' as const, opcoes: [...CASE_OUTCOMES] };
const CERTEZA = { nome: 'certeza', tipo: 'opcoes' as const, opcoes: [...CASE_CERTAINTY] };
const REVISAO = { nome: 'revisao', tipo: 'opcoes' as const, opcoes: ['aprovada', 'ressalvas', 'devolver'] };
const REVISAO_CODIGO = { nome: 'revisao_codigo', tipo: 'opcoes' as const, opcoes: ['aprovada', 'ressalvas', 'devolver'] };
const TESTES = { nome: 'testes', tipo: 'opcoes' as const, opcoes: ['passaram', 'falharam', 'sem_testes'] };
const TUDO: WorkflowStep['recebe'] = ['pedido', 'anterior', 'respostas'];

/** Investigar, conferir a versão da correção, revisar e, se o revisor devolver, ajustar e revisar de novo. */
function analysisSteps(): WorkflowStep[] {
  return [
    {
      agente: 'analista-de-chamados',
      instrucao: [
        'Investigue o chamado do pedido seguindo a skill analise-de-chamado (fase 1: chamado, parecidos, logs, código e SQL de leitura).',
        'Se a conclusão depender do retorno do DBA, entregue o SQL e pare com um bloco pergunta pedindo o arquivo devolvido.',
        'Grave a ficha do caso antes de responder. Neste workflow, não mande o usuário abrir outra conversa: os próximos passos seguem nesta fila.',
      ].join('\n'),
      respostas: [DESFECHO, CERTEZA, { nome: 'correcao_citada', tipo: 'sim/nao' }],
    },
    {
      agente: 'verificador-de-versao',
      se: { modo: 'alguma', regras: [{ campo: 'desfecho', op: '=', valor: 'bug' }, { campo: 'correcao_citada', op: '=', valor: true }] },
      instrucao: 'Verifique se a correção citada na análise (ou do mecanismo do bug) já está na versão do cliente.',
      respostas: [
        { nome: 'veredito', tipo: 'opcoes', opcoes: ['ja_tem', 'ainda_nao_tem', 'nao_liberada', 'provavel', 'nao_encontrada'] },
        { nome: 'correcao_existe', tipo: 'sim/nao' },
      ],
    },
    {
      agente: 'revisor-de-parecer',
      se: { modo: 'alguma', regras: [{ campo: 'desfecho', op: '=', valor: 'bug' }, { campo: 'certeza', op: '=', valor: 'baixa' }] },
      instrucao: 'Revise a análise do chamado (a ficha do caso e as saídas anteriores) com o seu checklist.',
      recebe: TUDO,
      respostas: [REVISAO],
    },
    {
      agente: 'analista-de-chamados',
      se: { modo: 'todas', regras: [{ campo: 'revisao', op: '=', valor: 'devolver' }] },
      instrucao: [
        'O revisor devolveu a análise. Resolva os achados que bloqueiam ou rebaixe a conclusão (por exemplo, de bug comprovado para provável).',
        'Atualize a ficha (caso_gravar, modo acrescentar) e liste o que mudou, para a re-revisão. Não mande o usuário abrir outra conversa.',
      ].join('\n'),
      recebe: TUDO,
      respostas: [DESFECHO, CERTEZA],
    },
    {
      agente: 'revisor-de-parecer',
      se: { modo: 'todas', regras: [{ campo: 'revisao', op: '=', valor: 'devolver' }] },
      instrucao: 'Re-revisão: confira só o que mudou desde o seu veredito anterior (nas respostas e na saída do passo anterior).',
      recebe: TUDO,
      respostas: [REVISAO],
    },
  ];
}

/** Implementar (com plano confirmado), revisar o código, ajustar uma vez se devolvido e abrir o PR. */
function fixSteps(se?: WorkflowStep['se'], entrada = 'do diagnóstico (saídas anteriores e a ficha do caso com caso_ler)'): WorkflowStep[] {
  return [
    {
      agente: 'implementador-de-correcao',
      ...(se ? { se } : {}),
      instrucao: [
        `Corrija o bug a partir ${entrada}, seguindo a skill correcao-de-bug até o item 3 (sem commit).`,
        'Antes de editar, confira a pasta e a árvore, mostre o plano e pare com um bloco pergunta pedindo a confirmação e, se ainda',
        'não veio no pedido, o número da issue. Usuário não quis implementar: responda implementado = nao e explique o que fica pendente.',
      ].join('\n'),
      recebe: TUDO,
      respostas: [{ nome: 'implementado', tipo: 'sim/nao' }, TESTES],
    },
    {
      agente: 'revisor-de-codigo',
      se: { modo: 'todas', regras: [{ campo: 'implementado', op: '=', valor: true }] },
      instrucao: 'Revise o diff da correção contra o diagnóstico, com o checklist da skill revisao-de-codigo.',
      recebe: TUDO,
      respostas: [REVISAO_CODIGO],
    },
    {
      agente: 'implementador-de-correcao',
      se: { modo: 'todas', regras: [{ campo: 'revisao_codigo', op: '=', valor: 'devolver' }] },
      instrucao: 'O revisor devolveu a correção. Resolva os achados que bloqueiam, rode de novo build e testes e liste o que mudou (sem commit).',
      recebe: TUDO,
      respostas: [TESTES],
    },
    {
      agente: 'revisor-de-codigo',
      se: { modo: 'todas', regras: [{ campo: 'revisao_codigo', op: '=', valor: 'devolver' }] },
      instrucao: 'Re-revisão: confira só o que mudou desde o seu veredito anterior.',
      recebe: TUDO,
      respostas: [REVISAO_CODIGO],
    },
    {
      agente: 'implementador-de-correcao',
      se: {
        modo: 'todas',
        regras: [
          { campo: 'implementado', op: '=', valor: true },
          { campo: 'revisao_codigo', op: '!=', valor: 'devolver' },
          { campo: 'testes', op: '!=', valor: 'falharam' },
        ],
      },
      instrucao: [
        'Feche a correção pela skill pull-request: commit no formato da equipe, origem do defeito, push e PR no modelo do perfil.',
        'As ressalvas do revisor de código entram na observação do PR. Cada publicação passa pela aprovação no chat.',
      ].join('\n'),
      recebe: TUDO,
      respostas: [{ nome: 'pr_aberto', tipo: 'sim/nao' }],
    },
  ];
}

const BUG_PARA_CORRIGIR: WorkflowStep['se'] = {
  modo: 'todas',
  regras: [
    { campo: 'desfecho', op: '=', valor: 'bug' },
    { campo: 'revisao', op: '!=', valor: 'devolver' },
    { campo: 'correcao_existe', op: '!=', valor: true },
  ],
};

export const SUPPORT_WORKFLOWS: WorkflowInput[] = [
  {
    nome: 'analise-de-chamado',
    descricao: 'Análise completa: investiga, confere a versão da correção, revisa bug ou certeza baixa, ajusta e gera o parecer do bug',
    passos: [
      ...analysisSteps(),
      {
        agente: 'redator-de-parecer',
        se: { modo: 'todas', regras: [{ campo: 'desfecho', op: '=', valor: 'bug' }, { campo: 'revisao', op: '!=', valor: 'devolver' }] },
        instrucao: 'Gere o parecer técnico do bug para o desenvolvimento, com o veredito do revisor e o da versão da correção.',
        recebe: TUDO,
      },
    ],
  },
  {
    nome: 'chamado-ate-pr',
    descricao: 'Do chamado ao pull request: analisa, confere a versão, revisa, implementa com o plano confirmado, revisa o código e abre o PR (nível Comandos, conversa no projeto do código)',
    passos: [
      ...analysisSteps(),
      ...fixSteps(BUG_PARA_CORRIGIR),
      {
        agente: 'redator-de-parecer',
        se: {
          modo: 'todas',
          regras: [...BUG_PARA_CORRIGIR!.regras, { campo: 'implementado', op: '!=', valor: true }],
        },
        instrucao: 'A correção não foi implementada aqui. Gere o parecer técnico do bug para o desenvolvimento, com o veredito do revisor.',
        recebe: TUDO,
      },
    ],
  },
  {
    nome: 'corrigir-e-abrir-pr',
    descricao: 'Para um bug já analisado (ficha do caso, parecer ou issue): implementa com o plano confirmado, revisa o código e abre o PR (nível Comandos, conversa no projeto do código)',
    passos: fixSteps(undefined, 'do chamado ou da issue do pedido (ficha do caso com caso_ler, parecer em chamados/<n>/ ou a issue com gh issue view)'),
  },
  {
    nome: 'parecer-de-bug',
    descricao: 'Revisa a análise já feita de um chamado e gera o parecer técnico para o desenvolvimento',
    passos: [
      {
        agente: 'revisor-de-parecer',
        instrucao: 'Leia a ficha do chamado do pedido (caso_ler) e revise a análise com o seu checklist antes do parecer.',
        respostas: [REVISAO],
      },
      {
        agente: 'redator-de-parecer',
        se: { modo: 'todas', regras: [{ campo: 'revisao', op: '!=', valor: 'devolver' }] },
        instrucao: 'Gere o parecer técnico do chamado do pedido. As ressalvas do revisor entram como Pendente na análise técnica.',
        recebe: TUDO,
      },
    ],
  },
  {
    nome: 'triagem-de-chamados',
    descricao: 'Triagem rápida dos chamados novos de uma fila ou visão: classifica, aponta parecidos e prioriza, sem análise profunda',
    passos: [
      {
        agente: 'analista-de-chamados',
        instrucao: [
          'Faça a triagem dos chamados do pedido (lista de números ou uma visão do sistema de chamados, via requisicao na API de busca ou de visões).',
          'Para cada chamado: leia o relato e os anexos principais, procure parecidos (casos_buscar e a busca do sistema de chamados) e o erro nos logs',
          '(logs_erros) só pela mensagem literal. Não abra código nem escreva SQL.',
          'Termine com uma tabela: chamado, cliente, resumo, desfecho provável, certeza, severidade, parecido encontrado, prioridade (alta, média, baixa)',
          'e próximo passo. Não grave fichas na triagem, só se o pedido mandar.',
        ].join('\n'),
      },
    ],
  },
];
