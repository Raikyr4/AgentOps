// Leitura e escrita de agentes, skills e workflows do repositório de configuração da equipe.
//
//   <repo>/agents/<nome>.md          frontmatter (nome, titulo?, motor, modelo, skills) + instruções
//   <repo>/skills/**/SKILL.md        frontmatter opcional (name/description) + conteúdo
//   <repo>/plugins/*/skills/**/SKILL.md  idem, no layout de plugin do Claude Code (skills/<área>/<nome>)
//   <repo>/workflows/<nome>.yaml     nome, descricao? + passos [{ agente, se?, motor?, modelo?, esforco?, instrucao?, recebe?, respostas? }]

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { Document, isScalar, parse as parseYaml, stringify as stringifyYaml, visit } from 'yaml';
import {
  conditionFields, conditionToYaml, describeCondition, fieldsToYaml, fromTemplate, parseCondition, parseFields, parseRecebe,
  RECEBE, RECEBE_PADRAO, ruleProblem, type AnswerField, type Condition, type Recebe,
} from './workflow.ts';
import type { EngineName } from '../engine/types.ts';
import type { AgentLogs } from '../shared/logs.ts';
import type { AgentSonar, SonarSeverity, SonarType } from '../shared/sonar.ts';
import { SONAR_SEVERITIES, SONAR_TYPES } from '../shared/sonar.ts';
import { agentBrowserYaml, parseAgentBrowser, type AgentBrowser } from '../shared/browser.ts';

/** Onde o item mora quando a configuração junta várias pastas (`readLibraries`). */
export interface Origin {
  /** Pasta escolhida pelo usuário (a do projeto ou a do repositório da equipe). */
  origem?: string;
  /** Caminho do arquivo relativo a essa pasta, para mostrar (ex.: .agentops/agents/backend.md). */
  local?: string;
}

export interface Agent extends Origin {
  nome: string;
  /** Nome de exibição (ex.: "Time · Scrum Master"). Sem valor, aparece o nome. */
  titulo?: string;
  motor: EngineName;
  modelo?: string;
  /** Esforço (low, medium, high, xhigh, max...). Sem valor, o padrão do CLI. */
  esforco?: string;
  /** Permissão que o agente pede (leitura, editar, comandos, total). Vale o menor entre isto e o teto da máquina. */
  /** Rosto do avatar: forma, cor e humor (expressão). Sem valor, sai do nome. */
  rosto?: string;
  cor?: string;
  humor?: string;
  skills: string[];
  /** Contexto dos logs de produção que entra nas instruções (caçar bugs ou prevenir). */
  logs?: AgentLogs;
  /** Apontamentos do SonarQube que entram nas instruções. */
  sonar?: AgentSonar;
  /** Navegador embutido do AgentOps (sites liberados). */
  navegador?: AgentBrowser;
  /** Base de casos da pasta do agente (`casos/`): buscar, ler e gravar fichas. */
  casos?: boolean;
  /** Claude in Chrome: a extensão do Chrome desta máquina, com os logins de lá (só no motor Claude). */
  chrome?: boolean;
  /** Teto do turno (ações do agente principal). Passou, o AgentOps para o turno. */
  limite?: AgentLimit;
  instrucoes: string;
  /** Caminho relativo ao repositório. */
  arquivo: string;
}

/** `limite: 40` ou `limite: { acoes: 40 }`: quantas ações (ferramentas) o agente principal faz num turno. */
export interface AgentLimit {
  acoes?: number;
}

export const LIMITE_ACOES_MIN = 5;
export const LIMITE_ACOES_MAX = 1000;

export function parseAgentLimit(v: unknown): AgentLimit | undefined {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { acoes: v };
  const n = Number(o.acoes);
  if (!Number.isFinite(n) || n < 1) return undefined;
  return { acoes: Math.min(Math.max(Math.round(n), LIMITE_ACOES_MIN), LIMITE_ACOES_MAX) };
}

const parseYes = (v: unknown) => v === true || (typeof v === 'string' && /^(sim|true|yes|on)$/i.test(v.trim()));

