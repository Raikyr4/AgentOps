// Hub de agentes e de skills no processo principal: o servidor cadastrado nesta máquina (endereço nos ajustes, token no cofre),
// chamadas HTTP ao hub (a interface nunca fala com o servidor direto) e a instalação nas pastas de agentes.
// Regras puras em src/core/hub.ts e src/shared/hub.ts; o servidor fica em src/hub.

import { join, relative } from 'node:path';
import type { Store } from '../core/db.ts';
import type { Config } from '../core/config.ts';
import { folderRoot, samePath } from '../core/library.ts';
import { applyInstall, buildPackage, buildSkillPackage, installPlan, previewOf } from '../core/hub.ts';
import {
  HUB_HEADER_NOME, HUB_HEADER_USUARIO, HUB_LIMITES, HUB_PROTOCOLO, HUB_ROTA, itemId, nameFromLogin, normalizeHubUrl, tipoOfId,
  type HubComment, type HubConfig, type HubFile, type HubHealth, type HubHighlights, type HubInstalled,
  type HubInstallResult, type HubItemDetail, type HubItemQuery, type HubItemSummary, type HubProduct, type HubPublishForm,
  type HubPublishPreview, type HubPublishResult, type HubStatus, type HubTipo,
} from '../shared/hub.ts';
import type { Secrets } from './secrets.ts';

const KEY = 'hub';
const INSTALADOS = 'hub:instalados';
/** Token do servidor do hub, no cofre (`segredo:hub`). Nunca volta para a interface. */
const SEGREDO = 'hub';
/** Hub das instalações gravadas antes do campo `hub` (o servidor local de desenvolvimento). */
const HUB_URL_ANTIGO = 'http://127.0.0.1:4317';

