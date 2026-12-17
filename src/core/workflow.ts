// Workflow sequencial com condições. Cada passo tem:
// - uma instrução própria (texto normal, sem variáveis) e a lista do que recebe junto
//   (pedido original, saída do passo anterior, respostas dos passos anteriores);
// - respostas estruturadas que o agente devolve num bloco JSON (campos com tipo);
// - uma condição montada com regras ("campo operador valor", todas ou alguma).
// Sem ramificações nem laços: a fila é sempre a mesma.
//
// O formato antigo (tarefa com {{variáveis}} e `se` como expressão de texto) ainda é lido:
// a tarefa vira instrução + recebe, e a expressão vira regras quando dá (senão fica como está).

export type FieldType = 'texto' | 'sim/nao' | 'numero' | 'opcoes';
export type AnswerValue = string | number | boolean;
export type Vars = Record<string, AnswerValue | undefined>;

export interface AnswerField {
  nome: string;
  tipo: FieldType;
  /** Valores aceitos, quando o tipo é `opcoes`. */
  opcoes?: string[];
}

/** O que o passo recebe junto da instrução. */
export type Recebe = 'pedido' | 'anterior' | 'respostas';
export const RECEBE: Recebe[] = ['pedido', 'anterior', 'respostas'];
/** Sem `recebe` no arquivo: o pedido e a saída anterior. */
export const RECEBE_PADRAO: Recebe[] = ['pedido', 'anterior'];

export type Operator = '=' | '!=' | '>' | '>=' | '<' | '<=';
export const OPERATORS: Operator[] = ['=', '!=', '>', '>=', '<', '<='];

export interface Rule {
  campo: string;
  op: Operator;
  valor: AnswerValue;
}

/**
 * Condição de um passo: regras ligadas por "todas" ou "alguma". `expressao` só existe quando veio
 * do formato antigo e não deu para converter (mistura de e/ou); o editor mostra e deixa refazer.
 */
export interface Condition {
  modo: 'todas' | 'alguma';
  regras: Rule[];
  expressao?: string;
}

export const FIELD_TYPES: FieldType[] = ['sim/nao', 'numero', 'opcoes', 'texto'];
export const FIELD_RE = /^[a-z_][a-z0-9_]{0,39}$/;
/** Nomes que não podem ser campos de resposta. */
export const RESERVED_FIELDS = ['pedido', 'anterior', 'respostas'];

const fold = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Aceita "sim/não", "yes/no", "boolean", "number", "text"... e devolve o tipo do AgentOps. */
export function normalizeType(raw: unknown): FieldType {
  const t = fold(String(raw ?? ''));
  if (/^(sim\/nao|yes\/no|bool(ean)?|s\/n)$/.test(t)) return 'sim/nao';
  if (/^(numero|number|int|float)$/.test(t)) return 'numero';
  return 'texto';
}

/** `respostas:` do YAML: mapa { campo: tipo | [opções] } ou lista ["campo: tipo"]. */
export function parseFields(raw: unknown): AnswerField[] {
  const out: AnswerField[] = [];
  const add = (nome: string, tipo: unknown) => {
    const n = nome.trim();
    if (!FIELD_RE.test(n)) throw new Error(`campo de resposta inválido: "${n}" (use letras minúsculas, números e _)`);
    if (RESERVED_FIELDS.includes(n)) throw new Error(`"${n}" é um nome reservado, escolha outro para o campo`);
    if (out.some((f) => f.nome === n)) return;
    if (Array.isArray(tipo)) {
      const opcoes = [...new Set(tipo.map((o) => String(o ?? '').trim()).filter(Boolean))];
      if (!opcoes.length) throw new Error(`o campo "${n}" tem uma lista de opções vazia`);
      out.push({ nome: n, tipo: 'opcoes', opcoes });
    } else {
      out.push({ nome: n, tipo: normalizeType(tipo) });
    }
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        const [n = '', t] = item.split(':');
        add(n, t);
      } else if (item && typeof item === 'object') {
        for (const [n, t] of Object.entries(item)) add(n, t);
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [n, t] of Object.entries(raw)) add(n, t);
  }
  return out;
}

export function fieldsToYaml(fields: AnswerField[]): Record<string, string | string[]> {
  return Object.fromEntries(fields.map((f) => [f.nome, f.tipo === 'opcoes' ? [...(f.opcoes ?? [])] : f.tipo]));
}

