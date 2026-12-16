// Diferenças de sistema na hora de chamar os CLIs: achar o executável no PATH, rodar um atalho
// .cmd do npm sem passar pelo cmd.exe (que estraga argumentos com quebra de linha) e encerrar
// um processo junto com os filhos.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

export const isWin = process.platform === 'win32';

/** Programa, argumentos e variáveis a mais para chamar `spawn` sem shell. */
export interface Spawnable {
  file: string;
  args: string[];
  env: Record<string, string>;
}

const WIN_EXTS = ['.com', '.exe', '.bat', '.cmd'];
const endsWithAny = (name: string, exts: string[]) => exts.some((e) => name.toLowerCase().endsWith(e));

/**
 * Nomes procurados em cada pasta do PATH. No Windows só valem nomes com extensão de executável:
 * o arquivo sem extensão que o npm instala ao lado do .cmd é um script sh.
 */
function namesFor(cmd: string): string[] {
  if (!isWin || endsWithAny(cmd, WIN_EXTS)) return [cmd];
  const fromEnv = (process.env.PATHEXT ?? '')
    .split(';')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => WIN_EXTS.includes(e));
  return (fromEnv.length ? fromEnv : WIN_EXTS).map((e) => cmd + e);
}

/** Caminho do programa com esse nome no PATH, na ordem em que o sistema procuraria. */
export function findOnPath(cmd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  const names = namesFor(cmd);
  for (const dir of dirs) {
    const hit = names.map((n) => join(dir, n)).find((p) => existsSync(p));
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Lê um atalho .cmd do npm (também pnpm e yarn). A linha que repassa os argumentos (`%*`) traz,
 * entre aspas e relativo à pasta do atalho, o script do pacote ou um .exe dele.
 */
function npmShimTarget(shim: string): { file: string; args: string[] } | undefined {
  let script: string;
  try {
    script = readFileSync(shim, 'utf8');
  } catch {
    return undefined;
  }
  const relative = script
    .split(/\r?\n/)
    .filter((line) => line.includes('%*'))
    .flatMap((line) => [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? ''))
    .filter((token) => /^%~?dp0%?\\/i.test(token))
    .map((token) => token.replace(/^%~?dp0%?\\/i, ''))
    .pop();
  if (!relative) return undefined;

  const base = dirname(shim);
  const target = join(base, relative);
  if (!existsSync(target)) return undefined;
  if (endsWithAny(target, ['.exe', '.com'])) return { file: target, args: [] };

  // Script do pacote: o atalho usa o node.exe da mesma pasta, se houver, senão o programa de "_prog" no PATH.
  const local = join(base, 'node.exe');
  const prog = [...script.matchAll(/SET\s+"_prog=([^"]+)"/gi)].map((m) => m[1] ?? '').find((v) => v && !v.includes('%')) ?? 'node';
  const runtime = existsSync(local) ? local : findOnPath(prog.replace(/\.exe$/i, ''));
  return runtime ? { file: runtime, args: [target] } : undefined;
}

/**
 * Como chamar `bin args` sem shell. Script .js/.mjs/.cjs roda com o próprio Node (no Electron, o
 * mesmo executável em modo Node). No Windows, um .cmd do npm vira uma chamada direta ao que ele roda.
 */
export function spawnable(bin: string, args: string[]): Spawnable {
  if (/\.[cm]?js$/i.test(bin)) {
    return { file: process.execPath, args: [bin, ...args], env: { ELECTRON_RUN_AS_NODE: '1' } };
  }
  const bare = !isAbsolute(bin) && !bin.includes('/') && !bin.includes('\\');
  const resolved = bare ? findOnPath(bin) ?? bin : bin;
  if (!isWin || !endsWithAny(resolved, ['.cmd', '.bat'])) return { file: resolved, args, env: {} };

  const target = npmShimTarget(resolved);
  if (!target) {
    throw Object.assign(new Error(`Não sei rodar "${resolved}" sem o cmd.exe.`), { code: 'EFTYPE' });
  }
  return { file: target.file, args: [...target.args, ...args], env: {} };
}

/** Encerra o processo e os filhos. No Windows não há sinal para a árvore: quem faz é o taskkill /T. */
export function killTree(pid: number): void {
  if (!isWin) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // o processo já terminou
    }
    return;
  }
  const killer = spawn('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' });
  killer.on('error', () => {
    try {
      process.kill(pid);
    } catch {
      // o processo já terminou
    }
  });
  killer.unref();
}
