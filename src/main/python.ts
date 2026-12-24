// Confere se há Python 3 na máquina (as ferramentas da equipe rodam scripts .py). Só lê a versão: nada é instalado.
// No Windows, o "python" da Microsoft Store que só abre a loja não conta: a saída dele não traz "Python 3.x".

import { execFile } from 'node:child_process';
import type { PythonStatus } from '../shared/api.ts';

function versionOf(cmd: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 8000, windowsHide: true }, (_err, stdout, stderr) => {
      const m = /Python (3\.\d+(?:\.\d+)?)/.exec(`${stdout ?? ''}\n${stderr ?? ''}`);
      resolve(m?.[1]);
    });
  });
}

export async function pythonStatus(): Promise<PythonStatus> {
  const tentativas: [string, string[]][] = process.platform === 'win32'
    ? [['python', ['--version']], ['py', ['-3', '--version']]]
    : [['python3', ['--version']], ['python', ['--version']]];
  for (const [cmd, args] of tentativas) {
    const versao = await versionOf(cmd, args);
    if (versao) return { ok: true, versao, comando: cmd };
  }
  return { ok: false };
}