export function formatValue(v: AnswerValue | undefined): string {
  if (v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  return String(v);
}

/** `recebe:` do YAML. Sem a chave: o padrão. Lista vazia: só a instrução. */
export function parseRecebe(raw: unknown): Recebe[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  const list = Array.isArray(raw) ? raw : [raw];
  const out: Recebe[] = [];
  for (const item of list) {
    const k = fold(String(item));
    const r: Recebe | undefined = k === 'pedido' ? 'pedido'
      : /^(anterior|saida|saida_anterior)$/.test(k) ? 'anterior'
        : /^(respostas|respostas_anteriores)$/.test(k) ? 'respostas' : undefined;
    if (!r) throw new Error(`"recebe" não conhece "${item}" (use pedido, anterior, respostas)`);
    if (!out.includes(r)) out.push(r);
  }
  return RECEBE.filter((r) => out.includes(r));
}

/** Instrução que vai no fim do prompt quando o passo pede respostas. */
export function answersInstruction(fields: AnswerField[]): string {
  const exemplo = Object.fromEntries(fields.map((f) => [
    f.nome,
    f.tipo === 'sim/nao' ? true : f.tipo === 'numero' ? 0 : f.tipo === 'opcoes' ? (f.opcoes?.[0] ?? '') : '...',
  ]));
  const desc = (f: AnswerField) => f.tipo === 'sim/nao' ? 'true ou false'
    : f.tipo === 'numero' ? 'número'
      : f.tipo === 'opcoes' ? `exatamente um destes valores: ${(f.opcoes ?? []).map((o) => `"${o}"`).join(', ')}`
        : 'texto curto';
  return [
    '## Respostas para o workflow',
    'Ao terminar, escreva como última coisa da resposta um bloco ```json com exatamente estes campos:',
    ...fields.map((f) => `- ${f.nome}: ${desc(f)}`),
    '',
    '```json',
    JSON.stringify(exemplo),
    '```',
  ].join('\n');
}

const JSON_BLOCK_RE = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/gi;

/**
 * Tira do texto o último bloco JSON e lê os campos pedidos, convertendo para o tipo de cada um.
 * Campo que faltar (ou opção fora da lista) fica de fora: a regra que depende dele dá falso.
 */
export function extractAnswers(texto: string, fields: AnswerField[]): { texto: string; respostas: Vars } {
  if (!fields.length) return { texto, respostas: {} };
  const blocks = [...texto.matchAll(JSON_BLOCK_RE)];
  let obj: Record<string, unknown> | undefined;
  let cut: { start: number; end: number } | undefined;
  for (const m of blocks.reverse()) {
    try {
      const parsed = JSON.parse(m[1]!);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed;
        cut = { start: m.index!, end: m.index! + m[0].length };
        break;
      }
    } catch { /* bloco que não é JSON */ }
  }
  if (!obj) return { texto, respostas: {} };
  const respostas: Vars = {};
  const lower = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  for (const f of fields) {
    const v = coerce(lower[f.nome], f);
    if (v !== undefined) respostas[f.nome] = v;
  }
  const limpo = (texto.slice(0, cut!.start) + texto.slice(cut!.end)).trim();
  return { texto: limpo, respostas };
}

function coerce(v: unknown, f: AnswerField): AnswerValue | undefined {
  if (v === undefined || v === null) return undefined;
  if (f.tipo === 'sim/nao') return parseBool(v);
  if (f.tipo === 'numero') {
    const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : undefined;
  }
  if (f.tipo === 'opcoes') return (f.opcoes ?? []).find((o) => fold(o) === fold(String(v)));
  return typeof v === 'string' ? v : JSON.stringify(v);
}

function parseBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  const s = fold(String(v));
  if (['true', 'sim', 'yes', 's', 'y', '1'].includes(s)) return true;
  if (['false', 'nao', 'no', 'n', '0'].includes(s)) return false;
  return undefined;
}

// Condições --------------------------------------------------------------------------------------
//
// YAML:
//   se:
//     todas:                 # ou "alguma"
//       - corrigido: sim
//       - arquivos: "> 0"    # operadores: = != > >= < <= (sem operador: igual)
//       - status: aprovado
//   se: { corrigido: sim }   # mapa direto = todas
//   se: "a e b"              # formato antigo (texto): convertido quando dá

