// Lê os modelos das ferramentas da equipe (resources/support-tools/<id>/): o SKILL.md vira o conteúdo da skill e os
// outros arquivos (scripts, guias, dados) vão como arquivos de apoio, com o caminho relativo à pasta da ferramenta.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { knownTools } from '../shared/support-tools.ts';
import type { KitSkill } from './support-kit.ts';

/** Pasta dos modelos ao rodar do código-fonte (testes). O processo principal passa a dele. */
export const SUPPORT_TOOLS_DIR = join(import.meta.dirname, '..', '..', 'resources', 'support-tools');

function walk(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir).sort()) {
    if (nome === '__pycache__' || nome.endsWith('.pyc')) continue; // cache do Python não vai para a pasta de agentes
    const abs = join(dir, nome);
    const r = rel ? `${rel}/${nome}` : nome;
    if (statSync(abs).isDirectory()) out.push(...walk(abs, r));
    else out.push(r);
  }
  return out;
}

/** As ferramentas escolhidas, como skills do kit. Modelo que falta é erro: o time não fica pela metade. */
export function loadSupportTools(dir: string, ids: string[]): KitSkill[] {
  return knownTools(ids).map((t) => {
    const base = join(dir, t.id);
    if (!existsSync(join(base, 'SKILL.md'))) throw new Error(`Modelo da ferramenta "${t.titulo}" não encontrado em ${base}.`);
    const arquivos: Record<string, string> = {};
    for (const rel of walk(base)) if (rel !== 'SKILL.md') arquivos[rel] = readFileSync(join(base, rel), 'utf8');
    // O cache que o Python grava ao rodar os scripts não vai no Enviar da equipe.
    if (t.python) arquivos['.gitignore'] ??= '__pycache__/\n*.pyc';
    return { nome: t.id, descricao: t.descricao, conteudo: readFileSync(join(base, 'SKILL.md'), 'utf8').trim(), arquivos, ...(t.daEquipe ? { daEquipe: t.daEquipe } : {}) };
  });
}
