// Execução das conversas: agente direto, modo direto (só o motor) e workflow sequencial.
//
// Regras (CLAUDE.md, "Regras de execução"):
// - Workflow: modelo = override do passo, senão o do agente. Sequencial: cada passo recebe o
//   a própria instrução + o que ele recebe (padrão: pedido original e saída do passo anterior). Um
//   passo pode pedir respostas estruturadas e rodar só se as regras sobre elas derem verdadeiro;
//   passo com condição falsa é pulado. Sem desvios nem laços.
// - Agente direto no chat: modelo selecionado no chat; o agente entra com instruções e skills.
// - Esforço segue a mesma prioridade (passo/chat, senão o do agente).
// - Os agentes rodam na pasta do projeto do chat.

import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { extractQuestion, QUESTION_INSTRUCTION } from './question.ts';
import { confirmProposal, extractProposal, plannerInstructions, type Proposal, type ProposalTarget } from './planner.ts';
import { workflowProblems, type Agent, type Config, type Skill } from './config.ts';
import { folderRoot, scopedConfig } from './library.ts';
import { answersInstruction, describeCondition, evalCondition, extractAnswers, formatValue, RECEBE_PADRAO, type AnswerField, type Recebe, type Vars } from './workflow.ts';
import type { AgentExtras, Chat, Message, MessageUsage, Pause, Store, TaskItem, ToolUse } from './db.ts';
import type { FileChange, Snapshot } from './changes.ts';
import { minPermission, type EngineEvent, type EngineName, type McpServerSpec, type PermissionDenial, type PermissionLevel, type RunOptions, type SubagentActivity, type Usage } from '../engine/types.ts';
import type { AgentBrowser } from '../shared/browser.ts';
import type { AskQuestion } from '../engine/types.ts';
import { leadingSkill, type BridgeInput, type SkillBridge } from './skill-bridge.ts';

/** Para o chat transformar o que o agente cita em link clicável. */
export const FILES_INSTRUCTION = [
  'Quando citar ou entregar um arquivo (relatório, planilha, imagem, página), escreva o caminho completo em um link markdown,',
  'por exemplo [relatorio.xlsx](C:/pasta/relatorio.xlsx), ou em `código`. O usuário abre o arquivo com um clique.',
  'Para links web, use o endereço completo (https://...). Arquivos anexados pelo usuário vêm listados no fim da mensagem, em "Arquivos anexados".',
].join(' ');

export type RunTurn = (opts: RunOptions) => AsyncIterable<EngineEvent>;

export type RunEvent =
  | { tipo: 'inicio'; chatId: string; autor: string; motor?: EngineName; modelo?: string; esforco?: string; permissao?: PermissionLevel; passo?: number; totalPassos?: number; workflow?: string }
  | { tipo: 'texto'; chatId: string; texto: string }
  /** `indice`: posição na lista de ações do turno (uma ação já listada pode ser atualizada, ex.: ganha o detalhe). */
  | { tipo: 'ferramenta'; chatId: string; ferramenta: ToolUse; indice: number }
  | { tipo: 'subagente'; chatId: string; atividade: SubagentActivity; indice: number }
  /** A lista de tarefas do agente mudou (vem inteira a cada atualização). */
  | { tipo: 'tarefas'; chatId: string; tarefas: TaskItem[] }
  /** O que o AgentOps está fazendo antes do CLI responder ("Escolhendo a conta…"). Texto vazio limpa. */
  | { tipo: 'status'; chatId: string; texto: string }
  /** Conta em que o turno roda (`dir` vazio = login padrão da máquina). Vale até o evento `fim` do chat. */
  | { tipo: 'conta'; chatId: string; motor: EngineName; dir: string }
  | { tipo: 'approval'; chatId: string; pedido: PendingApproval | null }
  /** Skills que o Claude Code carregou no turno (para o menu "/" da conversa). */
  | { tipo: 'skills'; chatId: string; nomes: string[] }
  | { tipo: 'mensagem'; chatId: string; mensagem: Message }
  /** Fila de mensagens da conversa. `agora`: o turno em andamento aceita mensagem no meio. */
  | { tipo: 'fila'; chatId: string; fila: QueuedMessage[]; agora: boolean }
  | { tipo: 'fim'; chatId: string };

/** Mensagem enviada com a conversa rodando: sai quando o turno acaba, ou no meio dele ("Enviar agora"). */
export interface QueuedMessage {
  id: string;
  texto: string;
}

/** O turno em andamento de uma conversa: quem abre a conversa no meio do turno recupera daqui. */
export interface LiveState {
  autor: string;
  motor?: EngineName;
  modelo?: string;
  esforco?: string;
  permissao?: PermissionLevel;
  passo?: number;
  totalPassos?: number;
  workflow?: string;
  texto: string;
  ferramentas: ToolUse[];
  subagentes: SubagentActivity[];
  tarefas?: TaskItem[];
  status?: string;
}

export interface PendingApproval {
  id: string;
  /** O comando inteiro; num download, o que vai ser gravado e de onde; numa leitura ou gravação, o caminho. */
  comando: string;
  pasta: string;
  expiraEm: number;
  /**
   * Sem valor: comando. `arquivo`: gravação que o Claude Code protege ou fora das pastas do turno (`comando` é o arquivo).
   * `leitura`: leitura fora das pastas do turno. `ferramenta`: outra ferramenta que o Claude Code quer usar.
   * `pergunta`: o agente perguntou no meio do turno (`perguntas`); responde-se com answerQuestion.
   */
  tipo?: 'comando' | 'download' | 'arquivo' | 'leitura' | 'ferramenta' | 'pergunta';
  /** O que a aprovação libera (a pasta inteira, numa leitura) ou o motivo que o Claude Code deu. */
  detalhe?: string;
  perguntas?: AskQuestion[];
}

/** Respostas de uma pergunta do meio do turno: o texto de cada pergunta -> a opção escolhida (ou o texto digitado). */
export type QuestionAnswers = Record<string, string>;