const OP_PREFIX = /^(!=|==|>=|<=|=|>|<)\s*(.*)$/;

/** Valor de uma regra no YAML: `sim`, `3`, `aprovado`, `"> 0"`, `"!= reprovado"`. */
function parseRuleValue(raw: unknown): { op: Operator; valor: AnswerValue } {
  if (typeof raw === 'boolean' || typeof raw === 'number') return { op: '=', valor: raw };
  const s = String(raw ?? '').trim();
  const m = s.match(OP_PREFIX);
  const op = (m ? (m[1] === '==' ? '=' : m[1]) : '=') as Operator;
  return { op, valor: parseLiteral(m ? m[2]!.trim() : s) };
}

function ruleValueToYaml(r: Rule): AnswerValue {
  const v = typeof r.valor === 'boolean' ? (r.valor ? 'sim' : 'não') : r.valor;
  return r.op === '=' ? v : `${r.op} ${v}`;
}

function parseRuleList(raw: unknown, onde: string): Rule[] {
  const items = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.entries(raw).map(([k, v]) => ({ [k]: v })) : null;
  if (!items) throw new Error(`"${onde}" precisa ser uma lista de regras`);
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`regra inválida em "${onde}": use "- campo: valor"`);
    const entries = Object.entries(item as Record<string, unknown>);
    if (entries.length !== 1) throw new Error(`cada regra em "${onde}" tem um campo só ("- campo: valor")`);
    const [campo, valor] = entries[0]!;
    const c = campo.trim().toLowerCase();
    if (!/^[a-z_][a-z0-9_]*$/.test(c)) throw new Error(`campo inválido na condição: "${campo}"`);
    return { campo: c, ...parseRuleValue(valor) };
  });
}

/** `se:` do YAML (novo ou antigo) para a condição. */
export function parseCondition(raw: unknown): Condition | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'string') return raw.trim() ? fromExpression(raw) : undefined;
  if (Array.isArray(raw)) {
    const regras = parseRuleList(raw, 'se');
    return regras.length ? { modo: 'todas', regras } : undefined;
  }
  if (typeof raw !== 'object') throw new Error('"se" inválido');
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length === 1 && (keys[0] === 'todas' || keys[0] === 'alguma')) {
    const modo = keys[0];
    const regras = parseRuleList(o[modo], modo);
    return regras.length ? { modo, regras } : undefined;
  }
  if (keys.includes('todas') || keys.includes('alguma')) throw new Error('"se" usa "todas" ou "alguma", não os dois');
  const regras = parseRuleList(o, 'se');
  return regras.length ? { modo: 'todas', regras } : undefined;
}

export function conditionToYaml(c: Condition): unknown {
  if (c.expressao) return c.expressao;
  return { [c.modo]: c.regras.map((r) => ({ [r.campo]: ruleValueToYaml(r) })) };
}

/** Campos citados pela condição. */
export function conditionFields(c: Condition): string[] {
  if (c.expressao) return expressionFields(c.expressao);
  return [...new Set(c.regras.map((r) => r.campo))];
}

export interface ConditionResult {
  ok: boolean;
  /** Campos citados que nenhum passo anterior respondeu. */
  faltando: string[];
}

export function evalCondition(c: Condition, vars: Vars): ConditionResult {
  if (c.expressao) return evalExpression(c.expressao, vars);
  const faltando = c.regras.map((r) => r.campo).filter((k) => vars[k] === undefined);
  if (!c.regras.length) return { ok: true, faltando: [] };
  const test = (r: Rule) => compare(vars[r.campo], r.op, r.valor);
  const ok = c.modo === 'alguma' ? c.regras.some(test) : c.regras.every(test);
  return { ok, faltando: [...new Set(faltando)] };
}

const OP_LABEL: Record<Operator, string> = { '=': 'é', '!=': 'não é', '>': '>', '>=': '≥', '<': '<', '<=': '≤' };

/** Condição em português, para o chat e o conector do editor: "corrigido é sim e arquivos > 0". */
export function describeCondition(c: Condition): string {
  if (c.expressao) return c.expressao;
  const liga = c.modo === 'alguma' ? ' ou ' : ' e ';
  return c.regras.map((r) => `${r.campo} ${OP_LABEL[r.op]} ${formatValue(r.valor)}`).join(liga);
}

