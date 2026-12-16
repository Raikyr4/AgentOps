// IPC da entrada no AgentOps (tela Entrar). Regras em src/core/machine-login.ts.

import { spawn } from 'node:child_process';
import { userInfo } from 'node:os';
import type { Store } from '../core/db.ts';
import { LoginError, LOGON_SCRIPT, machineUser, sameUser, splitLogin, validateWindowsLogin, type LogonRunner } from '../core/machine-login.ts';
import { isWin } from '../engine/platform.ts';
import type { SessionInfo } from '../shared/api.ts';

const LEMBRADO = 'sessao:lembrado';

interface Lembrado {
  /** Login que entrou (DOMINIO\usuario ou UPN). Nunca a senha. */
  login: string;
  /** Usuário do sistema na hora: o login lembrado só vale para ele. */
  sistema: string;
}

/** PowerShell com o script codificado nos argumentos e a senha só na entrada padrão. */
export const runPowerShell: LogonRunner = (entrada) => new Promise((resolve, reject) => {
  const script = Buffer.from(LOGON_SCRIPT, 'utf16le').toString('base64');
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', script], { windowsHide: true });
  let out = '';
  const timer = setTimeout(() => { p.kill(); reject(new Error('o Windows demorou demais para responder')); }, 30_000);
  p.stdout.on('data', (d) => { out += String(d); });
  p.on('error', (err) => { clearTimeout(timer); reject(err); });
  p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  p.stdin.end(entrada);
});

export function sessionHandlers(deps: { store: Store; run?: LogonRunner }) {
  const { store, run = runPowerShell } = deps;
  const env = process.env;
  const sistema = () => machineUser(env, isWin, userInfo().username);
  let atual: string | undefined;

  const lembrado = (): Lembrado | undefined => {
    const l = store.getSetting<Lembrado>(LEMBRADO);
    return l?.login && sameUser(l.sistema, sistema(), env.COMPUTERNAME) ? l : undefined;
  };
  const info = (): SessionInfo => ({
    login: atual,
    padrao: lembrado()?.login ?? sistema(),
    senha: isWin,
    lembrado: !!lembrado(),
  });

  return {
    /** Abre direto com o login lembrado (mesmo usuário do sistema, sem Sair desde então). */
    session: (): SessionInfo => {
      if (!atual) atual = lembrado()?.login;
      return info();
    },
    signIn: async (usuario: string, senha: string, lembrar: boolean): Promise<SessionInfo> => {
      let login: string;
      if (isWin) login = await validateWindowsLogin(String(usuario ?? ''), String(senha ?? ''), run, env.USERDOMAIN || env.COMPUTERNAME);
      else {
        // Sem senha fora do Windows: só o usuário da sessão do sistema entra.
        login = splitLogin(sistema()).nome;
        if (usuario && String(usuario).trim() && String(usuario).trim() !== login) throw new LoginError(`Neste computador só entra o usuário da sessão: ${login}.`);
      }
      atual = login;
      store.setSetting(LEMBRADO, lembrar ? { login, sistema: sistema() } satisfies Lembrado : undefined);
      return info();
    },
    /** Sair: a próxima abertura pede usuário e senha de novo. */
    signOut: (): SessionInfo => {
      atual = undefined;
      store.setSetting(LEMBRADO, undefined);
      return info();
    },
  };
}
