export interface Question {
  pergunta: string;
  opcoes?: string[];
}

export const QUESTION_INSTRUCTION = [
  'Se precisar de uma resposta do usuário antes de continuar, encerre o turno com um bloco pergunta:',
  '```pergunta',
  '{"pergunta":"Qual ambiente devo usar?","opcoes":["Teste","Homologação"]}',
  '```',
  'O campo opcoes é opcional e o usuário também pode responder em texto livre.',
  'Espere a resposta no próximo turno. Se o passo pede um bloco JSON de respostas, entregue-o somente quando o passo terminar.',
].join('\n');

type Marker = 'pergunta' | 'proposta';

const opening = (marker: Marker) => new RegExp('(?:^|\\r?\\n)[ \\t]*```' + marker + '(?=[ \\t\\r\\n]|$)', 'g');

export function finalBlock(texto: string, marker: Marker): { texto: string; payload: string } | undefined {
  const start = [...texto.matchAll(opening(marker))].at(-1);
  if (!start) return;
  const tail = /^[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```\s*$/.exec(texto.slice(start.index + start[0].length));
  if (tail) return { texto: texto.slice(0, start.index).trimEnd(), payload: tail[1]! };
}

export function extractQuestion(texto: string): { texto: string; pergunta?: Question } {
  const block = finalBlock(texto, 'pergunta');
  if (!block) return { texto };
  try {
    const value = JSON.parse(block.payload);
    if (typeof value?.pergunta !== 'string' || !value.pergunta.trim()) return { texto };
    const opcoes: unknown = value.opcoes;
    if (opcoes !== undefined && (!Array.isArray(opcoes) || opcoes.some((v) => typeof v !== 'string' || !v.trim()))) {
      return { texto };
    }
    return {
      texto: block.texto,
      pergunta: { pergunta: value.pergunta.trim(), opcoes: Array.isArray(opcoes) ? opcoes.map((v: string) => v.trim()) : undefined },
    };
  } catch {
    return { texto };
  }
}

export function hideStreamingBlock(texto: string, marker: Marker): string {
  const start = texto.search(opening(marker));
  return start < 0 ? texto : texto.slice(0, start).trimEnd();
}
