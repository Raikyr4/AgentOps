// Assinatura de erro: agrupa ocorrências do mesmo bug, mesmo com valores, datas e ids diferentes.
//
// Chave = tipo da exceção raiz + os primeiros frames de código próprio (o que não é biblioteca).
// Sem stack trace, usa a mensagem sem os valores variáveis. Lê stack de .NET (inglês e português),
// Java/Kotlin, Node e Python.
//
// Vale para qualquer linguagem e formato de log.

import crypto from 'node:crypto';
import type { Frame, Occurrence, Signature } from './types.ts';

const MAX_FRAMES = 5;

/** Etiquetas "[Chave: valor]" que os logs costumam pôr antes da mensagem (contexto, tenant, usuário, versão). */
const TAGS = /\[[A-Za-zÀ-ú_][\wÀ-ú ]{0,24}\s*:[^\]\n]*\]/g;

/**
 * Nomes de tipo (com ou sem namespace) terminados em Exception ou Error, na ordem do texto.
 * Mesmo resultado da regex
 *   /((?:[A-Za-z_][\w`$]*\.)*[A-Za-z_][\w`$]*?(?:Exception|Error))(?=[\s:,;)'"]|$)/g
 * mas sem o custo quadrático dela em stack trace longo: acha cada "Exception"/"Error" e anda para trás.
 */
export function findTypes(texto: string): string[] {
  const fins: number[] = [];
  for (const sufixo of ['Exception', 'Error']) {
    for (let i = texto.indexOf(sufixo); i >= 0; i = texto.indexOf(sufixo, i + 1)) {
      const fim = i + sufixo.length;
      if (fim < texto.length && !DEPOIS_DO_TIPO.test(texto[fim]!)) continue;
      fins.push(fim);
    }
  }
  fins.sort((a, b) => a - b);
  const tipos: string[] = [];
  let ultimoFim = 0;
  for (const fim of fins) {
    const sufixo = texto.startsWith('Exception', fim - 9) ? 9 : 5;
    const ini = typeStart(texto, fim, sufixo, ultimoFim);
    if (ini < 0) continue;
    tipos.push(texto.slice(ini, fim));
    ultimoFim = fim;
  }
  return tipos;
}
const DEPOIS_DO_TIPO = /[\s:,;)'"]/;
const CHAR_ID = /[\w`$]/;
const INICIO_ID = /[A-Za-z_]/;
/** Início do nome que termina em `fim` (-1 se não há nome válido); não volta antes de `limite`. */
function typeStart(texto: string, fim: number, sufixo: number, limite: number): number {
  // último segmento: precisa de ao menos um caractere antes do sufixo, começando por letra ou _
  let i = fim - sufixo;
  while (i > limite && CHAR_ID.test(texto[i - 1]!)) i--;
  let ini = -1;
  for (let k = i; k < fim - sufixo; k++) if (INICIO_ID.test(texto[k]!)) { ini = k; break; }
  if (ini < 0) return -1;
  // segmentos anteriores, separados por ponto, enquanto o segmento for inteiro válido
  while (ini === i && ini - 1 > limite && texto[ini - 1] === '.') {
    let j = ini - 1;
    while (j > limite && CHAR_ID.test(texto[j - 1]!)) j--;
    if (j === ini - 1) break; // ".." ou ponto solto
    let k = j;
    while (k < ini - 1 && !INICIO_ID.test(texto[k]!)) k++;
    if (k === ini - 1) break; // segmento sem letra: o nome começa depois do ponto
    ini = k;
    if (k !== j) break; // segmento começa no meio (ex.: "9abc"): não dá para continuar
    i = j;
  }
  return ini;
}

/** Troca e-mails por <email>. Mesmo resultado de /[\w.+-]+@[\w-]+\.[\w.]+/g, em tempo linear. */
export function maskEmails(s: string): string {
  if (!s.includes('@')) return s;
  let out = '';
  let feito = 0;
  for (let at = s.indexOf('@'); at >= 0; at = s.indexOf('@', at + 1)) {
    if (at < feito) continue;
    let ini = at;
    while (ini > feito && LOCAL.test(s[ini - 1]!)) ini--;
    if (ini === at) continue;
    let d = at + 1;
    while (d < s.length && DOMINIO.test(s[d]!)) d++;
    if (d === at + 1 || s[d] !== '.') continue;
    let fim = d + 1;
    while (fim < s.length && RESTO.test(s[fim]!)) fim++;
    if (fim === d + 1) continue;
    out += s.slice(feito, ini) + '<email>';
    feito = fim;
    at = fim - 1;
  }
  return out + s.slice(feito);
}
const LOCAL = /[\w.+-]/;
const DOMINIO = /[\w-]/;
const RESTO = /[\w.]/;

/**
 * .NET e Java/Kotlin:
 *   at Ns.Classe.Metodo(Args) in C:\x\Arquivo.cs:line 12
 *   em Ns.Classe.Metodo(Args) na C:\x\Arquivo.cs:linha 12
 *   at com.x.Classe.metodo(Classe.java:12)
 */
const STACK_CLR_JVM = /^\s*(?:at|em)\s+([^\s()]+?)\((.*?)\)(?:\s+(?:in|na|em)\s+(.+?):(?:line|linha)\s+(\d+))?\s*$/;
/** Node: "at fn (arquivo.js:10:5)", "at async fn (...)", "at arquivo.js:10:5". */
const STACK_NODE = /^\s*at\s+(?:async\s+)?(?:(.+?)\s+\()?((?:[A-Za-z]:)?[^():]+):(\d+):\d+\)?\s*$/;
/** Python: File "/app/x.py", line 12, in funcao */
const STACK_PY = /^\s*File\s+"([^"]+)",\s+line\s+(\d+),\s+in\s+(\S+)/;
/** Linha de stack de qualquer formato acima (para tirar do texto). */
const QUALQUER_STACK = (l: string) => STACK_CLR_JVM.test(l) || STACK_NODE.test(l) || STACK_PY.test(l);

/** Remove o que o compilador gera e varia entre builds: genéricos, lambdas, closures, máquinas de estado async. */
export function normalizeMethod(m: string): string {
  return m
    .replace(/`\d+/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/<>c__DisplayClass\w*/g, '<>c')
    .replace(/<(\w+)>[a-z]__\w*/g, '<$1>')
    .replace(/\.MoveNext$/, '')
    .replace(/\$\$Lambda\$[\w$/]*/g, '$$Lambda')
    .replace(/\$\d+/g, '')
    .replace(/\d+/g, (d) => (d.length > 2 ? '#' : d))
    .trim();
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

