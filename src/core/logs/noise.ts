// Regras de ruído: erros conhecidos que não interessam (timeout de cliente, bot, health check).
// Uma ocorrência suprimida não vira assinatura; só conta por hora, para mostrar quanto foi filtrado.

import type { NoiseRule, Occurrence, Signature } from './types.ts';

interface Compiled {
  id: string;
  tipo?: string;
  mensagem?: RegExp;
  frame?: RegExp;
  assinatura?: string;
}

function regex(texto: string, onde: string): RegExp {
  try {
    return new RegExp(texto, 'i');
  } catch {
    throw new Error(`Expressão inválida em ${onde}: ${texto}`);
  }
}

/** Confere uma regra sem compilar o resto: erro de digitação aparece ao salvar, não na coleta. */
export function checkNoiseRule(r: NoiseRule): string | undefined {
  if (!r.id?.trim()) return 'Regra de ruído sem id.';
  if (!r.motivo?.trim()) return 'Diga o motivo da regra de ruído.';
  if (!r.tipo && !r.mensagem && !r.frame && !r.assinatura) return 'A regra precisa de ao menos um critério: tipo, mensagem, frame ou assinatura.';
  try {
    if (r.mensagem) regex(r.mensagem, 'mensagem');
    if (r.frame) regex(r.frame, 'frame');
  } catch (e) {
    return (e as Error).message;
  }
  return undefined;
}

export class Noise {
  regras: Compiled[];

  constructor(regras: NoiseRule[]) {
    this.regras = regras.map((r) => {
      const problema = checkNoiseRule(r);
      if (problema) throw new Error(problema);
      return {
        id: r.id,
        tipo: r.tipo || undefined,
        mensagem: r.mensagem ? regex(r.mensagem, `${r.id}.mensagem`) : undefined,
        frame: r.frame ? regex(r.frame, `${r.id}.frame`) : undefined,
        assinatura: r.assinatura || undefined,
      };
    });
  }

  /** Id da regra que suprime a ocorrência, ou null. Todos os critérios da regra precisam bater. */
  match(o: Pick<Occurrence, 'mensagem'>, a: Signature): string | null {
    for (const r of this.regras) {
      if (r.assinatura && r.assinatura !== a.id) continue;
      if (r.tipo && r.tipo !== a.tipoRaiz && r.tipo !== a.tipo) continue;
      if (r.mensagem && !r.mensagem.test(o.mensagem)) continue;
      if (r.frame && !a.frames.some((f) => r.frame!.test(f.metodo))) continue;
      return r.id;
    }
    return null;
  }
}
