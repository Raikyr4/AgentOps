// Entrada no AgentOps com o usuário desta máquina.
//
// No Windows: usuário e senha da rede (os mesmos do Windows), conferidos pelo próprio Windows
// (LogonUserW, logon de rede: só confere a senha, não abre sessão). A senha vai para o PowerShell
// pela entrada padrão (nunca pela linha de comando, que aparece na lista de processos), não é guardada
// e não vai para log. Fora do Windows não há senha: vale o usuário da sessão do sistema.
//
// "Lembrar" guarda só o login (nunca a senha) e o usuário do sistema que entrou; o AgentOps abre direto
// enquanto o usuário do sistema for o mesmo e ninguém clicar em Sair.

export interface MachineEnv {
  USERNAME?: string;
  USERDOMAIN?: string;
  COMPUTERNAME?: string;
  USER?: string;
}

export interface SplitLogin {
  /** Nome que vai para o Windows (sem domínio, ou o UPN inteiro). */
  nome: string;
  /** Domínio; undefined quando o login é um UPN (usuario@empresa.com). */
  dominio?: string;
  /** Forma normalizada, para mostrar e guardar: DOMINIO\usuario ou usuario@empresa.com. */
  login: string;
}

export class LoginError extends Error {}

export function defaultDomain(env: MachineEnv): string {
  return env.USERDOMAIN || env.COMPUTERNAME || '.';
}

/** Usuário da sessão atual do sistema: DOMINIO\usuario no Windows, o nome do usuário nos outros. */
export function machineUser(env: MachineEnv, windows: boolean, osUser = ''): string {
  if (!windows) return env.USER || osUser;
  return `${defaultDomain(env)}\\${env.USERNAME || osUser}`;
}

/** "DOM\joao" | "joao@dom.com" | "joao" (usa o domínio padrão) -> partes e forma normalizada. */
export function splitLogin(usuario: string, dominio?: string): SplitLogin {
  const u = (usuario ?? '').trim();
  if (!u) throw new LoginError('Informe o usuário.');
  if (u.includes('\\')) {
    const i = u.indexOf('\\');
    const dom = u.slice(0, i).trim() || (dominio ?? '.');
    const nome = u.slice(i + 1).trim();
    if (!nome) throw new LoginError('Informe o usuário depois da barra.');
    return { nome, dominio: dom, login: `${dom.toUpperCase()}\\${nome.toLowerCase()}` };
  }
  if (u.includes('@')) return { nome: u, login: u.toLowerCase() };
  const dom = (dominio ?? '.').trim() || '.';
  return { nome: u, dominio: dom, login: `${dom.toUpperCase()}\\${u.toLowerCase()}` };
}

/** Mesmo usuário? (sem diferenciar maiúsculas; "." vale como o nome do computador). */
export function sameUser(a: string, b: string, computador = ''): boolean {
  const norm = (s: string) => s.trim().toLowerCase().replace(/^\.\\/, `${computador.toLowerCase()}\\`);
  return !!a && !!b && norm(a) === norm(b);
}

/** Erros mais comuns do LogonUser, na língua de quem usa. */
export const LOGON_MESSAGES: Record<number, string> = {
  1326: 'usuário ou senha incorretos',
  1327: 'a conta tem restrição de acesso (horário ou estação)',
  1328: 'a conta não pode entrar neste horário',
  1329: 'a conta não pode entrar neste computador',
  1330: 'a senha expirou: troque a senha no Windows e tente de novo',
  1331: 'a conta está desabilitada',
  1907: 'a senha precisa ser trocada antes do primeiro uso',
  1909: 'a conta está bloqueada (muitas tentativas): procure o suporte',
  1311: 'não há servidor de domínio disponível (confira a rede ou a VPN)',
  1385: 'a conta não tem permissão de logon neste computador',
  1793: 'a conta expirou',
};

/**
 * Script do PowerShell: lê uma linha JSON da entrada padrão ({u, d, p}), chama LogonUserW com
 * LOGON32_LOGON_NETWORK (3) e responde "OK" ou "ERR <código>". Não escreve a senha em lugar nenhum.
 */
export const LOGON_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$j = [Console]::In.ReadLine() | ConvertFrom-Json',
  "Add-Type -Namespace AgentOpsLogin -Name Api -MemberDefinition '[DllImport(\"advapi32.dll\", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool LogonUser(string u, string d, string p, int t, int pr, out IntPtr h); [DllImport(\"kernel32.dll\")] public static extern bool CloseHandle(IntPtr h);'",
  '$h = [IntPtr]::Zero',
  'if ([AgentOpsLogin.Api]::LogonUser($j.u, $j.d, $j.p, 3, 0, [ref]$h)) { [void][AgentOpsLogin.Api]::CloseHandle($h); "OK" }',
  'else { "ERR " + [Runtime.InteropServices.Marshal]::GetLastWin32Error() }',
].join('\n');

/** JSON só com ASCII: o PowerShell lê a entrada padrão na página de código do console. */
export function asciiJson(v: unknown): string {
  return JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Roda o script com `entrada` na entrada padrão e devolve a saída. */
export type LogonRunner = (entrada: string) => Promise<{ code: number | null; out: string }>;

/** Confere usuário e senha no Windows. Devolve o login normalizado ou lança LoginError. */
export async function validateWindowsLogin(usuario: string, senha: string, run: LogonRunner, dominio?: string): Promise<string> {
  const { nome, dominio: dom, login } = splitLogin(usuario, dominio);
  if (!senha) throw new LoginError('Informe a senha.');
  let r: { code: number | null; out: string };
  try {
    r = await run(asciiJson({ u: nome, d: dom ?? null, p: senha }) + '\n');
  } catch (err) {
    throw new LoginError(`Não deu para conferir no Windows: ${(err as Error).message}`);
  }
  const linha = r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
  if (linha === 'OK') return login;
  const m = /^ERR (\d+)$/.exec(linha);
  if (m) {
    const codigo = Number(m[1]);
    throw new LoginError(LOGON_MESSAGES[codigo] ?? `o Windows recusou o login (código ${codigo})`);
  }
  throw new LoginError('Não deu para conferir no Windows (o PowerShell não respondeu como esperado).');
}
