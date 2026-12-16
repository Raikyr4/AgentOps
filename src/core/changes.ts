// O que o agente mexeu num turno: compara o estado dos arquivos da pasta do projeto (Git) antes e
// depois. Só lê: nunca muda o índice nem o working tree. Pasta fora do Git não tem resumo.

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type GitFn = (cwd: string, args: string[]) => Promise<string>;

export interface FileChange {
  caminho: string;
  /** A: novo, M: alterado, D: apagado. */
  status: 'A' | 'M' | 'D';
  /** Linhas a mais e a menos em relação ao último commit (undefined em binário). */
  mais?: number;
  menos?: number;
}

/** Arquivo sujo → hash do conteúdo ('-' se apagado). Arquivos limpos ficam de fora. */
export type Snapshot = Map<string, string>;

const MAX_ARQUIVOS = 2_000;

/** Caminhos sujos e o status de cada um (git status --porcelain -z, com renomes). */
export async function dirtyFiles(git: GitFn, cwd: string): Promise<Map<string, string>> {
  const out = await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const parts = out.split('\0');
  const files = new Map<string, string>();
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p.length < 4) continue;
    const xy = p.slice(0, 2);
    files.set(p.slice(3), xy);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // o caminho antigo vem em seguida
  }
  return files;
}

export async function snapshot(git: GitFn, cwd: string): Promise<Snapshot | undefined> {
  try {
    if ((await git(cwd, ['rev-parse', '--is-inside-work-tree'])).trim() !== 'true') return undefined;
  } catch {
    return undefined;
  }
  const dirty = await dirtyFiles(git, cwd);
  if (dirty.size > MAX_ARQUIVOS) return undefined;
  const snap: Snapshot = new Map();
  const existentes: string[] = [];
  for (const f of dirty.keys()) {
    if (exists(join(cwd, f))) existentes.push(f);
    else snap.set(f, '-');
  }
  // hash-object em lotes (linha de comando tem limite no Windows).
  for (let i = 0; i < existentes.length; i += 200) {
    const lote = existentes.slice(i, i + 200);
    const hashes = (await git(cwd, ['hash-object', '--', ...lote])).split('\n').map((h) => h.trim()).filter(Boolean);
    lote.forEach((f, j) => snap.set(f, hashes[j] ?? '?'));
  }
  return snap;
}

function exists(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Arquivos que mudaram entre o snapshot e agora, com +/- em relação ao último commit. */
export async function changesSince(git: GitFn, cwd: string, antes: Snapshot): Promise<FileChange[]> {
  const depois = await snapshot(git, cwd);
  if (!depois) return [];
  const mudou = [...new Set([...antes.keys(), ...depois.keys()])].filter((f) => antes.get(f) !== depois.get(f)).sort();
  if (!mudou.length) return [];

  const dirty = await dirtyFiles(git, cwd);
  const stat = new Map<string, { mais?: number; menos?: number }>();
  const tracked = mudou.filter((f) => dirty.get(f) !== '??');
  for (let i = 0; i < tracked.length; i += 200) {
    const out = await git(cwd, ['diff', '--numstat', 'HEAD', '--', ...tracked.slice(i, i + 200)]).catch(() => '');
    for (const line of out.split('\n')) {
      const [a, d, ...rest] = line.split('\t');
      if (!rest.length) continue;
      stat.set(rest.join('\t'), { mais: a === '-' ? undefined : Number(a), menos: d === '-' ? undefined : Number(d) });
    }
  }
  return mudou.map((caminho) => {
    const xy = dirty.get(caminho);
    if (xy === '??') return { caminho, status: 'A' as const, mais: countLines(join(cwd, caminho)), menos: 0 };
    const status: FileChange['status'] = !xy ? 'M' : xy.includes('D') ? 'D' : xy.includes('A') ? 'A' : 'M';
    // Voltou ao estado do commit: alterado, sem diferença líquida.
    return { caminho, status, ...(stat.get(caminho) ?? (xy ? {} : { mais: 0, menos: 0 })) };
  });
}

function countLines(p: string): number | undefined {
  try {
    const buf = readFileSync(p);
    if (buf.length > 5_000_000 || buf.includes(0)) return undefined;
    const s = buf.toString('utf8');
    return s ? s.split('\n').length - (s.endsWith('\n') ? 1 : 0) : 0;
  } catch {
    return undefined;
  }
}

/** Diff de um arquivo em relação ao último commit (arquivo novo: todo o conteúdo). */
export async function fileDiff(git: GitFn, cwd: string, caminho: string): Promise<string> {
  const dirty = await dirtyFiles(git, cwd);
  if (dirty.get(caminho) === '??') {
    let texto: string;
    try {
      const buf = readFileSync(join(cwd, caminho));
      if (buf.includes(0)) return `Arquivo novo (binário): ${caminho}`;
      texto = buf.toString('utf8');
    } catch {
      return `Arquivo novo: ${caminho}`;
    }
    const linhas = texto.replace(/\n$/, '').split('\n');
    return [`--- /dev/null`, `+++ b/${caminho}`, `@@ -0,0 +1,${linhas.length} @@`, ...linhas.map((l) => `+${l}`)].join('\n');
  }
  return git(cwd, ['diff', 'HEAD', '--', caminho]);
}