function isExternal(f: { metodo: string; arquivo?: string }, externos: string[]): boolean {
  return externos.some((p) => f.metodo.startsWith(p) || (!!f.arquivo && f.arquivo.includes(p)));
}

export function extractFrames(mensagem: string, externos: string[]): { proprios: Frame[]; todos: number } {
  const lidos: Frame[] = [];
  const python: Frame[] = [];
  for (const linha of mensagem.split(/\r?\n/)) {
    let m = STACK_PY.exec(linha);
    if (m) {
      const mod = baseName(m[1]!).replace(/\.py$/, '');
      python.push({ metodo: `${mod}.${m[3]}`, arquivo: m[1], linha: Number(m[2]) });
      continue;
    }
    m = STACK_CLR_JVM.exec(linha);
    if (m) {
      const args = m[2] ?? '';
      // Java põe arquivo e linha dentro dos parênteses: (Classe.java:12)
      const jvm = /^([\w$.-]+\.\w+):(\d+)$/.exec(args);
      const arquivo = m[3]?.trim() || jvm?.[1];
      const n = m[4] ?? jvm?.[2];
      lidos.push({ metodo: normalizeMethod(m[1]!), ...(arquivo ? { arquivo } : {}), ...(n ? { linha: Number(n) } : {}) });
      continue;
    }
    m = STACK_NODE.exec(linha);
    if (m) {
      const arquivo = m[2]!.trim();
      const nome = m[1]?.replace(/^new\s+/, '').trim();
      lidos.push({ metodo: normalizeMethod(nome || baseName(arquivo)), arquivo, linha: Number(m[3]) });
    }
  }
  // Python escreve a chamada mais recente por último; os outros, primeiro.
  const todos = [...lidos, ...python.reverse()];
  const proprios: Frame[] = [];
  for (const f of todos) {
    if (isExternal(f, externos)) continue;
    const anterior = proprios[proprios.length - 1];
    if (anterior && anterior.metodo === f.metodo) continue; // recursão / async repetido
    proprios.push(f);
  }
  return { proprios, todos: todos.length };
}