/** Campo respondido por um passo de cima; `passo` conta a partir de 1. */
export type PriorField = AnswerField & { passo: number };

/** Campos que os passos antes de `i` respondem, o mais novo vencendo quando o nome se repete. Campo sem nome fica de fora. */
export function priorFields(passos: readonly { respostas?: AnswerField[] }[], i: number): PriorField[] {
  const map = new Map<string, PriorField>();
  passos.slice(0, i).forEach((q, j) => (q.respostas ?? []).filter((f) => f.nome.trim()).forEach((f) => map.set(f.nome, { ...f, passo: j + 1 })));
  return [...map.values()];
}

export type ConditionAvailability =
  | { ok: true; campos: PriorField[] }
  | { ok: false; motivo: 'primeiro-passo' }
  | { ok: false; motivo: 'sem-respostas' | 'campo-sem-nome' | 'so-texto'; passo: number };

/**
 * Se o passo `i` (a partir de 0) pode ter condição. A condição só usa respostas sim/não, número ou
 * opções dos passos de cima (`campos`). Quando não dá, `motivo` diz o que falta e `passo` (a partir de 1)
 * aponta onde resolver: o passo com o campo sem nome, o passo com as respostas de texto ou o passo logo acima.
 */
export function conditionAvailability(passos: readonly { respostas?: AnswerField[] }[], i: number): ConditionAvailability {
  if (i <= 0) return { ok: false, motivo: 'primeiro-passo' };
  const campos = priorFields(passos, i).filter((f) => f.tipo !== 'texto');
  if (campos.length) return { ok: true, campos };
  // O passo mais perto (de baixo para cima) que tem um campo assim, contando a partir de 1; 0 se nenhum tem.
  const perto = (teste: (f: AnswerField) => boolean) => passos.slice(0, i).findLastIndex((q) => (q.respostas ?? []).some(teste)) + 1;
  const semNome = perto((f) => !f.nome.trim() && f.tipo !== 'texto');
  if (semNome) return { ok: false, motivo: 'campo-sem-nome', passo: semNome };
  // Sobrou algum campo: todos são de texto (com ou sem nome), que não entram em condições.
  const texto = perto(() => true);
  if (texto) return { ok: false, motivo: 'so-texto', passo: texto };
  return { ok: false, motivo: 'sem-respostas', passo: i };
}

