// Conta do GitHub ligada ao AgentOps, de dois jeitos:
//
// - "maquina": o login que já existe nesta máquina. O AgentOps pergunta ao `gh` oficial quem está logado
//   (`gh auth status`, `gh api user`) e deixa o Git usar o gerenciador de credenciais de sempre.
//   O token do `gh` nunca é lido pelo AgentOps.
// - "token": um token pessoal colado pelo dev. Fica cifrado nos dados locais (safeStorage do Electron,
//   no processo principal), nunca volta para a interface e só entra nas chamadas do Git ao github.com
//   por variável de ambiente (nunca na linha de comando, que aparece na lista de processos).
//
// O token não vai para o ambiente dos agentes: publicar continua passando pela aprovação de comandos.

export type GithubMode = 'nenhum' | 'maquina' | 'token';

export interface GithubUser {
  login: string;
  nome?: string;
  avatar?: string;
}

export interface GithubStatus {
  modo: GithubMode;
  /** Conta conferida (login do GitHub). */
  usuario?: GithubUser;
  /** Escopos do token clássico (o token fino não informa). */
  escopos?: string[];
  /** Contas logadas no `gh` desta máquina e qual está ativa. */
  contasMaquina?: { login: string; ativa: boolean }[];
  /** `gh` instalado? (no modo máquina, sem ele só dá para usar o Git com as credenciais do sistema). */
  gh?: boolean;
  /** Nome e e-mail do Git desta máquina (autor dos commits). */
  git?: { nome?: string; email?: string };
  erro?: string;
  conferidoEm: number;
}

export interface GithubRepo {
  nome: string;
  url: string;
  privado: boolean;
  descricao?: string;
  atualizadoEm?: string;
}

type Fetch = typeof fetch;
/** Roda um comando curto e devolve código e saída (stdout + stderr). */
export type Capture = (bin: string, args: string[]) => Promise<{ code: number | null; out: string }>;

const API = 'https://api.github.com';
const HEADERS = { Accept: 'application/vnd.github+json', 'User-Agent': 'AgentOps', 'X-GitHub-Api-Version': '2022-11-28' };

/** Formato de token do GitHub (clássico ghp_, fino github_pat_, OAuth gho_...). Só letras, números e _. */
export function validToken(t: string): boolean {
  return t.length >= 20 && t.length <= 300 && /^[A-Za-z0-9_]+$/.test(t);
}

