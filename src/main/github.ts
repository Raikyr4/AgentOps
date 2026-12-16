// IPC da conta do GitHub (tela de Contas). Regras em src/core/github.ts.

import type { Store } from '../core/db.ts';
import { setGitAuth } from '../core/git.ts';
import {
  checkToken, gitAuthEnv, listReposWithGh, listReposWithToken, machineStatus, redact, validToken,
  type Capture, type GithubMode, type GithubRepo, type GithubStatus,
} from '../core/github.ts';
import type { Secrets } from './secrets.ts';

const STATUS_KEY = 'github';
const TOKEN = 'github';

export function githubHandlers(deps: { store: Store; secrets: Secrets; capture: Capture }) {
  const { store, secrets, capture } = deps;
  const saved = (): GithubStatus => store.getSetting<GithubStatus>(STATUS_KEY) ?? { modo: 'nenhum', conferidoEm: 0 };
  const save = (s: GithubStatus) => { store.setSetting(STATUS_KEY, s); return s; };
  const token = () => (saved().modo === 'token' ? secrets.get(TOKEN) : undefined);

  // O Git do AgentOps (clonar, Carregar, Enviar) usa o token só no modo token, só para o github.com.
  setGitAuth(() => { const t = token(); return t ? gitAuthEnv(t) : undefined; }, token);

  async function check(modo: GithubMode): Promise<GithubStatus> {
    if (modo === 'nenhum') return save({ modo, conferidoEm: Date.now() });
    if (modo === 'maquina') return save({ modo, ...(await machineStatus(capture)), conferidoEm: Date.now() });
    const t = secrets.get(TOKEN);
    if (!t) return save({ modo, erro: 'O token gravado não pôde ser lido nesta máquina. Cole o token de novo.', conferidoEm: Date.now() });
    const r = await checkToken(t);
    return save({ modo, ...r, erro: r.erro && redact(r.erro, t), conferidoEm: Date.now() });
  }

  return {
    githubStatus: (conferir?: boolean) => (conferir ? check(saved().modo) : saved()),
    githubUseMachine: () => {
      secrets.remove(TOKEN);
      return check('maquina');
    },
    githubSaveToken: async (valor: string) => {
      const t = String(valor ?? '').trim();
      if (!validToken(t)) throw new Error('Isso não parece um token do GitHub (ghp_..., github_pat_...).');
      // Só grava token que o GitHub aceitou.
      const r = await checkToken(t);
      if (r.erro) throw new Error(redact(r.erro, t));
      secrets.set(TOKEN, t);
      return save({ modo: 'token', ...r, conferidoEm: Date.now() });
    },
    githubDisconnect: () => {
      secrets.remove(TOKEN);
      return check('nenhum');
    },
    githubRepos: async (): Promise<GithubRepo[]> => {
      const s = saved();
      if (s.modo === 'token') {
        const t = secrets.get(TOKEN);
        if (!t) throw new Error('Token do GitHub indisponível. Conecte de novo em Contas.');
        return listReposWithToken(t).catch((e: Error) => { throw new Error(redact(e.message, t)); });
      }
      if (s.modo === 'maquina') return listReposWithGh(capture);
      return [];
    },
  };
}