export interface Skill extends Origin {
  nome: string;
  descricao?: string;
  conteudo: string;
  /** Pasta da skill (absoluta): arquivos citados no SKILL.md ficam aqui. */
  pasta: string;
  /** Caminho relativo ao repositório, com barras normais. */
  arquivo: string;
  /** Pasta de agrupamento (ex.: "back" em skills/back/<nome>), quando houver. */
  grupo?: string;
  /** Nome do plugin, quando a skill vem de plugins/<plugin>/skills. */
  plugin?: string;
  /** Arquivos de apoio (scripts, referências), relativos à pasta da skill. */
  apoio?: string[];
}

export interface WorkflowStep {
  agente: string;
  /** Motor só deste passo; sem valor, o do agente (o modelo e o esforço do agente valem só no motor dele). */
  motor?: EngineName;
  modelo?: string;
  esforco?: string;
  /** Instrução própria do passo (texto normal). Vazio: só o que ele recebe. */
  instrucao?: string;
  /** O que vai junto da instrução. Sem valor: pedido + saída anterior. */
  recebe?: Recebe[];
  /** Campos que o agente devolve no fim (bloco JSON), para os passos seguintes usarem. */
  respostas?: AnswerField[];
  /** Condição sobre as respostas anteriores: falsa, o passo é pulado. */
  se?: Condition;
}

export interface Workflow extends Origin {
  nome: string;
  descricao?: string;
  passos: WorkflowStep[];
  arquivo: string;
}

export interface ConfigProblem {
  origem?: string;
  arquivo: string;
  mensagem: string;
}

export interface Config {
  agents: Agent[];
  skills: Skill[];
  workflows: Workflow[];
  problemas: ConfigProblem[];
}

export const NOME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ENGINES: EngineName[] = ['claude', 'codex'];

/** Separa o frontmatter YAML (entre `---`) do corpo em markdown. */
export function splitFrontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
  if (!m) return { data: {}, body: src };
  const data = parseYaml(m[1]!) as unknown;
  return {
    data: data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {},
    body: src.slice(m[0].length),
  };
}

function str(v: unknown): string | undefined {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number') return String(v);
  return undefined;
}

function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter((s): s is string => !!s);
  const s = str(v);
  return s ? s.split(',').map((x) => x.trim()).filter(Boolean) : [];
}

export function parseAgent(text: string, arquivo: string): Agent {
  const { data, body } = splitFrontmatter(text);
  const fallback = arquivo.replace(/^.*[\\/]/, '').replace(/\.md$/i, '');
  const motor = (str(data.motor) ?? 'claude').toLowerCase();
  if (!ENGINES.includes(motor as EngineName)) throw new Error(`motor "${motor}" inválido (use claude ou codex)`);
  return {
    nome: str(data.nome) ?? fallback,
    ...(str(data.titulo) ? { titulo: str(data.titulo) } : {}),
    motor: motor as EngineName,
    modelo: str(data.modelo),
    ...(str(data.esforco) ? { esforco: str(data.esforco) } : {}),
    ...(str(data.rosto) ? { rosto: str(data.rosto) } : {}),
    ...(str(data.cor) ? { cor: str(data.cor) } : {}),
    ...(str(data.humor) ? { humor: str(data.humor) } : {}),
    skills: list(data.skills),
    ...(parseAgentLogs(data.logs) ? { logs: parseAgentLogs(data.logs) } : {}),
    ...(parseAgentSonar(data.sonar) ? { sonar: parseAgentSonar(data.sonar) } : {}),
    ...(parseAgentBrowser(data.navegador) ? { navegador: parseAgentBrowser(data.navegador) } : {}),
    ...(parseYes(data.casos) ? { casos: true } : {}),
    ...(parseYes(data.chrome) ? { chrome: true } : {}),
    ...(parseAgentLimit(data.limite) ? { limite: parseAgentLimit(data.limite) } : {}),
    instrucoes: body.trim(),
    arquivo,
  };
}

/**
 * `logs: erros` (ou `prevencao`), ou `logs: { modo: erros, horas: 48, max: 5, ambientes: [SUL, OES] }`.
 * Valor desconhecido é ignorado: o agente roda sem o contexto dos logs.
 */
