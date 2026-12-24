// Base de casos: um arquivo markdown por caso em `casos/` da pasta de agentes (versionado com os agentes,
// então a equipe toda vê os casos já resolvidos). Os agentes com `casos:` buscam, leem e gravam pelo
// servidor MCP local. Ao gravar, CPF, CNPJ, PIS, e-mails, senhas e tokens são mascarados: a pasta vai
// para o Git e não pode levar dados pessoais.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { splitFrontmatter } from './config.ts';
import { sanitize } from './logs/signature.ts';
import type { McpCallResult, McpTool } from './browser/mcp.ts';

export const CASES_DIR = 'casos';
/** Desfechos sugeridos (texto livre também vale). */
export const CASE_OUTCOMES = ['bug', 'configuracao', 'duvida', 'dado', 'esperado', 'integracao', 'inconclusivo'] as const;
export const CASE_CERTAINTY = ['alta', 'media', 'baixa'] as const;

export interface CaseFile {
  /** Identificador do caso (número do chamado, por exemplo). Vira o nome do arquivo. */
  id: string;
  titulo: string;
  desfecho?: string;
  certeza?: string;
  versao?: string;
  tags: string[];
  /** Outros casos ligados a este. */
  relacionados: string[];
  /** Data da última gravação (AAAA-MM-DD). */
  atualizado?: string;
  /** Agente que gravou por último. */
  autor?: string;
  /** Ficha do caso em markdown (resumo, evidências, causa, encaminhamento, andamento). */
  corpo: string;
  /** Caminho relativo à pasta de agentes (casos/<id>.md). */
  arquivo: string;
}

export interface CaseInput {
  id: string;
  titulo?: string;
  desfecho?: string;
  certeza?: string;
  versao?: string;
  tags?: string[];
  relacionados?: string[];
  conteudo?: string;
  /** substituir: a ficha passa a ser `conteudo`; acrescentar: `conteudo` entra no fim, numa seção com a data. */
  modo?: 'substituir' | 'acrescentar';
}

const ID_RE = /^[\w.-]{1,60}$/;

export function validCaseId(id: string): string {
  const v = id.trim().replace(/^#/, '');
  if (!ID_RE.test(v) || /^\.+$/.test(v)) throw new Error(`Identificador de caso inválido: "${id}" (use letras, números, ponto, hífen ou _, até 60).`);
  return v;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined);
const list = (v: unknown): string[] => {
  const bruto = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  return [...new Set(bruto.map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '')).filter(Boolean))].slice(0, 30);
};

export function parseCase(text: string, arquivo: string): CaseFile {
  const { data, body } = splitFrontmatter(text);
  const fallback = arquivo.replace(/^.*[\\/]/, '').replace(/\.md$/i, '');
  const atualizado = data.atualizado instanceof Date ? data.atualizado.toISOString().slice(0, 10) : str(data.atualizado);
  return {
    id: str(data.caso) ?? fallback,
    titulo: str(data.titulo) ?? fallback,
    ...(str(data.desfecho) ? { desfecho: str(data.desfecho) } : {}),
    ...(str(data.certeza) ? { certeza: str(data.certeza) } : {}),
    ...(str(data.versao) ? { versao: str(data.versao) } : {}),
    tags: list(data.tags),
    relacionados: list(data.relacionados),
    ...(atualizado ? { atualizado } : {}),
    ...(str(data.autor) ? { autor: str(data.autor) } : {}),
    corpo: body.trim(),
    arquivo,
  };
}

export function serializeCase(c: Omit<CaseFile, 'arquivo'>): string {
  const meta: Record<string, unknown> = { caso: c.id, titulo: c.titulo };
  if (c.desfecho) meta.desfecho = c.desfecho;
  if (c.certeza) meta.certeza = c.certeza;
  if (c.versao) meta.versao = c.versao;
  if (c.tags.length) meta.tags = c.tags;
  if (c.relacionados.length) meta.relacionados = c.relacionados;
  if (c.atualizado) meta.atualizado = c.atualizado;
  if (c.autor) meta.autor = c.autor;
  const yaml = stringifyYaml(meta, { lineWidth: 0, defaultStringType: 'PLAIN', defaultKeyType: 'PLAIN' }).trimEnd();
  return `---\n${yaml}\n---\n\n${c.corpo.trim()}\n`;
}