/** Tipo externo (o primeiro citado) e raiz (depois do último "--->" do .NET ou "Caused by:" do Java). */
export function extractTypes(mensagem: string): { tipo: string; tipoRaiz: string } {
  const texto = mensagem.replace(TAGS, ' ');
  const tipos = findTypes(texto).filter((t) => t.includes('.') || /^[A-Z]/.test(t));
  if (!tipos.length) return { tipo: 'SemTipo', tipoRaiz: 'SemTipo' };
  const tipo = tipos[0]!;
  const idx = Math.max(texto.lastIndexOf('--->'), texto.lastIndexOf('Caused by:'));
  let tipoRaiz = tipo;
  if (idx >= 0) {
    const depois = findTypes(texto.slice(idx));
    if (depois.length) tipoRaiz = depois[0]!;
  }
  return { tipo, tipoRaiz };
}

/** Texto sem etiquetas, sem stack e sem valores variáveis: agrupa erros que não trazem stack trace. */
export function normalizeMessage(mensagem: string): string {
  const semStack = mensagem
    .split(/\r?\n/)
    .filter((l) => !QUALQUER_STACK(l) && !/---\s*(End of|Fim do)/i.test(l) && !/^\s*Traceback \(most recent/.test(l) && !/^\s*\.\.\. \d+ more/.test(l))
    .join(' ');
  return maskEmails(semStack
    .replace(TAGS, ' ')
    .replace(/^\s*\[[^\]]*\]\s*(ERROR|FATAL|CRITICAL)\s*-?/i, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ][\d:.,]+Z?\b/g, '<data>')
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}(\s+\d{1,2}:\d{2}(:\d{2})?)?\b/g, '<data>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<guid>'))
    .replace(/'[^']{0,200}'/g, "'<s>'")
    .replace(/"[^"]{0,200}"/g, '"<s>"')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/\d+([.,]\d+)*/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function computeSignature(o: Pick<Occurrence, 'fonte' | 'mensagem' | 'processo'>, externos: string[]): Signature {
  const { tipo, tipoRaiz } = extractTypes(o.mensagem);
  const frames = extractFrames(o.mensagem, externos).proprios.slice(0, MAX_FRAMES);
  const mensagemNormalizada = normalizeMessage(o.mensagem);
  const base: Signature['base'] = frames.length ? 'stack' : 'mensagem';
  // O processo só entra sem stack: com stack, o mesmo bug na API e no serviço é o mesmo bug.
  const chave = base === 'stack'
    ? [tipoRaiz, ...frames.map((f) => f.metodo)].join('|')
    : [tipoRaiz, mensagemNormalizada.slice(0, 160), normalizeMethod(o.processo || '')].join('|');
  const id = crypto.createHash('sha1').update(`${o.fonte}|${chave}`).digest('hex').slice(0, 12);
  return { id, fonte: o.fonte, tipo, tipoRaiz, frames, mensagemNormalizada, base, chave };
}

/**
 * Mascara dados pessoais antes de guardar a amostra ou mandar para um agente:
 * usuário, CPF, CNPJ, PIS, e-mail, senhas, tokens e chaves.
 */
export function sanitize(mensagem: string): string {
  return maskEmails(mensagem
    .replace(/\[(Usu|Usuario|Usuário|User|Login)\s*:[^\]]*\]/gi, '[$1: ***]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '<cpf>')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '<cnpj>')
    .replace(/\b\d{3}\.?\d{5}\.?\d{2}-?\d\b/g, '<pis>'))
    .replace(/(password|passwd|senha|pwd|token|secret|api[_-]?key)\s*[=:]\s*[^;\s'"&]+/gi, '$1=***')
    .replace(/(Bearer|Basic|ApiKey)\s+[A-Za-z0-9+/=._-]{10,}/g, '$1 ***')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+)/g, '<segredo>');
}