export function parseAgentLogs(v: unknown): AgentLogs | undefined {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { modo: v };
  const modo = str(o.modo)?.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (modo !== 'erros' && modo !== 'prevencao' && modo !== 'consulta') return undefined;
  const num = (x: unknown, max: number) => {
    const n = Number(x);
    return Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), max) : undefined;
  };
  const horas = num(o.horas, 24 * 30);
  const maxErros = num(o.max, 25);
  const lista = Array.isArray(o.ambientes) ? o.ambientes : o.ambientes != null ? [o.ambientes] : [];
  const ambientes = [...new Set(lista.map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '')).filter(Boolean))].slice(0, 40);
  return { modo, ...(horas ? { horas } : {}), ...(maxErros ? { max: maxErros } : {}), ...(ambientes.length ? { ambientes } : {}) };
}

/**
 * `sonar: sim` (projeto ligado à pasta da conversa, bugs e vulnerabilidades de alto para cima) ou
 * `sonar: { projeto: vendas-api, tipos: [BUG, CODE_SMELL], severidade: CRITICAL, max: 10 }`.
 * `sonar: nao` (ou valor desconhecido) desliga.
 */
export function parseAgentSonar(v: unknown): AgentSonar | undefined {
  if (v === true || (typeof v === 'string' && /^(sim|true|yes|on)$/i.test(v.trim()))) return {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const projeto = str(o.projeto);
  const lista = Array.isArray(o.tipos) ? o.tipos : o.tipos != null ? [o.tipos] : [];
  const tipos = [...new Set(lista.map((t) => String(t).trim().toUpperCase().replace(/[\s-]+/g, '_')))].filter((t): t is SonarType => (SONAR_TYPES as string[]).includes(t));
  const sev = str(o.severidade)?.toUpperCase();
  const severidade = sev && (SONAR_SEVERITIES as string[]).includes(sev) ? (sev as SonarSeverity) : undefined;
  const n = Number(o.max);
  const max = Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 50) : undefined;
  return { ...(projeto ? { projeto } : {}), ...(tipos.length ? { tipos } : {}), ...(severidade ? { severidade } : {}), ...(max ? { max } : {}) };
}

export function serializeAgent(a: AgentInput): string {
  const lines = ['---', `nome: ${a.nome}`];
  if (a.titulo?.trim()) lines.push(`titulo: ${yamlScalar(a.titulo.trim())}`);
  lines.push(`motor: ${a.motor}`);
  if (a.modelo?.trim()) lines.push(`modelo: ${yamlScalar(a.modelo.trim())}`);
  if (a.esforco?.trim()) lines.push(`esforco: ${yamlScalar(a.esforco.trim())}`);
  if (a.rosto?.trim()) lines.push(`rosto: ${yamlScalar(a.rosto.trim())}`);
  if (a.cor?.trim()) lines.push(`cor: ${yamlScalar(a.cor.trim())}`);
  if (a.humor?.trim()) lines.push(`humor: ${yamlScalar(a.humor.trim())}`);
  lines.push(`skills: [${a.skills.map(yamlScalar).join(', ')}]`);
  const logs = parseAgentLogs(a.logs);
  if (logs) {
    const extra = [logs.horas ? `horas: ${logs.horas}` : '', logs.max ? `max: ${logs.max}` : '',
      logs.ambientes?.length ? `ambientes: [${logs.ambientes.map(yamlFlow).join(', ')}]` : ''].filter(Boolean);
    lines.push(extra.length ? `logs: { modo: ${logs.modo}, ${extra.join(', ')} }` : `logs: ${logs.modo}`);
  }
  const sonar = a.sonar ? parseAgentSonar(a.sonar) : undefined;
  if (sonar) {
    const extra = [sonar.projeto ? `projeto: ${yamlFlow(sonar.projeto)}` : '', sonar.tipos?.length ? `tipos: [${sonar.tipos.join(', ')}]` : '',
      sonar.severidade ? `severidade: ${sonar.severidade}` : '', sonar.max ? `max: ${sonar.max}` : ''].filter(Boolean);
    lines.push(extra.length ? `sonar: { ${extra.join(', ')} }` : 'sonar: sim');
  }
  const navegador = a.navegador ? parseAgentBrowser(a.navegador) : undefined;
  if (navegador) lines.push(agentBrowserYaml(navegador));
  if (a.casos) lines.push('casos: sim');
  if (a.chrome) lines.push('chrome: sim');
  const limite = a.limite ? parseAgentLimit(a.limite) : undefined;
  if (limite?.acoes) lines.push(`limite: { acoes: ${limite.acoes} }`);
  lines.push('---', '');
  return lines.join('\n') + a.instrucoes.trim() + '\n';
}