/** Confere o token em GET /user. Devolve o login, o nome e os escopos; nunca o token. */
export async function checkToken(token: string, f: Fetch = fetch): Promise<Pick<GithubStatus, 'usuario' | 'escopos' | 'erro'>> {
  try {
    const r = await f(`${API}/user`, { headers: { ...HEADERS, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401) return { erro: 'O GitHub recusou o token (401): expirado, revogado ou digitado errado.' };
    if (r.status === 403) return { erro: 'O GitHub negou o acesso (403). Confira se o token pode ler o perfil.' };
    if (!r.ok) return { erro: `O GitHub respondeu ${r.status}.` };
    const j = (await r.json()) as { login?: unknown; name?: unknown; avatar_url?: unknown };
    const escopos = r.headers.get('x-oauth-scopes');
    return {
      usuario: { login: String(j.login ?? ''), nome: typeof j.name === 'string' && j.name ? j.name : undefined, avatar: typeof j.avatar_url === 'string' ? j.avatar_url : undefined },
      escopos: escopos == null ? undefined : escopos.split(',').map((x) => x.trim()).filter(Boolean),
    };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { erro: `Não deu para falar com o GitHub: ${err.cause?.code ?? err.message}` };
  }
}

/**
 * Contas do `gh auth status` (github.com). O formato muda entre versões; o que importa é
 * "Logged in to github.com account <login>" e a linha "Active account: true|false" logo depois.
 */
export function parseGhStatus(out: string): { login: string; ativa: boolean }[] {
  const contas: { login: string; ativa: boolean }[] = [];
  const linhas = out.split(/\r?\n/);
  for (let i = 0; i < linhas.length; i++) {
    const m = /Logged in to github\.com (?:account|as) ([\w-]+)/i.exec(linhas[i]!);
    if (!m) continue;
    let ativa = true;
    for (let j = i + 1; j < Math.min(i + 6, linhas.length); j++) {
      if (/Logged in to/i.test(linhas[j]!)) break;
      const a = /Active account:\s*(true|false)/i.exec(linhas[j]!);
      if (a) { ativa = a[1]!.toLowerCase() === 'true'; break; }
    }
    contas.push({ login: m[1]!, ativa });
  }
  // Versões antigas não têm "Active account": com uma conta só, ela é a ativa.
  if (contas.length > 1 && contas.every((c) => c.ativa)) contas.forEach((c, i) => { c.ativa = i === 0; });
  return contas;
}

/** Login da máquina: contas do `gh`, o usuário ativo e o nome/e-mail do Git. */
export async function machineStatus(capture: Capture): Promise<Omit<GithubStatus, 'modo' | 'conferidoEm'>> {
  const [nome, email] = await Promise.all([
    capture('git', ['config', '--global', 'user.name']).then((r) => r.out.trim() || undefined).catch(() => undefined),
    capture('git', ['config', '--global', 'user.email']).then((r) => r.out.trim() || undefined).catch(() => undefined),
  ]);
  const git = { nome, email };
  const st = await capture('gh', ['auth', 'status', '--hostname', 'github.com']);
  if (st.code === -1) {
    return { gh: false, git, erro: 'O GitHub CLI (gh) não está instalado. O Git usa as credenciais salvas no sistema; para ver a conta aqui, instale o gh e rode "gh auth login".' };
  }
  const contas = parseGhStatus(st.out);
  if (!contas.length) return { gh: true, git, contasMaquina: [], erro: 'Nenhuma conta logada no gh. Rode "gh auth login" no terminal.' };
  const user = await capture('gh', ['api', 'user', '--jq', '{login: .login, name: .name, avatar: .avatar_url}']);
  let usuario: GithubUser | undefined;
  try {
    const j = JSON.parse(user.out) as { login?: string; name?: string | null; avatar?: string };
    if (j.login) usuario = { login: j.login, nome: j.name || undefined, avatar: j.avatar || undefined };
  } catch { /* gh antigo ou sem rede: fica a conta ativa do status */ }
  usuario ??= { login: contas.find((c) => c.ativa)?.login ?? contas[0]!.login };
  return { gh: true, git, contasMaquina: contas, usuario };
}

/** Repositórios da conta (os mais recentes primeiro), para escolher o repositório da equipe. */
export async function listReposWithToken(token: string, f: Fetch = fetch): Promise<GithubRepo[]> {
  const r = await f(`${API}/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member`, {
    headers: { ...HEADERS, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`O GitHub respondeu ${r.status} ao listar os repositórios.`);
  const j = (await r.json()) as { full_name: string; clone_url: string; private: boolean; description?: string | null; updated_at?: string }[];
  return j.map((x) => ({ nome: x.full_name, url: x.clone_url, privado: !!x.private, descricao: x.description || undefined, atualizadoEm: x.updated_at }));
}

export async function listReposWithGh(capture: Capture): Promise<GithubRepo[]> {
  const r = await capture('gh', ['repo', 'list', '--limit', '100', '--json', 'nameWithOwner,url,isPrivate,description,updatedAt']);
  if (r.code !== 0) throw new Error(r.out.trim().split('\n')[0] || 'O gh não listou os repositórios.');
  const j = JSON.parse(r.out) as { nameWithOwner: string; url: string; isPrivate: boolean; description?: string; updatedAt?: string }[];
  return j.map((x) => ({ nome: x.nameWithOwner, url: `${x.url}.git`, privado: x.isPrivate, descricao: x.description || undefined, atualizadoEm: x.updatedAt }));
}

/**
 * Variáveis de ambiente que fazem o Git mandar o token só para https://github.com/ (cabeçalho
 * de autorização por configuração em ambiente, Git 2.31+). Fora disso o Git segue como sempre.
 */
export function gitAuthEnv(token: string): Record<string, string> {
  const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

/** Tira o token de qualquer mensagem de erro antes de mostrar. */
export function redact(msg: string, token?: string): string {
  let out = msg.replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '***');
  if (token) out = out.split(token).join('***');
  return out.replace(/AUTHORIZATION: basic [A-Za-z0-9+/=]+/gi, 'AUTHORIZATION: basic ***');
}
