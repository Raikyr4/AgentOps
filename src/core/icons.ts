// Validação dos ícones escolhidos na interface (tipos em src/shared/icons.ts).
// Puro (sem Electron): o processo principal confere de novo tudo que vem da interface antes de gravar.

import { emptyIconPrefs, isIconName, type ClientIcon, type IconPrefs } from '../shared/icons.ts';
import { CATEGORY_INFO, isCategory } from '../shared/category.ts';

/** Maior imagem de cliente aceita, já decodificada. A interface reduz para 96x96 antes de mandar. */
export const MAX_IMAGE_BYTES = 200 * 1024;

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** Limites do que fica nos ajustes: a lista inteira é lida de uma vez. */
export const ICON_LIMITS = {
  /** Tamanho de uma chave (id da assinatura, tipo do erro, chave do cliente). */
  chave: 300,
  erros: 5000,
  tipos: 2000,
  categorias: 50,
  clientes: 2000,
  /** Soma das imagens de clientes (decodificadas). */
  imagensBytes: 8 * 1024 * 1024,
};

// Nomes que num objeto comum mexeriam no protótipo em vez de criar uma chave.
const PROIBIDAS = new Set(['__proto__', 'constructor', 'prototype']);

const RAW = /^data:([^;,]*);base64,(.*)$/s;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Erro em português, ou undefined se o nome está no conjunto curado. */
export function checkIconName(nome: unknown): string | undefined {
  if (typeof nome !== 'string' || !nome.trim()) return 'Escolha um ícone da lista.';
  if (!isIconName(nome)) return `O ícone "${nome.slice(0, 60)}" não está na lista do AgentOps.`;
  return undefined;
}

function magicOk(tipo: string, b: Uint8Array): boolean {
  if (tipo === 'image/png') return b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x);
  if (tipo === 'image/jpeg') return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (tipo === 'image/webp') {
    const ascii = (ini: number, fim: number) => String.fromCharCode(...b.subarray(ini, fim));
    return b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
  }
  return false;
}

const NOME_TIPO: Record<string, string> = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' };

/**
 * Erro em português, ou undefined se a data URL é uma imagem PNG, JPEG ou WebP de até 200 KB.
 * SVG e qualquer outro tipo são recusados; o conteúdo precisa começar com a assinatura do tipo declarado.
 */
export function checkImageDataUrl(dataUrl: unknown): string | undefined {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return 'A imagem precisa vir como data URL.';
  // Antes de decodificar: base64 ocupa 4 caracteres a cada 3 bytes.
  if (dataUrl.length > 64 + Math.ceil(MAX_IMAGE_BYTES / 3) * 4) return 'A imagem passa de 200 KB.';
  const m = RAW.exec(dataUrl);
  if (!m) return 'A imagem precisa estar em base64.';
  const tipo = m[1]!.trim().toLowerCase();
  if (tipo.startsWith('image/svg')) return 'Imagem SVG não é aceita: use PNG, JPEG ou WebP.';
  if (!(IMAGE_TYPES as readonly string[]).includes(tipo)) return 'Use uma imagem PNG, JPEG ou WebP.';
  const b64 = m[2]!;
  if (!b64 || b64.length % 4 !== 0 || !BASE64.test(b64)) return 'O conteúdo da imagem não é base64 válido.';
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) return 'A imagem passa de 200 KB.';
  if (!magicOk(tipo, bytes)) return `O conteúdo não é uma imagem ${NOME_TIPO[tipo]} de verdade.`;
  return undefined;
}

/** Chave aceitável (texto não vazio, curto e que não mexe no protótipo), ou undefined. */
export function cleanKey(chave: unknown): string | undefined {
  if (typeof chave !== 'string') return undefined;
  const k = chave.trim();
  if (!k || k.length > ICON_LIMITS.chave || PROIBIDAS.has(k)) return undefined;
  return k;
}

const tamanhoImagem = (dataUrl: string) => Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

/** A escolha de um cliente já conferida (um ícone ou uma imagem), ou undefined se não vale. */
function cleanClientIcon(v: unknown): ClientIcon | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { icone, imagem } = v as ClientIcon;
  if (imagem !== undefined && !checkImageDataUrl(imagem)) return { imagem };
  if (icone !== undefined && !checkIconName(icone)) return { icone };
  return undefined;
}

function cleanIconMap(raw: unknown, max: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let n = 0;
  for (const [chave, nome] of Object.entries(raw)) {
    if (n >= max) break;
    const k = cleanKey(chave);
    if (!k || checkIconName(nome) || Object.hasOwn(out, k)) continue;
    out[k] = nome as string;
    n++;
  }
  return out;
}

/**
 * O que estiver gravado, só com o que vale: nomes fora do conjunto, imagens inválidas e chaves estranhas
 * saem; cada mapa fica no limite de `ICON_LIMITS` (as primeiras entradas ficam).
 */
