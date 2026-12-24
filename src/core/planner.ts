import { existsSync } from 'node:fs';
import { NOME_RE, parseWorkflow, readConfig, saveWorkflow, serializeWorkflow, workflowProblems, type Config, type Workflow } from './config.ts';
import type { Chat, Store } from './db.ts';
import { finalBlock } from './question.ts';

export interface Proposal {
  tipo: 'existente' | 'novo';
  workflow: Workflow;
  resumo: string;
}

/** Onde gravar um workflow novo: a configuração vista do projeto e a raiz de arquivos da pasta. */
export interface ProposalTarget {
  config: Config;
  /** Raiz onde fica workflows/ (a pasta de agentes ou o .agentops dela). */
  root: string;
  /** Pasta de agentes que o alvo da conversa passa a citar. */
  pasta?: string;
}

export function plannerInstructions(config: Config, repo?: string | string[]): string {
  const pastas = repo === undefined ? [] : Array.isArray(repo) ? repo : [repo];
  const agentes = config.agents.map(({ nome, titulo, motor }) => ({ nome, titulo, motor }));
  const workflows = config.workflows.map(({ nome, descricao, passos }) => ({ nome, descricao, passos }));
  return [
    'Você é o planejador do AgentOps. Inspecione o projeto atual somente em leitura.',
    pastas.length ? `Os agentes, skills e workflows ficam nestas pastas: ${pastas.join(', ')}.` : '',
    'Entenda a tarefa. Faça perguntas quando faltar contexto e recomende um workflow existente quando ele servir.',
    'Se nenhum servir, proponha um novo usando somente os agentes do catálogo. Se faltar um agente, diga qual é necessário.',
    'Quando houver uma proposta, termine a resposta com exatamente um bloco proposta contendo JSON.',
    'O resumo deve incluir a tarefa e o que foi decidido, pois os passos não verão esta conversa.',
    '```proposta',
    '{"tipo":"existente","workflow":"nome-do-workflow","resumo":"Pedido completo para executar"}',
    '```',
    'Para um workflow novo, use tipo "novo" e workflow {"nome":"novo-workflow","descricao":"O que ele faz","passos":[{"agente":"agente-do-catalogo","instrucao":"Tarefa deste passo","recebe":["pedido","anterior"]}]}.',
    'Os passos são executados em ordem. Use recebe com pedido, anterior ou respostas, conforme o contexto necessário. Campos opcionais de um passo incluem motor (claude ou codex, quando o passo deve usar outro motor que o do agente), modelo, esforco, respostas e se, no formato dos workflows da equipe.',
    'O app gravará e executará após confirmação. Não grave arquivos nem execute o workflow.',
    `Agentes: ${JSON.stringify(agentes)}`,
    `Workflows: ${JSON.stringify(workflows)}`,
  ].filter(Boolean).join('\n\n');
}

export function validateProposal(value: unknown, config: Config): Proposal {
  const p = value as Record<string, unknown> | null;
  if (!p || typeof p.resumo !== 'string' || !p.resumo.trim()) throw new Error('Informe um resumo da tarefa.');
  let workflow: Workflow;
  if (p.tipo === 'existente') {
    const existing = config.workflows.find((w) => w.nome === p.workflow);
    if (!existing) throw new Error('O workflow indicado não existe no catálogo.');
    workflow = existing;
  } else if (p.tipo === 'novo') {
    const raw = p.workflow as Record<string, unknown> | null;
    if (!raw || typeof raw.nome !== 'string' || !NOME_RE.test(raw.nome)) throw new Error('Informe um nome válido para o workflow.');
    if (config.workflows.some((w) => w.nome === raw.nome)) throw new Error(`Já existe um workflow "${raw.nome}".`);
    workflow = parseWorkflow(JSON.stringify(raw), `workflows/${raw.nome}.yaml`);
  } else throw new Error('Use o tipo "existente" ou "novo".');
  const problemas = workflowProblems(workflow, config.agents);
  if (problemas.length) throw new Error(problemas.join('\n'));
  return { tipo: p.tipo, workflow, resumo: p.resumo.trim() };
}

export function extractProposal(texto: string, config: Config): { texto: string; proposta?: Proposal } {
  const block = finalBlock(texto, 'proposta');
  if (!block) return { texto };
  return { texto: block.texto, proposta: validateProposal(JSON.parse(block.payload), config) };
}

export function confirmProposal(store: Store, pasta: string | ProposalTarget, chatId: string, mensagemId: string, resumo: string): Chat {
  const alvo: ProposalTarget = typeof pasta === 'string' ? { config: readConfig(pasta), root: pasta } : pasta;
  const chat = store.getChat(chatId);
  if (chat?.alvo.tipo !== 'planejar' || !chat.projetoId) throw new Error('Abra a proposta em uma conversa de projeto no modo Planejar.');
  const mensagem = store.listMessages(chatId).at(-1);
  if (mensagem?.id !== mensagemId || !mensagem.proposta) throw new Error('A proposta não está mais disponível.');
  if (!resumo.trim()) throw new Error('Descreva a tarefa antes de executar.');
  const projeto = store.getProject(chat.projetoId);
  if (!projeto || !existsSync(projeto.pasta)) throw new Error('A pasta do projeto não existe.');

  const cfg = alvo.config;
  const proposta = mensagem.proposta;
  const nome = proposta.workflow.nome;
  const yaml = serializeWorkflow(proposta.workflow);
  const workflow = proposta.tipo === 'novo'
    ? parseWorkflow(yaml, proposta.workflow.arquivo)
    : cfg.workflows.find((w) => w.nome === nome);
  if (!workflow) throw new Error('O workflow indicado não existe mais.');
  if (proposta.tipo === 'existente' && serializeWorkflow(workflow) !== yaml) {
    throw new Error('O workflow mudou desde a proposta. Peça ao planejador uma proposta atualizada.');
  }
  const problemas = workflowProblems(workflow, cfg.agents);
  if (problemas.length) throw new Error(problemas.join('\n'));
  if (proposta.tipo === 'novo') {
    if (cfg.workflows.some((w) => w.nome === nome)) throw new Error(`Já existe um workflow "${nome}".`);
    saveWorkflow(alvo.root, workflow);
  }
  const origem = proposta.tipo === 'novo' ? alvo.pasta : workflow.origem;
  return store.updateChat(chatId, { alvo: { tipo: 'workflow', nome, ...(origem ? { pasta: origem } : {}) }, modelo: undefined, esforco: undefined });
}
