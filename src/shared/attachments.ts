// Anexos do chat. Só funções puras: o renderer também importa este arquivo.
//
// Os arquivos anexados viajam no texto da mensagem, numa lista no fim. O agente lê os caminhos
// e abre os arquivos com as próprias ferramentas; o chat tira a lista do texto e mostra fichas.

const HEAD = '[Arquivos anexados]';
export const MAX_ATTACH_BYTES = 50 * 1024 * 1024;

export function withAttachments(texto: string, caminhos: string[]): string {
  if (!caminhos.length) return texto;
  return `${texto}\n\n${HEAD}\n${caminhos.map((c) => `- ${c}`).join('\n')}`;
}

export function splitAttachments(texto: string): { texto: string; anexos: string[] } {
  const i = texto.lastIndexOf(`\n\n${HEAD}\n`);
  if (i < 0) return { texto, anexos: [] };
  const linhas = texto.slice(i + HEAD.length + 3).split('\n');
  if (!linhas.length || !linhas.every((l) => l.startsWith('- ') && l.length > 2)) return { texto, anexos: [] };
  return { texto: texto.slice(0, i), anexos: linhas.map((l) => l.slice(2)) };
}

/** Nome do arquivo para mostrar (o último pedaço do caminho). */
export function fileName(caminho: string): string {
  return caminho.split(/[\\/]/).filter(Boolean).at(-1) ?? caminho;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
export const isImage = (caminho: string): boolean => IMAGE_EXT.test(caminho);

/**
 * Parece um caminho de arquivo? (código inline na resposta do agente). Sem espaço, com barra
 * ou com extensão. Quem decide se é link é o processo principal, que confere se o arquivo existe.
 */
export function looksLikePath(texto: string): boolean {
  const t = texto.trim();
  if (!t || t.length > 260 || /[\s<>|*?"]/.test(t) || /^[a-z]{2,}:\/\/?/i.test(t)) return false;
  return /[\\/]/.test(t) || /^[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7}(:\d+(:\d+)?)?$/.test(t);
}
