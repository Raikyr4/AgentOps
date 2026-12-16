// Pastas de agentes: cada agente, skill e workflow mora numa pasta escolhida ao criar (a de um
// projeto ou a do repositório da equipe). O AgentOps junta todas numa configuração só.
//
//   <pasta>/.agentops/agents|skills|workflows   pasta de projeto comum (não suja a raiz)
//   <pasta>/agents|skills|workflows          repositório da equipe (layout de sempre)
//
// Nomes podem se repetir entre pastas: quem procura por nome olha primeiro na mesma pasta
// (`scopedConfig`) e só depois nas outras.

import { existsSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { crossProblems, readConfigFiles, type Config, type Origin } from './config.ts';

export const AGENTOPS_DIR = '.agentops';

export interface AgentFolder {
  /** Pasta escolhida (absoluta). */
  pasta: string;
  /** Remoto, quando a pasta veio de um clone. */
  url?: string;
}

const isWin = process.platform === 'win32';

/** Caminho absoluto e sem barra no fim, para comparar e guardar. */
export function normalizeFolder(p: string): string {
  return resolve(String(p).trim()).replace(/[\\/]+$/, '') || resolve(String(p).trim());
}

export function samePath(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = normalizeFolder(a);
  const y = normalizeFolder(b);
  return isWin ? x.toLowerCase() === y.toLowerCase() : x === y;
}

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/**
 * Onde ficam os arquivos dentro da pasta: `.agentops/` se já existir; a raiz, se ela já tem
 * agents/, skills/ ou workflows/ (repositório da equipe); senão `.agentops/`.
 */
export function folderRoot(pasta: string): string {
  if (isDir(join(pasta, AGENTOPS_DIR))) return join(pasta, AGENTOPS_DIR);
  if (['agents', 'skills', 'workflows'].some((d) => isDir(join(pasta, d)))) return pasta;
  return join(pasta, AGENTOPS_DIR);
}

/** Caminho com barras normais (é a chave dos itens na interface). */
const slash = (p: string) => p.split(/[\\/]/).join('/');

/** Junta a configuração de todas as pastas. `arquivo` vira absoluto (único entre pastas). */
export function readLibraries(pastas: string[]): Config {
  const out: Config = { agents: [], skills: [], workflows: [], problemas: [] };
  for (const pasta of pastas) {
    if (!existsSync(pasta)) {
      out.problemas.push({ origem: pasta, arquivo: pasta, mensagem: 'a pasta não existe mais' });
      continue;
    }
    const root = folderRoot(pasta);
    const cfg = readConfigFiles(root);
    const tag = <T extends Origin & { arquivo: string }>(x: T): T => {
      const abs = join(root, x.arquivo);
      return { ...x, origem: pasta, local: slash(relative(pasta, abs)), arquivo: slash(abs) };
    };
    out.agents.push(...cfg.agents.map(tag));
    out.skills.push(...cfg.skills.map(tag));
    out.workflows.push(...cfg.workflows.map(tag));
    out.problemas.push(...cfg.problemas.map((p) => ({ ...p, origem: pasta, arquivo: slash(join(relative(pasta, root), p.arquivo)) })));
  }
  // Referências valem entre pastas (a da mesma pasta tem preferência, mas a de outra também serve).
  out.problemas.push(...crossProblems(out).map((p) => ({ ...p, arquivo: localOf(out, p.arquivo) })));
  return out;
}

function localOf(cfg: Config, arquivo: string): string {
  const item = [...cfg.agents, ...cfg.skills, ...cfg.workflows].find((x) => x.arquivo === arquivo);
  return item?.local ?? arquivo;
}

/**
 * A configuração vista de uma pasta: os itens dela primeiro e, de cada nome repetido, só o
 * primeiro. Assim um `find` por nome acha o da mesma pasta antes do de outra.
 */
export function scopedConfig(cfg: Config, origem?: string): Config {
  const ord = <T extends Origin & { nome: string }>(list: T[]): T[] => {
    const sorted = origem ? [...list.filter((x) => samePath(x.origem, origem)), ...list.filter((x) => !samePath(x.origem, origem))] : list;
    const seen = new Set<string>();
    return sorted.filter((x) => !seen.has(x.nome) && !!seen.add(x.nome));
  };
  return { agents: ord(cfg.agents), skills: ord(cfg.skills), workflows: ord(cfg.workflows), problemas: cfg.problemas };
}

/** Pasta registrada que contém o arquivo, e o caminho dele relativo à raiz de configuração. */
export function locate(pastas: string[], arquivo: string): { pasta: string; root: string; rel: string } | undefined {
  const abs = normalizeFolder(arquivo);
  for (const pasta of pastas) {
    const root = folderRoot(pasta);
    const rel = relative(root, abs);
    if (rel && !rel.startsWith('..') && !/^[a-z]:/i.test(rel) && !rel.startsWith('/') && !rel.startsWith('\\')) return { pasta, root, rel: slash(rel) };
  }
  return undefined;
}

/** Nome curto da pasta para a barra lateral. */
export function folderName(pasta: string): string {
  return basename(normalizeFolder(pasta)) || pasta;
}