/** Casos da pasta de agentes (a raiz: `.agentops/` num projeto ou a raiz do repositório da equipe). */
export function listCases(root: string): CaseFile[] {
  const dir = join(root, CASES_DIR);
  if (!existsSync(dir)) return [];
  const out: CaseFile[] = [];
  for (const nome of readdirSync(dir)) {
    if (!/\.md$/i.test(nome) || /^readme\.md$/i.test(nome)) continue;
    try {
      out.push(parseCase(readFileSync(join(dir, nome), 'utf8'), `${CASES_DIR}/${nome}`));
    } catch { /* arquivo quebrado não derruba a base */ }
  }
  return out.sort((a, b) => (b.atualizado ?? '').localeCompare(a.atualizado ?? '') || a.id.localeCompare(b.id));
}

export function readCase(root: string, id: string): CaseFile | undefined {
  const arquivo = join(root, CASES_DIR, `${validCaseId(id)}.md`);
  if (!existsSync(arquivo)) return undefined;
  return parseCase(readFileSync(arquivo, 'utf8'), `${CASES_DIR}/${validCaseId(id)}.md`);
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const one = (s: string | undefined) => (s ? norm(s).replace(/\s+/g, ' ').trim() : '');

/** Caso para listas da interface: sem a ficha inteira, com o caminho do arquivo e o trecho da busca. */
export type CaseSummary = Omit<CaseFile, 'corpo'> & { caminho: string; trecho?: string };

/** Lista (ou busca) os casos de uma pasta para a interface. */
export function caseSummaries(root: string, consulta?: string, max = 200): CaseSummary[] {
  const casos = listCases(root);
  const hits = consulta?.trim() ? searchCases(casos, consulta, max) : casos.slice(0, max).map((caso) => ({ caso, pontos: 0, trecho: undefined }));
  return hits.map(({ caso, trecho }) => {
    const { corpo, ...resto } = caso;
    return { ...resto, caminho: join(root, caso.arquivo).split(/[\\/]/).join('/'), ...(trecho ?? corpo ? { trecho: trecho ?? corpo.replace(/\s+/g, ' ').slice(0, 200) } : {}) };
  });
}

export interface CaseHit {
  caso: CaseFile;
  pontos: number;
  trecho?: string;
}

/** Busca por palavras: título, tags, desfecho e versão pesam mais que o corpo. Todas as palavras contam; nenhuma é obrigatória. */
export function searchCases(casos: CaseFile[], consulta: string, max = 10): CaseHit[] {
  const termos = [...new Set(norm(consulta).split(/[^\p{L}\p{N}._-]+/u).filter((t) => t.length >= 2 || /^\d+$/.test(t)))].slice(0, 12);
  if (!termos.length) return casos.slice(0, max).map((caso) => ({ caso, pontos: 0 }));
  const hits: CaseHit[] = [];
  for (const caso of casos) {
    const titulo = one(caso.titulo);
    const tags = caso.tags.map(one);
    const corpo = norm(caso.corpo);
    let pontos = 0;
    let primeiro = -1;
    for (const t of termos) {
      if (one(caso.id) === t) pontos += 20;
      if (titulo.includes(t)) pontos += 6;
      if (tags.some((x) => x.includes(t))) pontos += 5;
      if (one(caso.desfecho).includes(t) || one(caso.versao).includes(t)) pontos += 3;
      let n = 0;
      for (let i = corpo.indexOf(t); i >= 0 && n < 5; i = corpo.indexOf(t, i + t.length)) {
        if (primeiro < 0 || i < primeiro) primeiro = i;
        n++;
      }
      pontos += n;
    }
    if (pontos > 0) {
      const trecho = primeiro >= 0 ? caso.corpo.slice(Math.max(0, primeiro - 80), primeiro + 160).replace(/\s+/g, ' ').trim() : undefined;
      hits.push({ caso, pontos, ...(trecho ? { trecho } : {}) });
    }
  }
  return hits.sort((a, b) => b.pontos - a.pontos || (b.caso.atualizado ?? '').localeCompare(a.caso.atualizado ?? '')).slice(0, max);
}

/** Grava (ou atualiza) um caso, mascarando dados pessoais. Devolve o caso gravado. */
export function saveCase(root: string, input: CaseInput, autor?: string, hoje = new Date()): CaseFile {
  const id = validCaseId(input.id);
  const dir = join(root, CASES_DIR);
  const anterior = readCase(root, id);
  const data = hoje.toISOString().slice(0, 10);
  const conteudo = input.conteudo !== undefined ? sanitize(input.conteudo.trim()) : undefined;
  let corpo = anterior?.corpo ?? '';
  if (conteudo) {
    corpo = input.modo === 'acrescentar' && corpo
      ? `${corpo}\n\n## Andamento ${data.split('-').reverse().join('/')}${autor ? ` (${autor})` : ''}\n\n${conteudo}`
      : conteudo;
  }
  const titulo = input.titulo?.trim() ? sanitize(input.titulo.trim()).slice(0, 200) : anterior?.titulo;
  if (!titulo) throw new Error('Informe o título do caso.');
  if (!corpo.trim()) throw new Error('Informe o conteúdo (a ficha) do caso.');
  const pick = (novo: string | undefined, velho: string | undefined) => (novo?.trim() ? sanitize(novo.trim()).slice(0, 80) : velho);
  const caso: Omit<CaseFile, 'arquivo'> = {
    id,
    titulo,
    desfecho: pick(input.desfecho, anterior?.desfecho),
    certeza: pick(input.certeza, anterior?.certeza),
    versao: pick(input.versao, anterior?.versao),
    tags: input.tags ? list(input.tags.map((t) => sanitize(t))) : anterior?.tags ?? [],
    relacionados: input.relacionados ? list(input.relacionados).filter((r) => ID_RE.test(r) && r !== id) : anterior?.relacionados ?? [],
    atualizado: data,
    ...(autor ?? anterior?.autor ? { autor: autor ?? anterior?.autor } : {}),
    corpo,
  };
  mkdirSync(dir, { recursive: true });
  const arquivo = join(dir, `${id}.md`);
  const tmp = `${arquivo}.${process.pid}.tmp`;
  writeFileSync(tmp, serializeCase(caso), 'utf8');
  renameSync(tmp, arquivo);
  return { ...caso, arquivo: `${CASES_DIR}/${id}.md` };
}

// ---------- ferramentas MCP ----------

/** Acesso de um turno à base de casos de uma pasta. */
export interface CasesScope {
  /** Raiz da pasta de agentes (onde fica `casos/`). */
  raiz: string;
  /** Nível Só leitura: busca e lê, sem gravar. */
  leitura: boolean;
  autor: string;
}

const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

const TOOLS: (McpTool & { grava?: boolean })[] = [
  {
    name: 'casos_buscar',
    description: 'Busca na base de casos da equipe (casos já analisados) por palavras: sintoma, tela, regra, mensagem de erro, versão. Sem consulta, lista os mais recentes.',
    inputSchema: { type: 'object', properties: { consulta: { type: 'string' }, max: { type: 'integer', description: 'Quantos (padrão 8, até 25).' } } },
    annotations: { title: 'Buscar casos', ...ro },
  },
  {
    name: 'caso_ler',
    description: 'Lê a ficha completa de um caso pelo identificador.',
    inputSchema: { type: 'object', properties: { caso: { type: 'string' } }, required: ['caso'] },
    annotations: { title: 'Ler caso', ...ro },
  },
  {
    name: 'caso_gravar',
    grava: true,
    description: [
      'Grava ou atualiza a ficha de um caso na base da equipe (vai para o Git com os agentes).',
      'Nunca grave dados pessoais (nome de pessoa, CPF, e-mail, telefone, matrícula): descreva o cenário sem identificar ninguém.',
      'modo acrescentar põe o conteúdo no fim, numa seção de andamento com a data; substituir troca a ficha inteira.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        caso: { type: 'string', description: 'Identificador (ex.: número do chamado).' },
        titulo: { type: 'string' },
        desfecho: { type: 'string', description: `Sugestões: ${CASE_OUTCOMES.join(', ')}.` },
        certeza: { type: 'string', enum: [...CASE_CERTAINTY] },
        versao: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        relacionados: { type: 'array', items: { type: 'string' } },
        conteudo: { type: 'string', description: 'A ficha em markdown: resumo, evidências, causa, encaminhamento.' },
        modo: { type: 'string', enum: ['substituir', 'acrescentar'] },
      },
      required: ['caso'],
    },
    annotations: { title: 'Gravar caso', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

export const CASE_TOOL_NAMES = TOOLS.map((t) => t.name);

export function caseTools(scope: Pick<CasesScope, 'leitura'>): McpTool[] {
  return TOOLS.filter((t) => !scope.leitura || !t.grava).map(({ grava: _, ...t }) => t);
}

export function caseInstructions(scope: Pick<CasesScope, 'leitura'>): string {
  return [
    'Base de casos da equipe: antes de investigar do zero, procure casos parecidos com casos_buscar e leia os promissores com caso_ler.',
    scope.leitura
      ? 'Nesta máquina o nível é Só leitura: você consulta a base, sem gravar.'
      : 'Ao concluir (ou pausar) uma análise, registre a ficha com caso_gravar: resumo, evidências, causa, desfecho, certeza e encaminhamento. Sem dados pessoais.',
  ].join('\n');
}

const ok = (t: string): McpCallResult => ({ content: [{ type: 'text', text: t }] });

export function callCaseTool(scope: CasesScope, name: string, args: Record<string, unknown>): McpCallResult {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool || (tool.grava && scope.leitura)) throw new Error(`Ferramenta não liberada: ${name}`);
  switch (name) {
    case 'casos_buscar': {
      const max = Math.max(1, Math.min(Number(args.max) || 8, 25));
      const casos = listCases(scope.raiz);
      if (!casos.length) return ok('A base de casos ainda está vazia.');
      const hits = searchCases(casos, typeof args.consulta === 'string' ? args.consulta : '', max);
      if (!hits.length) return ok(`Nenhum caso com essas palavras (${casos.length} na base).`);
      return ok([
        `${hits.length} caso(s) de ${casos.length} na base:`,
        ...hits.map(({ caso, trecho }) => [
          `- ${caso.id}: ${caso.titulo}`,
          `  ${[caso.desfecho && `desfecho ${caso.desfecho}`, caso.certeza && `certeza ${caso.certeza}`, caso.versao && `versão ${caso.versao}`, caso.atualizado && `atualizado ${caso.atualizado}`, caso.tags.length && `tags ${caso.tags.join(', ')}`].filter(Boolean).join(' · ')}`,
          trecho ? `  ...${trecho}...` : '',
        ].filter((l) => l.trim()).join('\n')),
      ].join('\n'));
    }
    case 'caso_ler': {
      const id = str(args.caso);
      if (!id) throw new Error('Informe o caso.');
      const caso = readCase(scope.raiz, id);
      if (!caso) throw new Error(`O caso ${id} não existe na base. Use casos_buscar.`);
      return ok(serializeCase(caso));
    }
    case 'caso_gravar': {
      const id = str(args.caso);
      if (!id) throw new Error('Informe o caso.');
      const lista = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',') : undefined);
      const caso = saveCase(scope.raiz, {
        id,
        titulo: str(args.titulo),
        desfecho: str(args.desfecho),
        certeza: str(args.certeza),
        versao: str(args.versao),
        tags: lista(args.tags),
        relacionados: lista(args.relacionados),
        conteudo: typeof args.conteudo === 'string' ? args.conteudo : undefined,
        modo: args.modo === 'acrescentar' ? 'acrescentar' : 'substituir',
      }, scope.autor);
      return ok(`Caso ${caso.id} gravado em ${caso.arquivo} (dados pessoais mascarados). Ele vai para a equipe no próximo Enviar da pasta.`);
    }
  }
  throw new Error(`Ferramenta desconhecida: ${name}`);
}