function yamlScalar(s: string): string {
  return /^[\w./-]+$/.test(s) ? s : JSON.stringify(s);
}

/** Valor dentro de uma lista ou mapa em linha: só letras, números, ponto, hífen e _ ficam sem aspas. */
function yamlFlow(s: string): string {
  return /^[A-Za-z_][\w.-]*$/.test(s) && !/^(true|false|null|yes|no|on|off)$/i.test(s) ? s : JSON.stringify(s);
}

export function parseSkill(text: string, nome: string, pasta: string, arquivo: string): Skill {
  const { data, body } = splitFrontmatter(text);
  return {
    nome: str(data.name) ?? str(data.nome) ?? nome,
    descricao: str(data.description) ?? str(data.descricao),
    conteudo: body.trim(),
    pasta,
    arquivo,
    apoio: [],
  };
}

const SKIP_DIRS = new Set(['node_modules', '__pycache__', '.git']);

/** Pastas onde ficam as skills: skills/ e plugins/<plugin>/skills/. */
export function skillRoots(root: string): { dir: string; plugin?: string }[] {
  const out: { dir: string; plugin?: string }[] = [{ dir: join(root, 'skills') }];
  for (const p of files(join(root, 'plugins'), /^[^.]/)) {
    const dir = join(root, 'plugins', p, 'skills');
    if (existsSync(dir)) out.push({ dir, plugin: p });
  }
  return out;
}

/** Pastas versionadas que o AgentOps lê e grava (para o "Enviar"). */
export function configPaths(root: string): string[] {
  return ['agents', 'workflows', 'casos', ...skillRoots(root).map((r) => toRel(root, r.dir))].filter((p) => existsSync(join(root, p)));
}

function toRel(root: string, abs: string): string {
  return relative(root, abs).split(/[\\/]/).join('/');
}

/** Pastas com SKILL.md dentro de `dir`, em qualquer profundidade. Uma skill não tem skill dentro. */
function findSkillDirs(dir: string, depth = 0): string[] {
  if (depth > 6) return [];
  if (existsSync(join(dir, 'SKILL.md'))) return [dir];
  const out: string[] = [];
  for (const d of files(dir, /^[^.]/)) {
    if (SKIP_DIRS.has(d)) continue;
    const sub = join(dir, d);
    try {
      if (!statSync(sub).isDirectory()) continue;
    } catch {
      continue;
    }
    out.push(...findSkillDirs(sub, depth + 1));
  }
  return out;
}

/** Arquivos de apoio da skill (tudo menos o SKILL.md), relativos à pasta. */
function supportFiles(dir: string, base = dir, depth = 0): string[] {
  if (depth > 4) return [];
  const out: string[] = [];
  for (const f of files(dir, /^[^.]/)) {
    if (SKIP_DIRS.has(f)) continue;
    const abs = join(dir, f);
    try {
      if (statSync(abs).isDirectory()) out.push(...supportFiles(abs, base, depth + 1));
      else if (!(depth === 0 && f === 'SKILL.md') && !/\.pyc$/i.test(f)) out.push(toRel(base, abs));
    } catch { /* arquivo sumiu no meio da leitura */ }
  }
  return out.slice(0, 200);
}