export function normalizePrefs(raw: unknown): IconPrefs {
  const prefs = emptyIconPrefs();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return prefs;
  const r = raw as Partial<Record<keyof IconPrefs, unknown>>;
  prefs.erros = cleanIconMap(r.erros, ICON_LIMITS.erros);
  prefs.tipos = cleanIconMap(r.tipos, ICON_LIMITS.tipos);
  prefs.categorias = Object.fromEntries(Object.entries(cleanIconMap(r.categorias, ICON_LIMITS.categorias)).filter(([k]) => isCategory(k) && CATEGORY_INFO[k].icone));
  if (r.clientes && typeof r.clientes === 'object' && !Array.isArray(r.clientes)) {
    let n = 0;
    let bytes = 0;
    for (const [chave, v] of Object.entries(r.clientes)) {
      if (n >= ICON_LIMITS.clientes) break;
      const k = cleanKey(chave);
      const escolha = k && !Object.hasOwn(prefs.clientes, k) ? cleanClientIcon(v) : undefined;
      if (!k || !escolha) continue;
      if (escolha.imagem) {
        const t = tamanhoImagem(escolha.imagem);
        if (bytes + t > ICON_LIMITS.imagensBytes) continue;
        bytes += t;
      }
      prefs.clientes[k] = escolha;
      n++;
    }
  }
  return prefs;
}

const MAPA_LABEL = { erros: 'por erro', tipos: 'por tipo', categorias: 'por categoria' } as const;

/**
 * Grava (ou tira, com `icone` null) o ícone de um erro. `alvo` tem exatamente um entre a assinatura
 * (só este erro), o tipo (todos os erros com essa exceção raiz) e a categoria (todos os erros da categoria
 * sem ícone próprio). Lança Error com a mensagem para a tela.
 */
export function withErrorIcon(prefs: IconPrefs, alvo: { assinatura?: unknown; tipo?: unknown; categoria?: unknown } | null | undefined, icone: unknown): IconPrefs {
  const tem = (v: unknown) => v !== undefined && v !== null && v !== '';
  const quais = (['assinatura', 'tipo', 'categoria'] as const).filter((k) => tem(alvo?.[k]));
  if (quais.length !== 1) throw new Error('Diga se o ícone vale para este erro, para o tipo do erro ou para a categoria (um dos três).');
  const qual = quais[0]!;
  const mapa = ({ assinatura: 'erros', tipo: 'tipos', categoria: 'categorias' } as const)[qual];
  const chave = cleanKey(alvo![qual]);
  if (!chave) throw new Error(qual === 'assinatura' ? 'Assinatura de erro inválida.' : qual === 'tipo' ? 'Tipo de erro inválido.' : 'Categoria inválida.');
  if (qual === 'categoria' && !(isCategory(chave) && CATEGORY_INFO[chave].icone)) throw new Error('Essa categoria não tem ícone próprio: escolha para o erro ou para o tipo.');
  const atual = { ...prefs[mapa] };
  if (icone === null || icone === undefined) {
    delete atual[chave];
  } else {
    const erro = checkIconName(icone);
    if (erro) throw new Error(erro);
    if (!Object.hasOwn(atual, chave) && Object.keys(atual).length >= ICON_LIMITS[mapa]) {
      throw new Error(`Já há ${ICON_LIMITS[mapa]} ícones escolhidos ${MAPA_LABEL[mapa]}. Volte alguns para o padrão.`);
    }
    atual[chave] = icone as string;
  }
  return { ...prefs, [mapa]: atual };
}

/**
 * Grava (ou tira, com `escolha` null) o ícone ou a imagem de um cliente. A escolha tem exatamente um
 * entre `icone` e `imagem`. Lança Error com a mensagem para a tela.
 */
export function withClientIcon(prefs: IconPrefs, cliente: unknown, escolha: ClientIcon | null | undefined): IconPrefs {
  const chave = cleanKey(cliente);
  if (!chave) throw new Error('Cliente inválido.');
  const clientes = { ...prefs.clientes };
  if (escolha === null || escolha === undefined) {
    delete clientes[chave];
    return { ...prefs, clientes };
  }
  if (typeof escolha !== 'object') throw new Error('Escolha um ícone ou uma imagem.');
  const { icone, imagem } = escolha;
  if ((icone === undefined) === (imagem === undefined)) throw new Error('Escolha um ícone ou uma imagem (um dos dois).');
  let nova: ClientIcon;
  if (imagem !== undefined) {
    const erro = checkImageDataUrl(imagem);
    if (erro) throw new Error(erro);
    const outras = Object.entries(clientes).reduce((s, [k, v]) => s + (k !== chave && v.imagem ? tamanhoImagem(v.imagem) : 0), 0);
    if (outras + tamanhoImagem(imagem) > ICON_LIMITS.imagensBytes) {
      throw new Error('Espaço das imagens de clientes esgotado. Remova a imagem de outro cliente ou use um ícone.');
    }
    nova = { imagem };
  } else {
    const erro = checkIconName(icone);
    if (erro) throw new Error(erro);
    nova = { icone: icone! };
  }
  if (!Object.hasOwn(clientes, chave) && Object.keys(clientes).length >= ICON_LIMITS.clientes) {
    throw new Error(`Já há ${ICON_LIMITS.clientes} clientes com ícone. Volte alguns para as iniciais.`);
  }
  clientes[chave] = nova;
  return { ...prefs, clientes };
}