/** Nome livre para um campo novo: `base`, senão `base_2`, `base_3`... (únicos em todos os passos). */
export function freeFieldName(passos: readonly { respostas?: AnswerField[] }[], base: string): string {
  const usados = new Set(passos.flatMap((p) => (p.respostas ?? []).map((f) => f.nome.trim())));
  if (!usados.has(base)) return base;
  let n = 2;
  while (usados.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/**
 * Problema de uma regra frente ao campo que ela usa (tipo, operador, opção que não existe).
 * `field` undefined: nenhum passo anterior responde o campo.
 */
export function ruleProblem(r: Rule, field: AnswerField | undefined): string | undefined {
  if (!field) return `"${r.campo}" não é respondido por nenhum passo anterior`;
  const numeric = ['>', '>=', '<', '<='].includes(r.op);
  if (field.tipo === 'numero') {
    if (typeof r.valor !== 'number') return `"${r.campo}" é número, compare com um número`;
    return undefined;
  }
  if (numeric) return `"${r.campo}" não é número, use "é" ou "não é"`;
  if (field.tipo === 'sim/nao' && typeof r.valor !== 'boolean') return `"${r.campo}" é sim/não, compare com sim ou não`;
  if (field.tipo === 'opcoes' && !(field.opcoes ?? []).some((o) => fold(o) === fold(formatValue(r.valor)))) {
    return `"${formatValue(r.valor)}" não é uma opção de "${r.campo}" (${(field.opcoes ?? []).join(', ')})`;
  }
  return undefined;
}

function parseLiteral(s: string): AnswerValue {
  const unq = s.match(/^["'](.*)["']$/);
  if (unq) return unq[1]!;
  const l = fold(s);
  if (['true', 'sim', 'yes'].includes(l)) return true;
  if (['false', 'nao', 'no'].includes(l)) return false;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) && s !== '' ? n : s;
}

function truthy(v: AnswerValue | undefined): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return !!v && !['false', 'nao', 'no', '0'].includes(fold(v));
}

function compare(left: AnswerValue | undefined, op: string, right: AnswerValue): boolean {
  if (left === undefined) return op === '!=';
  if (['>', '>=', '<', '<='].includes(op)) {
    const a = Number(left);
    const b = Number(right);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    return op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : a <= b;
  }
  let eq: boolean;
  if (typeof right === 'boolean') eq = truthy(left) === right;
  else if (typeof right === 'number') eq = Number(left) === right;
  else eq = fold(formatValue(left)) === fold(right);
  return op === '!=' ? !eq : eq;
}

// Formato antigo ---------------------------------------------------------------------------------

//   plano_pronto | não x | !x | status = aprovado | nota >= 7 | a e b ou c
const OR_RE = /\s+(?:ou|or|\|\|)\s+/i;
const AND_RE = /\s+(?:e|and|&&)\s+/i;
const CMP_RE = /^([a-z_][a-z0-9_]*)\s*(==|!=|>=|<=|=|>|<)\s*(.+)$/i;
const NEG_PREFIX = /^(?:(?:não|nao|not)\s+|!(?!=))/i;

function legacyTerm(raw: string): Rule {
  let t = raw.trim().replace(/^\((.*)\)$/, '$1').trim();
  let neg = false;
  while (NEG_PREFIX.test(t)) {
    t = t.replace(NEG_PREFIX, '').trim();
    neg = !neg;
  }
  const m = t.match(CMP_RE);
  if (m) {
    let op = (m[2] === '==' ? '=' : m[2]) as Operator;
    if (neg) {
      const inv: Record<Operator, Operator> = { '=': '!=', '!=': '=', '>': '<=', '>=': '<', '<': '>=', '<=': '>' };
      op = inv[op];
    }
    return { campo: m[1]!.toLowerCase(), op, valor: parseLiteral(m[3]!.trim()) };
  }
  if (!/^[a-z_][a-z0-9_]*$/i.test(t)) throw new Error(`não entendi "${raw.trim()}"`);
  return { campo: t.toLowerCase(), op: '=', valor: !neg };
}

/** Expressão antiga: vira regras quando é só "e" ou só "ou"; misturada, fica como expressão. */
export function fromExpression(expr: string): Condition {
  const text = expr.trim();
  const ors = text.split(OR_RE);
  const terms = ors.map((c) => c.split(AND_RE));
  const regras = terms.flat().map(legacyTerm); // valida a sintaxe
  if (ors.length > 1 && terms.some((t) => t.length > 1)) return { modo: 'todas', regras: [], expressao: text };
  return { modo: ors.length > 1 ? 'alguma' : 'todas', regras };
}

function expressionFields(expr: string): string[] {
  return [...new Set(expr.split(OR_RE).flatMap((c) => c.split(AND_RE)).map((t) => legacyTerm(t).campo))];
}

function evalExpression(expr: string, vars: Vars): ConditionResult {
  const faltando = expressionFields(expr).filter((k) => vars[k] === undefined);
  const ok = expr.trim().split(OR_RE).some((c) => c.split(AND_RE).every((t) => {
    const r = legacyTerm(t);
    return compare(vars[r.campo], r.op, r.valor);
  }));
  return { ok, faltando };
}

/**
 * Tarefa antiga com {{variáveis}} para instrução + recebe: {{pedido}} e {{anterior}} saem do texto
 * e entram em `recebe`; {{campo}} vira `campo` (entre crases) e liga "respostas".
 */
export function fromTemplate(tarefa: string): { instrucao?: string; recebe: Recebe[] } {
  const usados = new Set<Recebe>();
  const instrucao = tarefa
    .replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_, k: string) => {
      const key = k.toLowerCase();
      if (key === 'pedido' || key === 'anterior') {
        usados.add(key);
        return '';
      }
      usados.add('respostas');
      // Entre crases: é o nome do campo, cujo valor vai na seção "Respostas dos passos anteriores".
      return `\`${key}\``;
    })
    .split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { instrucao: instrucao || undefined, recebe: RECEBE.filter((r) => usados.has(r)) };
}