export function parseWorkflow(text: string, arquivo: string): Workflow {
  const data = parseYaml(text.replace(/^\uFEFF/, '')) as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') throw new Error('arquivo vazio ou inválido');
  const fallback = arquivo.replace(/^.*[\\/]/, '').replace(/\.ya?ml$/i, '');
  const passosRaw = Array.isArray(data.passos) ? data.passos : [];
  const passos: WorkflowStep[] = passosRaw.map((p, i) => {
    if (typeof p === 'string') return { agente: p };
    const agente = str((p as Record<string, unknown>)?.agente);
    if (!agente) throw new Error(`passo ${i + 1} sem "agente"`);
    const r = p as Record<string, unknown>;
    const at = (fn: () => unknown) => {
      try { return fn(); } catch (err) { throw new Error(`passo ${i + 1}: ${(err as Error).message}`); }
    };
    let instrucao = typeof r.instrucao === 'string' ? r.instrucao : undefined;
    let recebe = at(() => parseRecebe(r.recebe)) as Recebe[] | undefined;
    // Formato antigo: tarefa com {{variáveis}}.
    if (instrucao === undefined && typeof r.tarefa === 'string' && r.tarefa.trim()) {
      const conv = fromTemplate(r.tarefa);
      instrucao = conv.instrucao;
      recebe ??= conv.recebe;
    }
    const motor = str(r.motor);
    if (motor && !ENGINES.includes(motor as EngineName)) throw new Error(`passo ${i + 1}: motor "${motor}" inválido (use claude ou codex)`);
    return cleanStep({
      agente, motor: motor as EngineName | undefined, modelo: str(r.modelo), esforco: str(r.esforco), instrucao, recebe,
      respostas: r.respostas === undefined ? undefined : at(() => parseFields(r.respostas)) as AnswerField[],
      se: at(() => {
        try { return parseCondition(r.se); } catch (err) { throw new Error(`condição inválida, ${(err as Error).message}`); }
      }) as Condition | undefined,
    });
  });
  return { nome: str(data.nome) ?? fallback, descricao: str(data.descricao), passos, arquivo };
}