/** Só as perguntas que o agente fez, com texto curto (o resto é descartado). */
export function cleanAnswers(respostas: Record<string, unknown>, perguntas: AskQuestion[]): QuestionAnswers | undefined {
  const out: QuestionAnswers = {};
  for (const p of perguntas) {
    const v = respostas[p.question];
    if (typeof v === 'string' && v.trim()) out[p.question] = v.trim().slice(0, 4000);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Acesso de um turno ao navegador embutido: o servidor MCP com o token do turno e a orientação extra. */
export interface BrowserAccess {
  server: McpServerSpec;
  instructions?: string;
  /** Encerra o acesso (o token deixa de valer). */
  release: () => void;
}

/** Pedido de acesso ao navegador num turno. `aprovar` pergunta na conversa (download); a regra da máquina decide se ele vale. */
export interface BrowserAccessRequest {
  chatId: string;
  agente: string;
  navegador: AgentBrowser;
  permissao: PermissionLevel;
  /** Pasta onde o turno roda (destino dos downloads). */
  cwd?: string;
  aprovar?: (texto: string, pasta: string) => Promise<boolean>;
}

export interface RunnerDeps {
  store: Store;
  agentChatDir?: (chat: Chat) => string;
  config: () => Config;
  /** Catálogo do modo Planejar, visto da pasta da conversa, e as pastas onde ele mora. */
  plannerConfig?: (origem?: string) => { config: Config; repo?: string | string[] };
  runTurn: RunTurn;
  /**
   * Conta do turno: a pasta ('' / undefined = login padrão do CLI), ou a escolha com um aviso
   * (troca automática perto do limite). `preferir` é a pasta da sessão em andamento.
   */
  accountDir: (motor: EngineName, preferir?: string, escolhida?: string) => Promise<string | undefined | { dir?: string; aviso?: string }>;
  emit: (ev: RunEvent) => void;
  /** Teto de permissão desta máquina (ajuste local). Sem isso: editar. */
  permissionCeiling?: () => PermissionLevel;
  approvalCommands?: () => readonly string[];
  /** Pastas que esta máquina libera para leitura sem cartão (Contas > Leitura liberada). */
  readFolders?: () => readonly string[];
  canApprove?: () => boolean;
  approvalTimeoutMs?: number;
  /** Quanto uma pergunta do meio do turno espera a resposta (padrão 10 minutos). */
  questionTimeoutMs?: number;
  /**
   * Skills que o Claude Code enxerga como /nome no turno: as das pastas de agentes e as do Claude da máquina.
   * Sem isso, o turno roda sem elas (as do AgentOps chamadas com /nome entram nas instruções, como no Codex).
   */
  skillBridge?: (input: BridgeInput) => SkillBridge;
  /**
   * Contexto extra do agente no início do turno (os logs de produção, para agentes com `logs:`).
   * Vazio ou erro: o agente roda só com as instruções dele.
   */
  /** Contexto de produção do agente (logs do Kibana, SonarQube), lido na pasta onde ele vai rodar. */
  agentContext?: (agent: Agent, cwd: string) => string | undefined;
  /** Navegador embutido para agentes com `navegador:`. Sem isso (ou erro), o agente roda sem navegador. */
  browserAccess?: (req: BrowserAccessRequest) => BrowserAccess | Promise<BrowserAccess>;
  /**
   * Ferramentas do AgentOps (logs de produção, base de casos) para agentes com `logs:` ou `casos:`.
   * undefined: o agente não tem nenhuma. Erro: o turno segue sem elas.
   */
  toolsAccess?: (req: { chatId: string; agente: string; permissao: PermissionLevel; logs?: AgentExtras['logs']; casos?: string }) => BrowserAccess | undefined | Promise<BrowserAccess | undefined>;
  /** Resumo do que o agente mexeu (Git da pasta do projeto). Sem isso, as mensagens não trazem arquivos. */
  changes?: {
    snapshot: (cwd: string) => Promise<Snapshot | undefined>;
    since: (cwd: string, antes: Snapshot) => Promise<FileChange[]>;
  };
}

function skillBlock(s: Skill): string {
  return [
    `## Skill: ${s.nome}`,
    s.descricao ? `Quando usar: ${s.descricao}` : '',
    `Arquivos de apoio desta skill ficam em: ${s.pasta}`,
    '',
    s.conteudo,
  ].filter((l, i) => l !== '' || i === 3).join('\n');
}

/** Instruções do agente com o conteúdo das skills que ele usa. */
export function buildInstructions(agent: Pick<Agent, 'nome' | 'instrucoes' | 'skills'>, skills: Skill[]): string {
  const parts = [agent.instrucoes.trim()];
  const used = agent.skills.map((n) => skills.find((s) => s.nome === n)).filter((s): s is Skill => !!s);
  if (used.length) {
    parts.push('# Skills', 'Você tem as skills abaixo. Use cada uma quando o pedido combinar com ela.');
    for (const s of used) parts.push(skillBlock(s));
  }
  return parts.filter(Boolean).join('\n\n');
}

/**
 * Pastas das skills que o agente usa (arquivos de apoio: referências, modelos, scripts) e a pasta `skills/` da pasta do
 * agente, onde ele pode criar uma skill nova (sem ela, o CLI recusa gravar fora das pastas do turno).
 */
export function skillDirs(agent: Pick<Agent, 'skills'> & { origem?: string }, skills: Skill[]): string[] {
  const pastas = agent.skills.map((n) => skills.find((s) => s.nome === n)?.pasta).filter((p): p is string => !!p && isAbsolute(p));
  const raiz = agent.origem && isAbsolute(agent.origem) ? join(folderRoot(agent.origem), 'skills') : undefined;
  if (raiz && existsSync(raiz)) pastas.push(raiz);
  return [...new Set(pastas)];
}

/**
 * Ferramentas do AgentOps, teto de ações e pastas das skills que o agente leva para o turno (vem do frontmatter).
 * As pastas das skills vão ao CLI como pastas extras (`--add-dir` no Claude): o agente lê os arquivos de apoio sem pedir
 * e, do nível Editar para cima, edita as skills e cria outras na pasta dele.
 */
export function agentExtras(agent: Pick<Agent, 'logs' | 'casos' | 'limite' | 'origem' | 'skills' | 'chrome'>, skills: Skill[] = []): AgentExtras | undefined {
  const pastas = skillDirs(agent, skills);
  const e: AgentExtras = {
    ...(agent.logs ? { logs: agent.logs.ambientes?.length ? { ambientes: agent.logs.ambientes } : {} } : {}),
    ...(agent.casos && agent.origem ? { casos: folderRoot(agent.origem) } : {}),
    ...(agent.limite?.acoes ? { limite: agent.limite.acoes } : {}),
    ...(pastas.length ? { pastas } : {}),
    ...(agent.chrome ? { chrome: true as const } : {}),
  };
  return Object.keys(e).length ? e : undefined;
}

const NIVEL_NOME: Record<PermissionLevel, string> = { leitura: 'Só leitura', editar: 'Editar arquivos', comandos: 'Comandos', total: 'Total' };

/** Aviso do que a permissão recusou no turno, com o que muda cada nível. */
export function denialText(recusas: PermissionDenial[], nivel: PermissionLevel): string {
  const itens = recusas.slice(0, 6).map((r) => (r.detail ? `${r.tool} (${r.detail.length > 90 ? `${r.detail.slice(0, 90)}…` : r.detail})` : r.tool));
  const mais = recusas.length > itens.length ? ` e mais ${recusas.length - itens.length}` : '';
  const dica = nivel === 'leitura'
    ? 'Para gravar arquivos ou rodar comandos, suba a permissão em Contas.'
    : nivel === 'editar'
      ? 'No nível Editar os comandos não rodam; o nível Comandos libera (os da lista de aprovação pedem confirmação).'
      : nivel === 'comandos'
        ? 'Comandos da lista de aprovação e gravações protegidas pedem confirmação na conversa; sem resposta em 2 minutos, são negados.'
        : '';
  return [`A permissão desta máquina (${NIVEL_NOME[nivel]}) recusou neste turno: ${itens.join(', ')}${mais}.`, dica].filter(Boolean).join(' ');
}

/** Tokens do turno no formato da mensagem. */
export function messageUsage(u: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheCreationTokens?: number } | undefined, acoes: number): MessageUsage | undefined {
  const out: MessageUsage = {
    ...(u?.inputTokens != null ? { entrada: u.inputTokens } : {}),
    ...(u?.outputTokens != null ? { saida: u.outputTokens } : {}),
    ...(u?.cacheReadTokens ? { cacheLida: u.cacheReadTokens } : {}),
    ...(u?.cacheCreationTokens ? { cacheCriada: u.cacheCreationTokens } : {}),
    ...(acoes ? { acoes } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** Skills chamadas no texto com `/nome` (que o agente ainda não tem): entram só neste turno. */
export function mentionedSkills(texto: string, skills: Skill[], jaTem: string[]): Skill[] {
  const nomes = new Set<string>();
  for (const m of texto.matchAll(/(?:^|\s)\/([\w.:-]+)/g)) nomes.add(m[1]!.toLowerCase());
  return skills.filter((s) => nomes.has(s.nome.toLowerCase()) && !jaTem.includes(s.nome));
}

export function extraSkillsInstructions(texto: string, skills: Skill[], jaTem: string[]): string {
  const extra = mentionedSkills(texto, skills, jaTem);
  if (!extra.length) return '';
  return ['# Skills pedidas neste turno', 'O usuário chamou as skills abaixo com /nome. Siga cada uma neste pedido.', ...extra.map(skillBlock)].join('\n\n');
}

/**
 * Prompt de um passo de workflow: a instrução do passo e, em seções com título, o que ele recebe
 * (pedido, saída anterior, respostas anteriores); no fim, o pedido de respostas.
 */
export function stepTask(
  passo: { instrucao?: string; recebe?: Recebe[]; respostas?: AnswerField[] },
  original: string,
  anterior: { agente: string; saida: string } | undefined,
  vars: Vars,
): string {
  const recebe = passo.recebe ?? RECEBE_PADRAO;
  const instrucao = passo.instrucao?.trim();
  const respostas = recebe.includes('respostas')
    ? Object.entries(vars).filter(([k, v]) => !['pedido', 'anterior'].includes(k) && v !== undefined)
    : [];
  const secoes: string[] = [];
  const pedido = recebe.includes('pedido');
  const comAnterior = recebe.includes('anterior') && !!anterior;
  // Só o pedido, sem mais nada: vai puro, como numa conversa direta.
  if (pedido && !instrucao && !comAnterior && !respostas.length) {
    secoes.push(original);
  } else {
    if (instrucao) secoes.push(instrucao);
    if (pedido) secoes.push(['## Pedido original', original].join('\n'));
    if (comAnterior) secoes.push([`## Saída do passo anterior (agente ${anterior!.agente})`, anterior!.saida].join('\n'));
    if (respostas.length) secoes.push(['## Respostas dos passos anteriores', ...respostas.map(([k, v]) => `- ${k}: ${formatValue(v)}`)].join('\n'));
  }
  if (passo.respostas?.length) secoes.push(answersInstruction(passo.respostas));
  return secoes.join('\n\n');
}

/** Lista de tarefas do TodoWrite do Claude Code; undefined se a chamada não traz uma lista válida. */
export function parseTodos(name: string, input: unknown): TaskItem[] | undefined {
  if (name !== 'TodoWrite' || !input || typeof input !== 'object') return undefined;
  const todos = (input as Record<string, unknown>).todos;
  if (!Array.isArray(todos)) return undefined;
  const estados: Record<string, TaskItem['estado']> = { pending: 'pendente', in_progress: 'andamento', completed: 'feita' };
  const itens: TaskItem[] = [];
  for (const t of todos) {
    if (!t || typeof t !== 'object') continue;
    const o = t as Record<string, unknown>;
    if (typeof o.content !== 'string' || !o.content.trim()) continue;
    itens.push({
      texto: o.content.trim(),
      estado: estados[String(o.status)] ?? 'pendente',
      ...(typeof o.activeForm === 'string' && o.activeForm.trim() && { ativo: o.activeForm.trim() }),
    });
  }
  return itens;
}

export function toolDetail(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const i = input as Record<string, unknown>;
  // ref, filtro, tecla e acao: ferramentas do navegador (o texto digitado não aparece na lista).
  for (const k of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'ref', 'filtro', 'tecla', 'acao']) {
    const v = i[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 300);
  }
  if (Array.isArray(i.changes)) {
    return i.changes.map((c) => (c && typeof c === 'object' ? String((c as Record<string, unknown>).path ?? '') : '')).filter(Boolean).join(', ').slice(0, 300) || undefined;
  }
  return undefined;
}

/** Ler o Git da pasta não pode segurar o turno: passou do limite, o turno segue sem o resumo de arquivos. */
const SNAPSHOT_MS = 5_000;

async function comLimite<T>(p: Promise<T> | undefined, ms: number): Promise<T | undefined> {
  if (!p) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p.catch(() => undefined), new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

const SESSAO_PERDIDA = /no (?:saved )?(?:conversation|session|thread|rollout) found|(?:session|thread).*not found|could not find (?:session|thread)/i;

export class Runner {
  private running = new Map<string, AbortController>();
  private readonly deps: RunnerDeps;
  private lives = new Map<string, LiveState>();
  private approvals = new Map<string, { pedido: PendingApproval; minimo: PermissionLevel; resolve: (r: boolean | QuestionAnswers) => void }>();
  /** Skills que o Claude Code carregou no último turno (para o menu "/"). */
  private skillNames: string[] = [];
  /** Um pedido de aprovação por vez em cada conversa; os outros esperam a vez. */
  private approvalQueue = new Map<string, Promise<unknown>>();
  private queues = new Map<string, QueuedMessage[]>();
  /** Entrega de mensagens no meio do turno, ligada pelo motor enquanto o turno aceita. */
  private steerers = new Map<string, (texto: string) => boolean>();

  constructor(deps: RunnerDeps) {
    // Todo evento passa por aqui para manter o estado vivo de cada conversa.
    this.deps = { ...deps, emit: (ev) => { this.track(ev); deps.emit(ev); } };
  }

  /** Estado do turno em andamento (undefined se a conversa não está rodando um turno). */
  liveState(chatId: string): LiveState | undefined {
    const l = this.lives.get(chatId);
    return l && { ...l, ferramentas: [...l.ferramentas], subagentes: [...l.subagentes], ...(l.tarefas && { tarefas: [...l.tarefas] }) };
  }

  private track(ev: RunEvent): void {
    if (ev.tipo === 'inicio') {
      const { tipo: _t, chatId: _c, ...resto } = ev;
      this.lives.set(ev.chatId, { ...resto, texto: '', ferramentas: [], subagentes: [] });
      return;
    }
    if (ev.tipo === 'fim') { this.lives.delete(ev.chatId); return; }
    if (ev.tipo === 'mensagem') {
      if (ev.mensagem.papel === 'assistant' || ev.mensagem.papel === 'error') this.lives.delete(ev.chatId);
      return;
    }
    const l = this.lives.get(ev.chatId);
    if (!l) return;
    if (ev.tipo === 'texto') l.texto += ev.texto;
    else if (ev.tipo === 'ferramenta') l.ferramentas[ev.indice] = ev.ferramenta;
    else if (ev.tipo === 'subagente') l.subagentes[ev.indice] = ev.atividade;
    else if (ev.tipo === 'tarefas') l.tarefas = ev.tarefas;
    else if (ev.tipo === 'status') l.status = ev.texto || undefined;
  }

  /** Fila da conversa e se dá para mandar no meio do turno agora. */
  queue(chatId: string): { fila: QueuedMessage[]; agora: boolean } {
    return { fila: [...(this.queues.get(chatId) ?? [])], agora: this.steerers.has(chatId) };
  }

  private emitQueue(chatId: string): void {
    this.deps.emit({ tipo: 'fila', chatId, ...this.queue(chatId) });
  }

  /** Com a conversa rodando, a mensagem espera na fila; parada, sai na hora. */
  submit(chatId: string, texto: string): Promise<void> {
    if (!this.running.has(chatId)) return this.send(chatId, texto);
    if (!texto.trim()) return Promise.resolve();
    const fila = this.queues.get(chatId) ?? [];
    fila.push({ id: randomUUID(), texto });
    this.queues.set(chatId, fila);
    this.emitQueue(chatId);
    return Promise.resolve();
  }

  unqueue(chatId: string, id: string): void {
    const fila = this.queues.get(chatId);
    if (!fila) return;
    this.queues.set(chatId, fila.filter((q) => q.id !== id));
    this.emitQueue(chatId);
  }

  /**
   * "Enviar agora": no meio do turno, se o motor aceita; com a conversa parada, vira o próximo pedido.
   * False: o turno não aceita agora (a mensagem continua na fila e sai quando ele acabar).
   */
  steerNow(chatId: string, id: string): boolean {
    const fila = this.queues.get(chatId);
    const item = fila?.find((q) => q.id === id);
    if (!fila || !item) return false;
    if (!this.running.has(chatId)) {
      this.queues.set(chatId, fila.filter((q) => q !== item));
      this.emitQueue(chatId);
      void this.send(chatId, item.texto).catch((err) => this.sendFailed(chatId, err));
      return true;
    }
    if (!this.steerers.get(chatId)?.(item.texto)) return false;
    this.queues.set(chatId, fila.filter((q) => q !== item));
    this.emitQueue(chatId);
    this.deps.emit({ tipo: 'mensagem', chatId, mensagem: this.deps.store.addMessage({ chatId, papel: 'user', texto: item.texto }) });
    return true;
  }

  private setSteer(chatId: string, deliver: ((texto: string) => boolean) | undefined): void {
    if (deliver) this.steerers.set(chatId, deliver);
    else this.steerers.delete(chatId);
    if (this.queues.get(chatId)?.length) this.emitQueue(chatId);
  }

  /** Turno acabou (sem ser parado): a próxima da fila sai sozinha. Parado, a fila espera o usuário. */
  private drain(chatId: string, parado: boolean): void {
    const fila = this.queues.get(chatId);
    if (parado || !fila?.length || this.running.has(chatId)) return;
    const next = fila.shift()!;
    this.emitQueue(chatId);
    void this.send(chatId, next.texto).catch((err) => this.sendFailed(chatId, err));
  }

  private sendFailed(chatId: string, err: unknown): void {
    const { store, emit } = this.deps;
    emit({ tipo: 'mensagem', chatId, mensagem: store.addMessage({ chatId, papel: 'error', texto: (err as Error).message }) });
    emit({ tipo: 'fim', chatId });
  }

  isRunning(chatId: string): boolean {
    return this.running.has(chatId);
  }

  runningChats(): string[] {
    return [...this.running.keys()];
  }

  cancel(chatId: string): void {
    this.running.get(chatId)?.abort();
  }

  cancelAll(): void {
    this.denyApprovals();
    for (const c of this.running.values()) c.abort();
  }

  pendingApproval(chatId: string): PendingApproval | undefined {
    return this.approvals.get(chatId)?.pedido;
  }

  answerApproval(chatId: string, id: string, approved: boolean): boolean {
    const pending = this.approvals.get(chatId);
    if (!pending || pending.pedido.id !== id || pending.pedido.tipo === 'pergunta') return false;
    const allowed = minPermission(pending.minimo, this.permission()) === pending.minimo;
    pending.resolve(approved === true && allowed && this.deps.canApprove?.() !== false);
    return true;
  }

  /** Resposta de uma pergunta do meio do turno (null: a pessoa dispensou). */
  answerQuestion(chatId: string, id: string, respostas: QuestionAnswers | null): boolean {
    const pending = this.approvals.get(chatId);
    if (!pending || pending.pedido.id !== id || pending.pedido.tipo !== 'pergunta') return false;
    const limpas = respostas && typeof respostas === 'object' ? cleanAnswers(respostas, pending.pedido.perguntas ?? []) : undefined;
    pending.resolve(limpas && this.deps.canApprove?.() !== false ? limpas : false);
    return true;
  }

  /** Skills que o Claude Code carregou no último turno. */
  nativeSkills(): string[] {
    return [...this.skillNames];
  }

  denyApprovals(): void {
    for (const pending of this.approvals.values()) pending.resolve(false);
  }

  private waitForApproval(chatId: string, ev: Extract<EngineEvent, { type: 'approval' }>, turnSignal: AbortSignal): Promise<boolean> {
    return this.askApproval(chatId, { comando: ev.command, pasta: ev.cwd }, AbortSignal.any([ev.signal, turnSignal]), 'comandos');
  }

  /**
   * Download pedido por um agente no navegador: no nível Total passa direto; em Só leitura nunca; nos outros
   * níveis pergunta na conversa (mesma espera de 2 minutos dos comandos; sem resposta, nega).
   */
  private approveDownload(chatId: string, permissao: PermissionLevel, texto: string, pasta: string, signal: AbortSignal): Promise<boolean> {
    if (permissao === 'total') return Promise.resolve(true);
    if (permissao === 'leitura') return Promise.resolve(false);
    return this.askApproval(chatId, { comando: texto, pasta, tipo: 'download' }, signal, 'editar');
  }

  /** Pergunta na conversa e espera a resposta (ou o tempo acabar). `minimo`: nível da máquina para a aprovação valer. */
  private async askApproval(chatId: string, pedido: Pick<PendingApproval, 'comando' | 'pasta' | 'tipo' | 'detalhe'>, signal: AbortSignal, minimo: PermissionLevel): Promise<boolean> {
    return (await this.enqueue(chatId, pedido, signal, minimo, this.deps.approvalTimeoutMs ?? 120_000)) === true;
  }

  /** Pergunta do agente no meio do turno (AskUserQuestion): espera a resposta mais tempo que uma aprovação. */
  private async askQuestion(chatId: string, perguntas: AskQuestion[], pasta: string, signal: AbortSignal): Promise<QuestionAnswers | undefined> {
    const r = await this.enqueue(chatId, { comando: perguntas.map((p) => p.question).join('\n'), pasta, tipo: 'pergunta', perguntas }, signal, 'editar', this.deps.questionTimeoutMs ?? 600_000);
    return typeof r === 'object' ? r : undefined;
  }

  /** Um pedido por vez em cada conversa: o próximo espera o anterior ser respondido. */
  private enqueue(chatId: string, pedido: Omit<PendingApproval, 'id' | 'expiraEm'>, signal: AbortSignal, minimo: PermissionLevel, timeout: number): Promise<boolean | QuestionAnswers> {
    const anterior = this.approvalQueue.get(chatId) ?? Promise.resolve();
    const vez = anterior.then(() => this.showApproval(chatId, pedido, signal, minimo, timeout));
    const fila = vez.catch(() => false);
    this.approvalQueue.set(chatId, fila);
    void fila.then(() => {
      if (this.approvalQueue.get(chatId) === fila) this.approvalQueue.delete(chatId);
    });
    return vez;
  }

  private showApproval(chatId: string, dados: Omit<PendingApproval, 'id' | 'expiraEm'>, signal: AbortSignal, minimo: PermissionLevel, timeout: number): Promise<boolean | QuestionAnswers> {
    if (signal.aborted || this.deps.canApprove?.() === false) return Promise.resolve(false);
    const { tipo, ...resto } = dados;
    const pedido: PendingApproval = { id: randomUUID(), ...resto, expiraEm: Date.now() + timeout, ...(tipo && tipo !== 'comando' ? { tipo } : {}) };
    return new Promise((resolve) => {
      const finish = (r: boolean | QuestionAnswers) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        this.approvals.delete(chatId);
        resolve(!signal.aborted && Date.now() < pedido.expiraEm ? r : false);
        this.deps.emit({ tipo: 'approval', chatId, pedido: null });
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(onAbort, timeout);
      this.approvals.set(chatId, { pedido, minimo, resolve: finish });
      signal.addEventListener('abort', onAbort, { once: true });
      this.deps.emit({ tipo: 'approval', chatId, pedido });
    });
  }

  discardPause(chatId: string): void {
    if (this.isRunning(chatId)) throw new Error('Esta conversa já está rodando.');
    const { store, emit } = this.deps;
    const pause = store.getPause(chatId);
    if (!pause) return;
    if (pause.chave) store.clearSession(chatId, pause.chave);
    emit({ tipo: 'mensagem', chatId, mensagem: store.addMessage({
      chatId, papel: 'info', evento: 'encerrado', texto: pause.workflow ? 'Workflow encerrado.' : 'Pergunta descartada.',
      workflow: pause.workflow?.definicao.nome, passo: pause.workflow?.passo, totalPassos: pause.workflow?.definicao.passos.length,
    }, null) });
  }

  confirmProposal(chatId: string, repo: string | ProposalTarget, mensagemId: string, resumo: string): { chat: Chat; execucao: Promise<void> } {
    const { store } = this.deps;
    if (this.isRunning(chatId) || store.getPause(chatId)) throw new Error('A conversa está ocupada.');
    const chat = confirmProposal(store, repo, chatId, mensagemId, resumo);
    return { chat, execucao: this.send(chatId, resumo.trim()) };
  }

  /** Grava a mensagem do usuário e roda a resposta. Resolve quando tudo termina. */
  async send(chatId: string, texto: string): Promise<void> {
    const { store, emit } = this.deps;
    if (this.running.has(chatId)) throw new Error('Esta conversa já está rodando.');
    const chat = store.getChat(chatId);
    if (!chat) throw new Error('Chat não encontrado.');
    if (!texto.trim()) return;
    const cwd = this.chatDir(chat);

    const ctrl = new AbortController();
    this.running.set(chatId, ctrl);
    try {
      const pause = store.getPause(chatId);
      emit({ tipo: 'mensagem', chatId, mensagem: store.addMessage({ chatId, papel: 'user', texto, respostaPara: pause?.mensagemId }) });
      if (chat.titulo === 'Nova conversa') store.updateChat(chatId, { titulo: titleFrom(texto) });

      const alvo = chat.alvo;
      if (pause?.workflow) {
        const { definicao, passo, vars, anterior } = pause.workflow;
        await this.runWorkflow(chat, cwd, definicao.nome, pause.pedido, ctrl.signal,
          { desde: passo, vars, anterior, resposta: { pause, texto } });
      } else if (pause) {
        await this.resumeTurn(chat, cwd, ctrl.signal, pause, texto);
      } else if (alvo.tipo === 'workflow') await this.runWorkflow(chat, cwd, alvo.nome, texto, ctrl.signal);
      else await this.runChatTurn(chat, cwd, texto, ctrl.signal);
    } finally {
      this.running.delete(chatId);
      emit({ tipo: 'fim', chatId });
      this.drain(chatId, ctrl.signal.aborted);
    }
  }

  private chatDir(chat: Chat): string {
    if (chat.repoAgente && this.deps.agentChatDir) return this.deps.agentChatDir(chat);
    const project = chat.projetoId ? this.deps.store.getProject(chat.projetoId) : undefined;
    if (!project) throw new Error('Projeto não encontrado.');
    if (!existsSync(project.pasta)) throw new Error(`A pasta do projeto não existe: ${project.pasta}`);
    return project.pasta;
  }

  /**
   * Refaz o último pedido de um workflow a partir do passo `desde` (1-based). Os passos antes dele
   * valem como estão: as respostas e a saída do último passo feito entram nas variáveis.
   */
  async rerun(chatId: string, desde: number): Promise<void> {
    const { store, emit } = this.deps;
    if (this.running.has(chatId)) throw new Error('Esta conversa já está rodando.');
    const chat = store.getChat(chatId);
    if (!chat) throw new Error('Chat não encontrado.');
    if (chat.alvo.tipo !== 'workflow') throw new Error('Só dá para refazer passos de um workflow.');
    const cwd = this.chatDir(chat);
    const msgs = store.listMessages(chatId);
    const ultimo = msgs.findLastIndex((m) => m.papel === 'user' && !m.respostaPara);
    if (ultimo < 0) throw new Error('Nenhum pedido para refazer.');
    const original = msgs[ultimo]!.texto;
    const nome = chat.alvo.nome;

    // Estado dos passos anteriores no último pedido (refazer de novo zera o que vem depois).
    const porPasso = new Map<number, Message>();
    for (const m of msgs.slice(ultimo + 1)) {
      if (m.workflow !== nome || !m.passo) continue;
      if (m.evento === 'refazer') {
        for (const k of [...porPasso.keys()]) if (k >= m.passo) porPasso.delete(k);
      } else if (m.papel === 'assistant' && !m.pergunta) {
        porPasso.set(m.passo, m);
      }
    }
    const vars: Vars = { pedido: original };
    let anterior: { agente: string; saida: string } | undefined;
    for (const [n, m] of [...porPasso.entries()].sort((a, b) => a[0] - b[0])) {
      if (n >= desde) break;
      Object.assign(vars, m.respostas);
      vars.anterior = m.texto;
      anterior = { agente: m.autor ?? '', saida: m.texto };
    }

    const ctrl = new AbortController();
    this.discardPause(chatId);
    this.running.set(chatId, ctrl);
    try {
      const total = scopedConfig(this.deps.config(), this.origin(chat)).workflows.find((w) => w.nome === nome)?.passos.length;
      emit({ tipo: 'mensagem', chatId, mensagem: store.addMessage({
        chatId, papel: 'info', evento: 'refazer', texto: `Refazendo a partir do passo ${desde}.`, passo: desde, totalPassos: total, workflow: nome,
      }) });
      await this.runWorkflow(chat, cwd, nome, original, ctrl.signal, { desde, vars, anterior });
    } finally {
      this.running.delete(chatId);
      emit({ tipo: 'fim', chatId });
      this.drain(chatId, ctrl.signal.aborted);
    }
  }

  /** Contexto extra do agente (logs). Uma falha aqui não impede o turno. */
  /** Pasta de agentes onde procurar primeiro: a do alvo, a da conversa de agente ou a do projeto. */
  private origin(chat: Chat): string | undefined {
    const alvo = chat.alvo;
    if ((alvo.tipo === 'agente' || alvo.tipo === 'workflow') && alvo.pasta) return alvo.pasta;
    return chat.repoAgente ?? (chat.projetoId ? this.deps.store.getProject(chat.projetoId)?.pasta : undefined);
  }

  /** Configuração vista de uma pasta (itens dela primeiro). */
  private scoped(origem?: string): Config {
    return scopedConfig(this.deps.config(), origem);
  }

  private context(agent: Agent, cwd: string): string {
    if ((!agent.logs && !agent.sonar) || !this.deps.agentContext) return '';
    try {
      return this.deps.agentContext(agent, cwd) ?? '';
    } catch (e) {
      return `(O contexto de produção não pôde ser lido: ${(e as Error).message})`;
    }
  }

  private async runChatTurn(chat: Chat, cwd: string, texto: string, signal: AbortSignal): Promise<void> {
    const alvo = chat.alvo;
    if (alvo.tipo === 'agente') {
      const origem = this.origin(chat);
      const agent = this.scoped(origem).agents.find((a) => a.nome === alvo.nome);
      if (!agent) return this.fail(chat.id, `O agente "${alvo.nome}" não existe mais nas pastas de agentes.`);
      const cfg = this.scoped(agent.origem ?? origem);
      await this.turn({
        chatId: chat.id, cwd, prompt: texto, signal, conta: chat.conta,
        motor: agent.motor,
        modelo: chat.modelo || agent.modelo,
        esforco: chat.esforco || agent.esforco,
        // No Claude as skills chamadas com /nome rodam pelo próprio CLI (skillBridge); no Codex entram nas instruções.
        instructions: [buildInstructions(agent, cfg.skills), this.context(agent, cwd), this.mentioned(agent.motor, texto, cfg.skills, agent.skills), QUESTION_INSTRUCTION, FILES_INSTRUCTION].filter(Boolean).join('\n\n'),
        autor: agent.nome,
        permissao: this.permission(),
        chave: chat.repoAgente ? 'agente' : `agente:${agent.nome}`,
        pedido: texto,
        navegador: agent.navegador,
        extras: agentExtras(agent, cfg.skills),
        skills: cfg.skills,
      });
    } else if (alvo.tipo === 'planejar') {
      const { config, repo } = this.deps.plannerConfig?.(this.origin(chat)) ?? { config: this.scoped(this.origin(chat)), repo: undefined };
      await this.turn({
        chatId: chat.id, cwd, prompt: texto, signal, conta: chat.conta, motor: alvo.motor, modelo: chat.modelo, esforco: chat.esforco,
        instructions: [plannerInstructions(config, repo), QUESTION_INSTRUCTION].join('\n\n'),
        autor: 'Planejar', permissao: 'leitura', chave: `planejar:${alvo.motor}`, pedido: texto, planner: config,
      });
    } else if (alvo.tipo === 'direto') {
      await this.turn({
        chatId: chat.id, cwd, prompt: texto, signal, conta: chat.conta,
        instructions: this.mentioned(alvo.motor, texto, this.scoped(this.origin(chat)).skills, []) || undefined,
        skills: this.scoped(this.origin(chat)).skills,
        motor: alvo.motor, modelo: chat.modelo, esforco: chat.esforco, autor: alvo.motor, permissao: this.permission(), chave: `direto:${alvo.motor}`,
      });
    }
  }

  private resumeTurn(chat: Chat, cwd: string, signal: AbortSignal, pause: Pause, texto: string) {
    const wf = pause.workflow;
    return this.turn({
      chatId: chat.id, cwd, signal, prompt: texto, motor: pause.sessao.motor, conta: chat.conta,
      autor: pause.autor, chave: pause.chave, modelo: pause.modelo, esforco: pause.esforco, instructions: pause.instrucoes,
      navegador: pause.navegador,
      extras: pause.extras,
      ...(chat.alvo.tipo === 'planejar' ? {} : { skills: this.scoped(this.origin(chat)).skills }),
      permissao: chat.alvo.tipo === 'planejar' ? 'leitura' : this.permission(),
      pedido: pause.pedido, pausa: pause, passo: wf?.passo, totalPassos: wf?.definicao.passos.length,
      workflow: wf?.definicao.nome, estado: wf, respostas: wf?.definicao.passos[wf.passo - 1]?.respostas,
      planner: chat.alvo.tipo === 'planejar' ? (this.deps.plannerConfig?.(this.origin(chat)).config ?? this.scoped(this.origin(chat))) : undefined,
    });
  }

  private async runWorkflow(
    chat: Chat, cwd: string, nome: string, original: string, signal: AbortSignal,
    retomar?: { desde: number; vars: Vars; anterior?: { agente: string; saida: string }; resposta?: { pause: Pause; texto: string } },
  ): Promise<void> {
    const paused = retomar?.resposta?.pause.workflow;
    const origem = this.origin(chat);
    const achado = paused ? undefined : this.scoped(origem).workflows.find((w) => w.nome === nome);
    const wf = paused?.definicao ?? achado;
    if (!wf) return this.fail(chat.id, `O workflow "${nome}" não existe mais nas pastas de agentes.`);
    // Os agentes do workflow: primeiro os da pasta dele.
    const cfg = paused ? undefined : this.scoped(achado?.origem ?? origem);
    if (!wf.passos.length) return this.fail(chat.id, `O workflow "${nome}" não tem passos.`);
    // Valida antes de rodar: um erro no meio do caminho gastaria os passos anteriores à toa.
    const problemas = cfg ? workflowProblems(wf, cfg.agents) : [];
    if (problemas.length) return this.fail(chat.id, [`O workflow "${nome}" tem problemas; corrija antes de rodar:`, ...problemas.map((p) => `- ${p}`)].join('\n'));

    if (retomar && (retomar.desde < 1 || retomar.desde > wf.passos.length)) return this.fail(chat.id, `O workflow "${nome}" não tem o passo ${retomar.desde}.`);
    const agentes = paused?.agentes ?? cfg!.agents.filter((a) => wf.passos.some((s) => s.agente === a.nome))
      .map((a) => {
        const skills = this.scoped(a.origem ?? achado?.origem ?? origem).skills;
        const extras = agentExtras(a, skills);
        return {
          nome: a.nome, motor: a.motor, modelo: a.modelo, esforco: a.esforco, ...(a.navegador ? { navegador: a.navegador } : {}),
          ...(extras ? { extras } : {}),
          instrucoes: [buildInstructions(a, skills), this.context(a, cwd), QUESTION_INSTRUCTION, FILES_INSTRUCTION].filter(Boolean).join('\n\n'),
        };
      });

    let anterior = retomar?.anterior;
    // Variáveis do workflow: o pedido, a saída anterior e as respostas de cada passo (a mais nova vale).
    const vars: Vars = retomar ? { ...retomar.vars } : { pedido: original };
    for (const [i, passo] of wf.passos.entries()) {
      if (retomar && i + 1 < retomar.desde) continue;
      if (signal.aborted) return;
      const resposta = retomar?.desde === i + 1 ? retomar.resposta : undefined;
      const agent = agentes.find((a) => a.nome === passo.agente);
      if (!resposta && !agent) return this.fail(chat.id, `O agente "${passo.agente}" não existe mais.`);
      if (!resposta && passo.se) {
        const c = evalCondition(passo.se, vars);
        if (!c.ok) {
          const falta = c.faltando.length ? ` (sem resposta para ${c.faltando.join(', ')})` : '';
          this.deps.emit({ tipo: 'mensagem', chatId: chat.id, mensagem: this.deps.store.addMessage({
            chatId: chat.id, papel: 'info', autor: passo.agente, evento: 'pulado',
            texto: `Passo ${i + 1} pulado: a condição (${describeCondition(passo.se)}) deu falso${falta}.`,
            passo: i + 1, totalPassos: wf.passos.length, workflow: wf.nome,
          }) });
          continue;
        }
      }
      // Passo com outro motor: o modelo e o esforço do agente são do motor dele e não valem aqui.
      const outroMotor = !!passo.motor && passo.motor !== agent?.motor;
      const saida = resposta ? await this.resumeTurn(chat, cwd, signal, resposta.pause, resposta.texto) : await this.turn({
        chatId: chat.id, cwd, signal, conta: chat.conta,
        prompt: stepTask(passo, original, anterior, vars),
        respostas: passo.respostas,
        motor: passo.motor ?? agent!.motor,
        modelo: passo.modelo || (outroMotor ? undefined : agent!.modelo),
        esforco: passo.esforco || (outroMotor ? undefined : agent!.esforco),
        instructions: agent!.instrucoes,
        navegador: agent!.navegador,
        extras: agent!.extras,
        skills: this.scoped(achado?.origem ?? origem).skills,
        autor: passo.agente,
        permissao: this.permission(),
        passo: i + 1,
        totalPassos: wf.passos.length,
        workflow: wf.nome,
        pedido: original,
        estado: { definicao: wf, agentes, passo: i + 1, vars, anterior },
      });
      if (saida === undefined) return; // erro ou cancelado: o workflow para aqui
      if (saida.pergunta) return;
      anterior = { agente: passo.agente, saida: saida.texto };
      vars.anterior = saida.texto;
      Object.assign(vars, saida.respostas);
    }
  }

  /** Um turno do motor. Devolve o texto final, ou undefined se deu erro ou foi cancelado. */
  private async turn(t: {
    chatId: string; cwd: string; prompt: string; signal: AbortSignal;
    motor: EngineName; modelo?: string; esforco?: string; instructions?: string; autor: string; permissao: PermissionLevel;
    /** Conta escolhida no chat (vazio = automática). */
    conta?: string;
    /** Chave da sessão a manter (conversa); sem chave, o turno começa do zero (passo de workflow). */
    chave?: string;
    passo?: number; totalPassos?: number; workflow?: string;
    /** Campos que o agente devolve num bloco JSON no fim (passo de workflow). */
    respostas?: AnswerField[];
    pedido?: string;
    pausa?: Pause;
    estado?: Pause['workflow'];
    planner?: Config;
    /** Navegador embutido do agente (`navegador:`). */
    navegador?: AgentBrowser;
    /** Ferramentas do AgentOps (logs, casos) e teto de ações do agente. */
    extras?: AgentExtras;
    /** Skills das pastas de agentes que o Claude Code enxerga como /nome (a primeira de cada nome vale). */
    skills?: Skill[];
  }): Promise<{ texto: string; respostas: Vars; pergunta?: Pause['pergunta'] } | undefined> {
    const { store, emit } = this.deps;
    const meta = { motor: t.motor, passo: t.passo, totalPassos: t.totalPassos, workflow: t.workflow, modelo: t.modelo, esforco: t.esforco, permissao: t.permissao };
    // A tela passa a mostrar o turno já aqui: escolher a conta e ler o Git podem demorar.
    emit({ tipo: 'inicio', chatId: t.chatId, autor: t.autor, ...meta });
    emit({ tipo: 'status', chatId: t.chatId, texto: 'Escolhendo a conta…' });
    let saved = t.pausa ? t.pausa.sessao : t.chave ? store.getSession(t.chatId, t.chave) : undefined;
    let conta: string;
    let aviso: string | undefined;
    try {
      const r = t.pausa ? t.pausa.sessao.conta : await this.deps.accountDir(t.motor, saved?.motor === t.motor ? saved.conta : undefined, t.conta);
      if (r && typeof r === 'object') {
        conta = r.dir ?? '';
        aviso = r.aviso;
      } else conta = r ?? '';
    } catch (err) {
      emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'error', autor: t.autor, texto: `Conta do ${t.motor}: ${(err as Error).message}`, ...meta }) });
      return undefined;
    }

    emit({ tipo: 'conta', chatId: t.chatId, motor: t.motor, dir: conta });
    // Sessão de outra conta ou motor não continua (o histórico fica na pasta da conta).
    const trocou = !!saved && saved.motor === t.motor && saved.conta !== conta;
    if (saved && (saved.conta !== conta || saved.motor !== t.motor)) saved = undefined;
    if (aviso) {
      const texto = trocou ? `${aviso} O CLI começa uma sessão nova nesta conta.` : aviso;
      emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'info', autor: t.autor, evento: 'conta', texto, ...meta }) });
    }

    // Estado dos arquivos antes do turno, para dizer no fim o que o agente mexeu.
    emit({ tipo: 'status', chatId: t.chatId, texto: 'Lendo o estado da pasta…' });
    const antes = await comLimite(this.deps.changes?.snapshot(t.cwd), SNAPSHOT_MS);
    emit({ tipo: 'status', chatId: t.chatId, texto: `Iniciando o ${t.motor === 'claude' ? 'Claude Code' : 'Codex'}…` });
    const arquivosDoTurno = async (): Promise<{ arquivos?: FileChange[] }> => {
      if (!antes || !this.deps.changes) return {};
      const arquivos = await this.deps.changes.since(t.cwd, antes).catch(() => []);
      return arquivos.length ? { arquivos } : {};
    };

    const fallbackPrompt = () => t.pausa
      ? [`## Pedido original\n${t.pausa.pedido}`, `## Contexto do turno\n${t.pausa.prompt}`,
          `## Pergunta\n${t.pausa.pergunta.pergunta}`, `## Resposta do usuário\n${t.prompt}`].join('\n\n')
      : t.prompt;
    let prompt = t.pausa && !saved?.sessionId ? fallbackPrompt() : t.prompt;
    let retried = false;
    let corrected = false;
    let primeira = true;
    const subagentes: SubagentActivity[] = [];
    let tarefas: TaskItem[] | undefined;
    // Navegador embutido: um token por turno, encerrado quando o turno acaba (de qualquer jeito).
    let navegador: BrowserAccess | undefined;
    if (t.navegador && this.deps.browserAccess) {
      try {
        navegador = await this.deps.browserAccess({
          chatId: t.chatId, agente: t.autor, navegador: t.navegador, permissao: t.permissao, cwd: t.cwd,
          aprovar: (texto, pasta) => this.approveDownload(t.chatId, t.permissao, texto, pasta, t.signal),
        });
      } catch (err) {
        emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'info', autor: t.autor, texto: `O navegador não está disponível neste turno: ${(err as Error).message}`, ...meta }) });
      }
    }
    // Logs e base de casos: mesmo modelo, outro servidor MCP local.
    let doAgentOps: BrowserAccess | undefined;
    if ((t.extras?.logs || t.extras?.casos) && this.deps.toolsAccess) {
      try {
        doAgentOps = await this.deps.toolsAccess({ chatId: t.chatId, agente: t.autor, permissao: t.permissao, logs: t.extras.logs, casos: t.extras.casos });
      } catch (err) {
        emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'info', autor: t.autor, texto: `As ferramentas do AgentOps (logs, casos) não estão disponíveis neste turno: ${(err as Error).message}`, ...meta }) });
      }
    }
    const servidores = [navegador?.server, doAgentOps?.server].filter((s): s is McpServerSpec => !!s);
    const limite = t.extras?.limite;
    // Claude in Chrome é uma opção do Claude Code: no Codex o agente roda sem ele, e a conversa diz por quê.
    const chrome = !!t.extras?.chrome && t.motor === 'claude';
    if (t.extras?.chrome && !chrome) {
      emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'info', autor: t.autor, texto: 'O Claude in Chrome só funciona no motor Claude: este turno roda no Codex sem ele.', ...meta }) });
    }
    // Skills como /nome no Claude: as das pastas de agentes e as do Claude da máquina (a conta do AgentOps não vê ~/.claude).
    const ponte = t.motor === 'claude' && this.deps.skillBridge && !t.planner
      ? this.deps.skillBridge({ skills: t.skills ?? [], accountDir: conta || undefined, cwd: t.cwd })
      : undefined;
    // A skill chamada no começo da mensagem: a pasta dela entra nas pastas do turno (arquivos de apoio sem pedir).
    const chamada = ponte && leadingSkill(t.prompt);
    const pastaChamada = chamada ? ponte.pastas.get(chamada) : undefined;
    const addDirs = [...new Set([...(t.extras?.pastas ?? []), ...(ponte?.addDirs ?? []), ...(pastaChamada ? [pastaChamada] : [])])];
    try {
    for (;;) {
      if (!primeira) {
        emit({ tipo: 'inicio', chatId: t.chatId, autor: t.autor, ...meta });
        subagentes.forEach((atividade, indice) => emit({ tipo: 'subagente', chatId: t.chatId, atividade, indice }));
      }
      primeira = false;
      const ferramentas: ToolUse[] = [];
      const idsFerramenta = new Map<string, number>();
      let texto = '';
      let erro: string | undefined;
      let sessionId: string | undefined;
      let uso: Usage | undefined;
      let recusas: PermissionDenial[] = [];
      let respondeu = false;
      // Cartão esperando a pessoa: a linha de atividade diz isso (e volta ao normal com a resposta).
      const esperando = async <T,>(pedido: Promise<T>): Promise<T> => {
        emit({ tipo: 'status', chatId: t.chatId, texto: 'Esperando a sua resposta…' });
        try { return await pedido; } finally { emit({ tipo: 'status', chatId: t.chatId, texto: '' }); }
      };
      // Teto de ações (`limite:`): conta cada ação do agente principal uma vez; passou, o AgentOps para o turno.
      let acoes = 0;
      const corte = new AbortController();
      const signal = limite ? AbortSignal.any([t.signal, corte.signal]) : t.signal;
      try {
        for await (const ev of this.deps.runTurn({
          engine: t.motor, prompt, cwd: t.cwd, model: t.modelo || undefined, effort: t.esforco || undefined, permission: t.permissao,
          instructions: [t.instructions, navegador?.instructions, doAgentOps?.instructions].filter(Boolean).join('\n\n') || undefined,
          sessionId: saved?.sessionId, accountDir: conta || undefined, signal,
          ...(addDirs.length ? { addDirs } : {}),
          ...(ponte?.pluginDirs.length ? { pluginDirs: ponte.pluginDirs } : {}),
          approvalCommands: this.deps.approvalCommands?.(),
          ...(this.deps.readFolders?.().length ? { readDirs: this.deps.readFolders() } : {}),
          ...(servidores.length ? { mcpServers: servidores } : {}),
          ...(chrome ? { chrome: true } : {}),
          steer: (deliver) => this.setSteer(t.chatId, deliver),
        })) {
          if (corte.signal.aborted) break;
          // O CLI respondeu: "Iniciando o Claude Code…" sai da linha de atividade.
          if (!respondeu) {
            respondeu = true;
            emit({ tipo: 'status', chatId: t.chatId, texto: '' });
          }
          if (ev.type === 'session') sessionId = ev.sessionId;
          else if (ev.type === 'text') {
            texto += ev.text;
            emit({ tipo: 'texto', chatId: t.chatId, texto: ev.text });
          } else if (ev.type === 'tool') {
            const f = { name: ev.name, detail: toolDetail(ev.input) };
            // O Claude avisa quando a ação começa (sem detalhe) e repete com o detalhe: mesma ação, mesmo id.
            const conhecida = ev.id ? idsFerramenta.get(ev.id) : undefined;
            if (conhecida !== undefined) ferramentas[conhecida] = f;
            else {
              if (ev.id) idsFerramenta.set(ev.id, ferramentas.length);
              ferramentas.push(f);
              acoes++;
            }
            emit({ tipo: 'ferramenta', chatId: t.chatId, ferramenta: f, indice: conhecida ?? ferramentas.length - 1 });
            if (limite && acoes > limite) {
              corte.abort();
              break;
            }
            const lista = parseTodos(ev.name, ev.input);
            if (lista) {
              tarefas = lista;
              emit({ tipo: 'tarefas', chatId: t.chatId, tarefas: lista });
            }
          } else if (ev.type === 'plan') {
            tarefas = ev.steps.map((p) => ({ texto: p.texto, estado: p.estado }));
            emit({ tipo: 'tarefas', chatId: t.chatId, tarefas });
          } else if (ev.type === 'approval') {
            if (ev.kind === 'arquivo' || ev.kind === 'leitura' || ev.kind === 'ferramenta') {
              // Gravação protegida (como .claude/skills), leitura fora das pastas do turno ou outra ferramenta: pergunta do Editar para cima.
              const pode = t.permissao === 'editar' || t.permissao === 'comandos';
              ev.respond(pode && await esperando(this.askApproval(t.chatId, { comando: ev.command, pasta: ev.cwd, tipo: ev.kind, ...(ev.detail ? { detalhe: ev.detail } : {}) }, AbortSignal.any([ev.signal, t.signal]), 'editar')));
            } else ev.respond(t.permissao === 'comandos' && await esperando(this.waitForApproval(t.chatId, ev, t.signal)));
          } else if (ev.type === 'question') {
            // AskUserQuestion: o cartão de pergunta na conversa. Sem resposta, o agente segue sabendo que ninguém respondeu.
            const pode = t.permissao === 'editar' || t.permissao === 'comandos';
            ev.respond(pode ? await esperando(this.askQuestion(t.chatId, ev.questions, t.cwd, AbortSignal.any([ev.signal, t.signal]))) : undefined);
          } else if (ev.type === 'skills') {
            this.skillNames = ev.names;
            emit({ tipo: 'skills', chatId: t.chatId, nomes: ev.names });
          } else if (ev.type === 'subagent') {
            const anterior = subagentes.findIndex((a) => a.id === ev.activity.id);
            const indice = anterior < 0 ? subagentes.length : anterior;
            const atividade = { ...subagentes[indice], ...ev.activity };
            subagentes[indice] = atividade;
            emit({ tipo: 'subagente', chatId: t.chatId, atividade, indice });
          } else if (ev.type === 'steer-failed') {
            // O CLI recusou a mensagem do meio do turno: ela volta para o início da fila.
            this.queues.set(t.chatId, [{ id: randomUUID(), texto: ev.text }, ...(this.queues.get(t.chatId) ?? [])]);
            emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'info', texto: 'A mensagem não entrou no turno: ela sai em seguida.' }) });
            this.emitQueue(t.chatId);
          } else if (ev.type === 'done') {
            texto = ev.text || texto;
            sessionId = ev.sessionId ?? sessionId;
            uso = ev.usage;
            recusas = ev.denials ?? [];
          } else if (ev.type === 'error') erro = ev.message;
        }
      } catch (err) {
        erro = (err as Error).message;
      }

      if (t.signal.aborted) {
        const parcial = texto.trim() ? `${texto}\n\n_(interrompido)_` : '_(interrompido)_';
        emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'assistant', autor: t.autor, texto: parcial, ferramentas, interrompido: true, subagentes, ...(tarefas && { tarefas }), ...meta, ...(await arquivosDoTurno()) }) });
        if (t.chave && sessionId) store.setSession(t.chatId, t.chave, { sessionId, motor: t.motor, conta });
        return undefined;
      }
      if (corte.signal.aborted) {
        const aviso = `_(o AgentOps parou o turno: passou do limite de ${limite} ações do agente. Mande "continue" para seguir${t.chave ? ' na mesma sessão' : ''}, ou aumente o limite no agente.)_`;
        const parcial = texto.trim() ? `${texto}\n\n${aviso}` : aviso;
        emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'assistant', autor: t.autor, texto: parcial, ferramentas, interrompido: true, subagentes, ...(tarefas && { tarefas }), uso: messageUsage(uso, acoes), ...meta, ...(await arquivosDoTurno()) }) });
        if (t.chave && sessionId) store.setSession(t.chatId, t.chave, { sessionId, motor: t.motor, conta });
        return undefined;
      }
      if (erro !== undefined) {
        // Sessão sumiu do disco (CLI limpou, outra máquina): começa uma nova uma vez.
        if (saved?.sessionId && !retried && SESSAO_PERDIDA.test(erro)) {
          if (t.chave) store.clearSession(t.chatId, t.chave);
          saved = undefined;
          retried = true;
          prompt = fallbackPrompt();
          continue;
        }
        emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'error', autor: t.autor, texto: erro, ferramentas, subagentes, ...(tarefas && { tarefas }), ...meta, ...(await arquivosDoTurno()) }) });
        return undefined;
      }
      if (t.chave && sessionId) store.setSession(t.chatId, t.chave, { sessionId, motor: t.motor, conta });
      // O que a permissão recusou no turno: sem isso, a pessoa só vê o agente dizendo que não conseguiu.
      if (recusas.length) emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'info', autor: t.autor, texto: denialText(recusas, t.permissao), ...meta }) });
      const answers = extractAnswers(texto, t.respostas ?? []);
      const question = t.pedido !== undefined ? extractQuestion(answers.texto) : { texto: answers.texto };
      let proposta: Proposal | undefined;
      if (t.planner && !question.pergunta) {
        try {
          ({ texto, proposta } = extractProposal(texto, t.planner));
        } catch (err) {
          if (!corrected) {
            corrected = true;
            const session = sessionId ?? saved?.sessionId;
            saved = { sessionId: session, motor: t.motor, conta };
            prompt = `Corrija a proposta para o pedido a seguir.\nPedido: ${fallbackPrompt()}\nErro de validação: ${(err as Error).message}\nProposta anterior:\n${texto}`;
            continue;
          }
          emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({
            chatId: t.chatId, papel: 'error', autor: t.autor, texto: `Proposta inválida: ${(err as Error).message}`, ferramentas, subagentes, ...(tarefas && { tarefas }), ...meta,
            ...(await arquivosDoTurno()),
          }) });
          return;
        }
      }
      if (question.pergunta) {
        const pause: Omit<Pause, 'mensagemId'> = {
          pergunta: question.pergunta, sessao: { sessionId: sessionId ?? saved?.sessionId, motor: t.motor, conta },
          pedido: t.pedido!, prompt: t.pausa?.prompt ?? t.prompt, autor: t.autor, chave: t.chave, modelo: t.modelo,
          esforco: t.esforco, instrucoes: t.instructions, permissao: t.permissao, workflow: t.estado,
          ...(t.navegador ? { navegador: t.navegador } : {}),
          ...(t.extras ? { extras: t.extras } : {}),
        };
        emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({
          chatId: t.chatId, papel: 'assistant', autor: t.autor, texto: question.texto, ferramentas, subagentes, ...(tarefas && { tarefas }), pergunta: question.pergunta, uso: messageUsage(uso, acoes), ...meta, ...(await arquivosDoTurno()),
        }, pause) });
        return { texto: question.texto, respostas: {}, pergunta: question.pergunta };
      }
      const r = t.planner ? { texto, respostas: answers.respostas } : answers;
      const respostas = Object.keys(r.respostas).length ? r.respostas as Record<string, string | number | boolean> : undefined;
      emit({ tipo: 'mensagem', chatId: t.chatId, mensagem: store.addMessage({ chatId: t.chatId, papel: 'assistant', autor: t.autor, texto: r.texto, ferramentas, subagentes, ...(tarefas && { tarefas }), respostas, proposta, uso: messageUsage(uso, acoes), ...meta, ...(await arquivosDoTurno()) }, t.pausa ? null : undefined) });
      return r;
    }
    } finally {
      navegador?.release();
      doAgentOps?.release();
      ponte?.cleanup();
    }
  }

  /**
   * Skills do AgentOps chamadas com /nome: no Claude com a ponte de skills o próprio CLI roda a skill (nada nas instruções);
   * no Codex, ou sem a ponte, o texto delas entra nas instruções do turno.
   */
  private mentioned(motor: EngineName, texto: string, skills: Skill[], jaTem: string[]): string {
    return motor === 'claude' && this.deps.skillBridge ? '' : extraSkillsInstructions(texto, skills, jaTem);
  }

  /** Nível do turno: o teto da máquina (Contas). A permissão é de quem usa o AgentOps, não do agente. */
  private permission(): PermissionLevel {
    return this.deps.permissionCeiling?.() ?? 'editar';
  }

  private fail(chatId: string, texto: string): void {
    this.deps.emit({ tipo: 'mensagem', chatId, mensagem: this.deps.store.addMessage({ chatId, papel: 'error', texto }) });
  }
}

export function titleFrom(texto: string): string {
  const line = texto.trim().split('\n')[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line || 'Nova conversa';
}