const isLocal = (url: string) => {
  try {
    return /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

/**
 * Hub de teste ao rodar pelo código (npm run dev): AGENTOPS_HUB_URL e AGENTOPS_HUB_TOKEN valem por cima do servidor
 * cadastrado na tela. O app instalado ignora as duas.
 */
export function devHub(dev: boolean, env: NodeJS.ProcessEnv = process.env): { url: string; token?: string } | undefined {
  const url = dev ? normalizeHubUrl(env.AGENTOPS_HUB_URL ?? '') : undefined;
  return url ? { url, token: env.AGENTOPS_HUB_TOKEN?.trim() || undefined } : undefined;
}

export function hubModule(deps: {
  store: Store;
  secrets: Secrets;
  config: () => Config;
  /** Login de quem entrou no AgentOps (vira o autor no hub). */
  login: () => string | undefined;
  /** Pasta onde gravar (da lista ou de um projeto, que entra na lista). */
  writableFolder: (pasta: string) => string;
  version: string;
  /** Rodando pelo código (npm run dev): AGENTOPS_HUB_URL aponta um hub de teste por cima do cadastrado (`devHub`). */
  dev?: boolean;
}) {
  const { store, secrets } = deps;
  // Lido a cada pedido: trocar o servidor na tela vale na hora.
  const alvo = (): { url: string; token?: string; fixo: boolean } => {
    const teste = devHub(!!deps.dev);
    if (teste) return { ...teste, fixo: true };
    const url = normalizeHubUrl(store.getSetting<Partial<HubConfig>>(KEY)?.url ?? '') ?? '';
    return { url, token: url ? secrets.get(SEGREDO) : undefined, fixo: false };
  };
  // O nome mostrado vem do que a pessoa salvou nos ajustes; senão, do login.
  const cfg = (): HubConfig => {
    const c = store.getSetting<Partial<HubConfig>>(KEY);
    return { url: alvo().url, nome: c?.nome?.trim() || nameFromLogin(deps.login()) };
  };
  // Todas as instalações desta máquina; as telas veem só as do hub configurado agora.
  const todosInstalados = (): HubInstalled[] => store.getSetting<HubInstalled[]>(INSTALADOS) ?? [];
  const instalados = (url = cfg().url): HubInstalled[] => todosInstalados()
    .filter((i) => (i.hub || HUB_URL_ANTIGO) === url)
    .map((i) => (i.tipo ? i : { ...i, tipo: tipoOfId(i.id) }));

  async function call<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const c = cfg();
    if (!c.url) throw new Error('Nenhum hub cadastrado: informe o endereço do servidor em Hub do time > Conectar a um hub.');
    const { token } = alvo();
    const login = deps.login();
    if (!login && metodo !== 'GET') throw new Error('Entre no AgentOps para participar do hub.');
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': `AgentOps/${deps.version}` };
    if (login) {
      headers[HUB_HEADER_USUARIO] = encodeURIComponent(login);
      headers[HUB_HEADER_NOME] = encodeURIComponent(c.nome || nameFromLogin(login));
    }
    if (token) headers.authorization = `Bearer ${token}`;
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    const pedir = () => fetch(c.url + caminho, {
      method: metodo, headers, redirect: 'error',
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(20_000),
    });
    let res: Response;
    try {
      try {
        res = await pedir();
      } catch (err) {
        // Uma VPN às vezes perde uma conexão antes de abrir: tenta mais uma vez. Sem conexão aberta o pedido não chegou
        // ao hub, então repetir é seguro para qualquer método; queda no meio do pedido, só para leitura.
        const code = (err as { cause?: { code?: string } }).cause?.code;
        const repetir = code === 'UND_ERR_CONNECT_TIMEOUT' || (metodo === 'GET' && (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'ETIMEDOUT'));
        if (!repetir) throw err;
        res = await pedir();
      }
    } catch (err) {
      const e = err as Error & { cause?: { code?: string } };
      if (isLocal(c.url)) throw new Error(`Não achei o hub em ${c.url}: suba o servidor com "npm run hub" na pasta do AgentOps.`);
      const motivo = e.name === 'TimeoutError' ? 'não respondeu a tempo' : `não respondeu (${e.cause?.code ?? e.message})`;
      throw new Error(`O hub do time (${c.url}) ${motivo}. Confira o endereço e, se o servidor fica numa rede interna, se você está nela (ou na VPN).`);
    }
    const texto = await res.text();
    let data: unknown;
    try { data = texto ? JSON.parse(texto) : undefined; } catch { data = undefined; }
    if (!res.ok) throw new Error((data as { erro?: string } | undefined)?.erro ?? `O hub respondeu ${res.status}.`);
    return data as T;
  }

  const enc = encodeURIComponent;
  /** Caminho de um agente ou skill na API: o tipo sai do id. */
  const rota = (id: string, resto = '') => `/api/${HUB_ROTA[tipoOfId(id)]}/${enc(id)}${resto}`;
  const filesOf = (id: string, versao?: number) => call<{ versao: number; arquivos: HubFile[] }>('GET', rota(id, `/pacote${versao ? `?versao=${versao}` : ''}`));
  /** Pacote do agente ou da skill escolhida na janela de publicar (pelo arquivo, absoluto e único entre as pastas). */
  const packageOf = (tipo: HubTipo, arquivo: string) => {
    if (tipo === 'skill') {
      const k = deps.config().skills.find((x) => x.arquivo === arquivo);
      if (!k) throw new Error('Skill não encontrada nas pastas de agentes.');
      return buildSkillPackage(k);
    }
    const a = deps.config().agents.find((x) => x.arquivo === arquivo);
    if (!a) throw new Error('Agente não encontrado nas pastas de agentes.');
    return buildPackage(deps.config(), a);
  };
  const status = async (): Promise<HubStatus> => {
    const { url, token, fixo } = alvo();
    const base = { url, configurado: !!url, local: isLocal(url), temToken: !!token, fixo };
    if (!url) return { ok: false, ...base };
    try {
      const saude = await call<HubHealth>('GET', '/api/saude');
      if (saude?.protocolo !== HUB_PROTOCOLO) {
        return { ok: false, ...base, erro: 'O hub do time está numa versão diferente deste AgentOps. Atualize o app (ou peça a quem cuida do hub para atualizar o servidor).' };
      }
      return { ok: true, ...base, saude };
    } catch (err) {
      return { ok: false, ...base, erro: (err as Error).message };
    }
  };
  const relTo = (pasta: string) => (abs: string) => relative(pasta, abs).split(/[\\/]/).join('/');

  return {
    handlers: {
      /** Conversa com o servidor cadastrado; sem servidor, responde sem ir à rede. */
      hubStatus: status,
      /**
       * Cadastra o servidor do hub. `token` vazio mantém o guardado só se o endereço for o mesmo: o token de um servidor
       * nunca vai para outro.
       */
      hubSaveServer: async (endereco: string, token?: string): Promise<HubStatus> => {
        if (alvo().fixo) throw new Error('O hub veio de AGENTOPS_HUB_URL: tire a variável para cadastrar outro.');
        const url = normalizeHubUrl(endereco);
        if (!url) throw new Error('Endereço inválido. Use algo como https://hub.exemplo.com ou http://127.0.0.1:4317.');
        const novo = String(token ?? '').trim();
        if (/[^\x21-\x7e]/.test(novo)) throw new Error('O token tem espaços ou caracteres inválidos.');
        if (alvo().url !== url && !novo) secrets.remove(SEGREDO);
        if (novo) secrets.set(SEGREDO, novo);
        store.setSetting(KEY, { ...store.getSetting<Partial<HubConfig>>(KEY), url });
        return status();
      },
      /** Esquece o servidor e o token. Os itens instalados ficam nas pastas (e voltam à lista se o servidor voltar). */
      hubForgetServer: async (): Promise<HubStatus> => {
        if (alvo().fixo) throw new Error('O hub veio de AGENTOPS_HUB_URL: tire a variável para desconectar.');
        secrets.remove(SEGREDO);
        store.setSetting(KEY, { ...store.getSetting<Partial<HubConfig>>(KEY), url: '' });
        return status();
      },
      hubProducts: () => call<HubProduct[]>('GET', '/api/produtos'),
      hubCreateProduct: (nome: string, descricao?: string) => call<HubProduct>('POST', '/api/produtos', {
        nome: String(nome ?? '').slice(0, HUB_LIMITES.produtoNome), descricao: String(descricao ?? '').slice(0, HUB_LIMITES.produtoDescricao),
      }),
      hubHighlights: (tipo: HubTipo = 'agente') => call<HubHighlights>('GET', `/api/destaques?tipo=${tipo === 'skill' ? 'skill' : 'agente'}`),
      hubItems: (tipo: HubTipo = 'agente', q: HubItemQuery = {}) => {
        const s = new URLSearchParams();
        for (const [k, v] of Object.entries(q ?? {})) if (v !== undefined && v !== '') s.set(k, String(v));
        return call<HubItemSummary[]>('GET', `/api/${HUB_ROTA[tipo === 'skill' ? 'skill' : 'agente']}${s.size ? `?${s}` : ''}`);
      },
      hubItem: (id: string) => call<HubItemDetail>('GET', rota(id)),
      hubFiles: (id: string, versao?: number) => filesOf(id, versao),
      hubComments: (id: string) => call<HubComment[]>('GET', rota(id, '/comentarios')),
      hubComment: (id: string, texto: string, respostaA?: string) => {
        // A versão que a pessoa tem instalada vai junto ("comentou usando a v2").
        const versao = instalados().filter((i) => i.id === id).sort((a, b) => b.em - a.em)[0]?.versao;
        return call<HubComment>('POST', rota(id, '/comentarios'), { texto: String(texto ?? ''), ...(respostaA ? { respostaA } : {}), ...(versao ? { versao } : {}) });
      },
      hubDeleteComment: (cid: string) => call<{ ok: true }>('DELETE', `/api/comentarios/${enc(cid)}`),
      hubRate: (id: string, nota: number) => call<HubItemDetail>('PUT', rota(id, '/avaliacao'), { nota: Math.round(Number(nota)) }),
      hubUnpublish: (id: string) => call<{ ok: true }>('DELETE', rota(id)),

      /** O que vai no pacote do agente (ou da skill) e se já está no hub (versão nova ou nome tomado). */
      hubPublishPreview: async (tipo: HubTipo, arquivo: string, produto: string): Promise<HubPublishPreview> => {
        const pkg = packageOf(tipo, arquivo);
        const prev = previewOf(pkg);
        try {
          const a = await call<HubItemDetail>('GET', rota(itemId(tipo, produto, pkg.meta.nome)));
          return { ...prev, existente: { id: a.id, versao: a.versao, autorNome: a.autorNome, meu: a.meu, resumo: a.resumo, ...(a.sobre ? { sobre: a.sobre } : {}), tags: a.tags } };
        } catch (err) {
          if (/não está mais no hub/.test((err as Error).message)) return prev;
          throw err;
        }
      },
      hubPublish: (tipo: HubTipo, arquivo: string, f: HubPublishForm): Promise<HubPublishResult> => {
        const pkg = packageOf(tipo, arquivo);
        if (pkg.bloqueios.length) throw new Error(pkg.bloqueios[0]);
        return call<HubPublishResult>('POST', `/api/${HUB_ROTA[tipo === 'skill' ? 'skill' : 'agente']}`, {
          produto: String(f?.produto ?? ''),
          meta: pkg.meta,
          resumo: String(f?.resumo ?? ''),
          sobre: String(f?.sobre ?? ''),
          tags: Array.isArray(f?.tags) ? f.tags.map(String) : [],
          notas: String(f?.notas ?? ''),
          arquivos: pkg.arquivos,
        });
      },

      /** O que instalar a versão faria na pasta (caminhos relativos à pasta), sem gravar nada. */
      hubInstallPlan: async (id: string, versao: number, pasta: string) => {
        const dir = deps.writableFolder(String(pasta ?? ''));
        const root = folderRoot(dir);
        const nome = (await call<HubItemDetail>('GET', rota(id))).nome;
        const { arquivos } = await filesOf(id, versao);
        const rel = relTo(dir);
        return installPlan(root, arquivos, nome, tipoOfId(id)).map((i) => ({ ...i, local: rel(join(root, i.local)) }));
      },
      /** Baixa e grava (sem commit), registra a instalação nesta máquina e conta no hub. */
      hubInstall: async (id: string, versao: number, pasta: string, substituir?: string[]): Promise<HubInstallResult> => {
        const dir = deps.writableFolder(String(pasta ?? ''));
        const root = folderRoot(dir);
        const tipo = tipoOfId(id);
        const hub = cfg().url;
        const a = await call<HubItemDetail>('GET', rota(id));
        const pacote = await filesOf(id, versao);
        const gravados = applyInstall(root, pacote.arquivos, a.nome, Array.isArray(substituir) ? substituir.map(String) : [], tipo);
        const registro: HubInstalled = { id, tipo, nome: a.nome, produto: a.produto, versao: pacote.versao, pasta: dir, em: Date.now(), hub };
        const outros = todosInstalados().filter((i) => !(i.id === id && samePath(i.pasta, dir) && (i.hub || HUB_URL_ANTIGO) === hub));
        store.setSetting(INSTALADOS, [...outros, registro]);
        await call('POST', rota(id, '/instalacoes'), { versao: pacote.versao }).catch(() => {});
        return { gravados: gravados.map(relTo(dir)), item: { tipo, nome: a.nome, pasta: dir } };
      },
      hubInstalled: () => instalados(),
    },
  };
}