export function serializeWorkflow(w: Pick<Workflow, 'nome' | 'passos'> & { descricao?: string }): string {
  const out: Record<string, unknown> = { nome: w.nome };
  if (w.descricao?.trim()) out.descricao = w.descricao.trim();
  out.passos = w.passos.map((p) => {
    const c = cleanStep(p);
    // Passo simples continua curto no YAML; os campos ficam numa ordem fixa e legível.
    const o: Record<string, unknown> = { agente: c.agente };
    if (c.se) o.se = conditionToYaml(c.se);
    if (c.motor) o.motor = c.motor;
    if (c.modelo) o.modelo = c.modelo;
    if (c.esforco) o.esforco = c.esforco;
    // Termina em quebra de linha para o YAML usar o bloco "|" (texto legível no Git).
    if (c.instrucao) o.instrucao = `${c.instrucao}\n`;
    if (c.recebe) o.recebe = c.recebe;
    if (c.respostas?.length) o.respostas = fieldsToYaml(c.respostas);
    return o;
  });
  // Listas só de valores (opções, recebe) ficam numa linha: `status: [aprovado, reprovado]`.
  const doc = new Document(out);
  visit(doc, { Seq: (_, node) => { if (node.items.every(isScalar)) node.flow = true; } });
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Passo sem campos vazios: só o que foi escolhido vai para o YAML. `recebe` igual ao padrão some. */
export function cleanStep(p: WorkflowStep): WorkflowStep {
  const out: WorkflowStep = { agente: p.agente };
  if (p.motor) out.motor = p.motor;
  if (p.modelo?.trim()) out.modelo = p.modelo.trim();
  if (p.esforco?.trim()) out.esforco = p.esforco.trim();
  if (p.instrucao?.trim()) out.instrucao = p.instrucao.trim();
  if (p.recebe) {
    const r = RECEBE.filter((x) => p.recebe!.includes(x));
    if (!sameList(r, RECEBE_PADRAO)) out.recebe = r;
  }
  if (p.respostas?.length) {
    out.respostas = p.respostas.map((f) => (f.tipo === 'opcoes' ? { nome: f.nome, tipo: f.tipo, opcoes: [...(f.opcoes ?? [])] } : { nome: f.nome, tipo: f.tipo }));
  }
  if (p.se && (p.se.expressao?.trim() || p.se.regras.length)) {
    out.se = p.se.expressao?.trim()
      ? { modo: 'todas', regras: [], expressao: p.se.expressao.trim() }
      : { modo: p.se.modo, regras: p.se.regras.map((r) => ({ campo: r.campo, op: r.op, valor: r.valor })) };
  }
  return out;
}

function files(dir: string, re: RegExp): string[] {
  try {
    return readdirSync(dir).filter((f) => re.test(f)).sort();
  } catch {
    return [];
  }
}

/** Lê tudo do repositório. Arquivo com problema não derruba os outros: vai para `problemas`. */
export function readConfig(root: string): Config {
  const cfg = readConfigFiles(root);
  cfg.problemas.push(...crossProblems(cfg));
  return cfg;
}

/** Só os arquivos (e nomes repetidos), sem conferir as referências entre eles. */
export function readConfigFiles(root: string): Config {
  const cfg: Config = { agents: [], skills: [], workflows: [], problemas: [] };
  const attempt = (arquivo: string, fn: () => void) => {
    try {
      fn();
    } catch (err) {
      cfg.problemas.push({ arquivo, mensagem: (err as Error).message });
    }
  };

  for (const f of files(join(root, 'agents'), /\.md$/i)) {
    const arquivo = `agents/${f}`;
    attempt(arquivo, () => cfg.agents.push(parseAgent(readFileSync(join(root, arquivo), 'utf8'), arquivo)));
  }
  for (const { dir, plugin } of skillRoots(root)) {
    for (const pasta of findSkillDirs(dir)) {
      if (pasta === dir) continue; // SKILL.md solto na raiz de skills/ não é uma skill com pasta
      const arquivo = `${toRel(root, pasta)}/SKILL.md`;
      const grupo = toRel(dir, dirname(pasta)) || undefined;
      attempt(arquivo, () => cfg.skills.push({
        ...parseSkill(readFileSync(join(pasta, 'SKILL.md'), 'utf8'), basename(pasta), pasta, arquivo),
        ...(grupo && grupo !== '.' ? { grupo } : {}),
        ...(plugin ? { plugin } : {}),
        apoio: supportFiles(pasta),
      }));
    }
  }
  for (const f of files(join(root, 'workflows'), /\.ya?ml$/i)) {
    const arquivo = `workflows/${f}`;
    attempt(arquivo, () => cfg.workflows.push(parseWorkflow(readFileSync(join(root, arquivo), 'utf8'), arquivo)));
  }

  const dup = (kind: string, names: string[]) => {
    const seen = new Set<string>();
    for (const n of names) {
      if (seen.has(n)) cfg.problemas.push({ arquivo: kind, mensagem: `nome repetido: "${n}"` });
      seen.add(n);
    }
  };
  dup('agents', cfg.agents.map((a) => a.nome));
  dup('skills', cfg.skills.map((k) => k.nome));
  dup('workflows', cfg.workflows.map((w) => w.nome));
  return cfg;
}

/** Skill citada por agente que não existe e workflow com problema (agente, campo ou regra). */
export function crossProblems(cfg: Config): ConfigProblem[] {
  const out: ConfigProblem[] = [];
  const at = (x: Origin & { arquivo: string }) => ({ arquivo: x.arquivo, ...(x.origem ? { origem: x.origem } : {}) });
  for (const a of cfg.agents) {
    for (const s of a.skills) {
      if (!cfg.skills.some((k) => k.nome === s)) out.push({ ...at(a), mensagem: `skill "${s}" não existe` });
    }
  }
  for (const w of cfg.workflows) out.push(...workflowProblems(w, cfg.agents).map((mensagem) => ({ ...at(w), mensagem })));
  return out;
}

/**
 * Problemas de um workflow que só aparecem ao rodar: agente apagado, regra que cita um campo que
 * nenhum passo anterior responde, ou que não combina com o tipo do campo.
 */
export function workflowProblems(w: Pick<Workflow, 'passos'>, agents: Pick<Agent, 'nome'>[]): string[] {
  const out: string[] = [];
  if (!w.passos.length) out.push('o workflow não tem passos');
  const conhecidos = new Map<string, AnswerField>();
  for (const [i, p] of w.passos.entries()) {
    const n = i + 1;
    if (!agents.some((a) => a.nome === p.agente)) out.push(`passo ${n}: agente "${p.agente}" não existe`);
    if (p.se?.expressao) {
      try {
        const faltam = conditionFields(p.se).filter((f) => !conhecidos.has(f));
        if (faltam.length) out.push(`passo ${n}: a condição \`se ${p.se.expressao}\` usa ${faltam.map((f) => `"${f}"`).join(', ')}, que nenhum passo anterior responde`);
      } catch (err) {
        out.push(`passo ${n}: condição inválida, ${(err as Error).message}`);
      }
    } else {
      for (const r of p.se?.regras ?? []) {
        const problema = ruleProblem(r, conhecidos.get(r.campo));
        if (problema) out.push(`passo ${n}: na condição "${describeCondition({ modo: 'todas', regras: [r] })}", ${problema}`);
      }
    }
    for (const f of p.respostas ?? []) conhecidos.set(f.nome, f);
  }
  return out;
}

export interface AgentInput {
  nome: string;
  titulo?: string;
  motor: EngineName;
  modelo?: string;
  esforco?: string;
  rosto?: string;
  cor?: string;
  humor?: string;
  skills: string[];
  logs?: AgentLogs;
  sonar?: AgentSonar;
  navegador?: AgentBrowser;
  casos?: boolean;
  chrome?: boolean;
  limite?: AgentLimit;
  instrucoes: string;
}

function checkName(nome: string): void {
  if (!NOME_RE.test(nome)) throw new Error('Nome inválido: use letras minúsculas, números, hífen ou _.');
}

/** Grava o agente em agents/<nome>.md. `antigo` é o arquivo anterior, para renomear. */
export function saveAgent(root: string, a: AgentInput, antigo?: string): string {
  checkName(a.nome);
  if (!ENGINES.includes(a.motor)) throw new Error('Motor inválido.');
  const arquivo = `agents/${a.nome}.md`;
  if (arquivo !== antigo && existsSync(join(root, arquivo))) throw new Error(`Já existe um agente "${a.nome}".`);
  mkdirSync(join(root, 'agents'), { recursive: true });
  writeFileSync(join(root, arquivo), serializeAgent(a), 'utf8');
  if (antigo && antigo !== arquivo) rmSync(join(root, antigo), { force: true });
  return arquivo;
}

export function saveWorkflow(root: string, w: { nome: string; descricao?: string; passos: WorkflowStep[] }, antigo?: string): string {
  checkName(w.nome);
  if (!w.passos.length) throw new Error('O workflow precisa de pelo menos um passo.');
  for (const [i, p] of w.passos.entries()) {
    if (!p.agente) throw new Error('Todo passo precisa de um agente.');
    if (p.se?.expressao) {
      try { conditionFields(p.se); } catch (err) { throw new Error(`Passo ${i + 1}: condição inválida, ${(err as Error).message}.`); }
    }
    for (const f of p.respostas ?? []) {
      if (f.tipo === 'opcoes' && !f.opcoes?.length) throw new Error(`Passo ${i + 1}: o campo "${f.nome}" precisa de pelo menos uma opção.`);
    }
  }
  const arquivo = `workflows/${w.nome}.yaml`;
  if (arquivo !== antigo && existsSync(join(root, arquivo))) throw new Error(`Já existe um workflow "${w.nome}".`);
  mkdirSync(join(root, 'workflows'), { recursive: true });
  writeFileSync(join(root, arquivo), serializeWorkflow(w), { encoding: 'utf8', flag: arquivo === antigo ? 'w' : 'wx' });
  if (antigo && antigo !== arquivo) rmSync(join(root, antigo), { force: true });
  return arquivo;
}

export interface SkillInput {
  nome: string;
  descricao?: string;
  conteudo: string;
}

/**
 * Grava a skill. Nova: skills/<nome>/SKILL.md. Existente (`antigo` = arquivo do SKILL.md): reescreve no
 * mesmo lugar, mantendo as outras chaves do frontmatter; trocar o nome renomeia a pasta.
 */
export function saveSkill(root: string, k: SkillInput, antigo?: string): string {
  checkName(k.nome);
  let pasta: string;
  let data: Record<string, unknown> = {};
  if (antigo) {
    const atual = skillDirOf(root, antigo);
    if (existsSync(join(atual, 'SKILL.md'))) data = splitFrontmatter(readFileSync(join(atual, 'SKILL.md'), 'utf8')).data;
    pasta = basename(atual) === k.nome ? atual : join(dirname(atual), k.nome);
    if (pasta !== atual) {
      if (existsSync(pasta)) throw new Error(`Já existe a pasta ${toRel(root, pasta)}.`);
      renameSync(atual, pasta);
    }
  } else {
    pasta = join(root, 'skills', k.nome);
    if (existsSync(join(pasta, 'SKILL.md'))) throw new Error(`Já existe uma skill "${k.nome}".`);
  }
  // Chaves do Claude Code (name/description) primeiro; o resto do frontmatter fica como estava.
  delete data.nome;
  delete data.descricao;
  const { name: _n, description: _d, ...resto } = data;
  const fm: Record<string, unknown> = { name: k.nome };
  if (k.descricao?.trim()) fm.description = k.descricao.trim().replace(/\s*\n\s*/g, ' ');
  Object.assign(fm, resto);
  mkdirSync(pasta, { recursive: true });
  const text = `---\n${stringifyYaml(fm, { lineWidth: 0 }).trimEnd()}\n---\n\n${k.conteudo.trim()}\n`;
  writeFileSync(join(pasta, 'SKILL.md'), text, 'utf8');
  return `${toRel(root, pasta)}/SKILL.md`;
}

/** Apaga a pasta inteira da skill (SKILL.md, scripts e referências). */
export function deleteSkill(root: string, arquivo: string): void {
  rmSync(skillDirOf(root, arquivo), { recursive: true, force: true });
}

/** Pasta da skill a partir do arquivo SKILL.md, conferindo que fica dentro de uma pasta de skills do repositório. */
function skillDirOf(root: string, arquivo: string): string {
  if (!/(^|\/)SKILL\.md$/.test(arquivo) || arquivo.split('/').includes('..')) throw new Error('Arquivo de skill inválido.');
  const pasta = dirname(join(root, arquivo));
  const dentro = skillRoots(root).some((r) => {
    const rel = relative(r.dir, pasta);
    return !!rel && !rel.startsWith('..') && !/^[a-z]:/i.test(rel);
  });
  if (!dentro) throw new Error('Arquivo fora das pastas de skills do repositório.');
  return pasta;
}

export function deleteFile(root: string, arquivo: string): void {
  if (!/^(agents|workflows)\/[^\\/]+\.(md|ya?ml)$/i.test(arquivo)) throw new Error('Arquivo fora do repositório de configuração.');
  rmSync(join(root, arquivo), { force: true });
}

export interface ConfigChanges {
  agents: { adicionados: string[]; removidos: string[]; alterados: string[] };
  skills: { adicionados: string[]; removidos: string[]; alterados: string[] };
  workflows: { adicionados: string[]; removidos: string[]; alterados: string[] };
}

function diffBy<T extends { nome: string }>(a: T[], b: T[], key: (x: T) => string) {
  const before = new Map(a.map((x) => [x.nome, key(x)]));
  const after = new Map(b.map((x) => [x.nome, key(x)]));
  return {
    adicionados: [...after.keys()].filter((n) => !before.has(n)),
    removidos: [...before.keys()].filter((n) => !after.has(n)),
    alterados: [...after.keys()].filter((n) => before.has(n) && before.get(n) !== after.get(n)),
  };
}

/** O que mudou entre duas leituras do repositório. */
export function diffConfig(a: Config, b: Config): ConfigChanges {
  return {
    agents: diffBy(a.agents, b.agents, (x) => JSON.stringify([x.titulo, x.motor, x.modelo, x.esforco, x.rosto, x.cor, x.humor, x.skills, x.logs, x.sonar, x.navegador, x.casos, x.chrome, x.limite, x.instrucoes])),
    skills: diffBy(a.skills, b.skills, (x) => JSON.stringify([x.descricao, x.conteudo, x.apoio])),
    workflows: diffBy(a.workflows, b.workflows, (x) => JSON.stringify([x.descricao, x.passos])),
  };
}

export function countChanges(c: ConfigChanges): number {
  return [c.agents, c.skills, c.workflows].reduce((n, g) => n + g.adicionados.length + g.removidos.length + g.alterados.length, 0);
}
