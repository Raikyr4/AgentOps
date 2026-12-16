// SonarQube no processo principal: conexão (token no cofre), sincronização no intervalo cadastrado,
// telas da aba Qualidade e o contexto dos agentes com `sonar:`. Só leitura no Sonar.
// Regras puras em src/core/sonar.

import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Store } from '../core/db.ts';
import type { Agent, Config } from '../core/config.ts';
import { remoteUrl } from '../core/git.ts';
import { samePath } from '../core/library.ts';
import type { Runner } from '../core/runner.ts';
import type { ChatTarget } from '../core/db.ts';
import {
  listProjects, projectKeyFromProperties, projectUrl, projectView, sonarBrief, sonarConnection, SonarStore, suggestFolder, summaries, syncSonar, testSonar,
  combinedRisk, type LogHotspot,
} from '../core/sonar/index.ts';
import {
  DEFAULT_SONAR_CONFIG, SONAR_SEVERITY_LABEL, SONAR_TYPE_LABEL,
  type AgentSonar, type SonarConfig, type SonarIssueFilter, type SonarOverview, type SonarProjectLink, type SonarRemoteProject, type SonarState,
} from '../shared/sonar.ts';
import type { Secrets } from './secrets.ts';

const KEY = 'sonar';
const SEGREDO = 'sonar';
const H = 3600e3;

export function withSonarDefaults(c?: Partial<SonarConfig> | null): SonarConfig {
  const projetos = Array.isArray(c?.projetos) ? c!.projetos.filter((p) => p && typeof p.chave === 'string' && p.chave.trim())
    .map((p) => ({ chave: p.chave.trim(), nome: String(p.nome || p.chave).trim(), ...(p.pasta ? { pasta: String(p.pasta) } : {}) })) : [];
  const h = Number(c?.intervaloHoras);
  return {
    url: String(c?.url ?? '').trim(),
    ...(c?.organizacao?.trim() ? { organizacao: c.organizacao.trim() } : {}),
    projetos,
    intervaloHoras: Number.isFinite(h) && h >= 0 ? Math.min(Math.round(h), 168) : DEFAULT_SONAR_CONFIG.intervaloHoras,
  };
}

/** Projeto do Sonar da pasta onde o agente vai rodar: a pasta ligada mais funda que contém a pasta. */
export function linkForFolder(projetos: SonarProjectLink[], cwd: string): SonarProjectLink | undefined {
  const n = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const alvo = n(cwd);
  return projetos.filter((p) => p.pasta && (alvo === n(p.pasta) || alvo.startsWith(`${n(p.pasta)}/`)))
    .sort((a, b) => n(b.pasta!).length - n(a.pasta!).length)[0];
}

export function sonarModule(deps: {
  store: Store;
  secrets: Secrets;
  arquivo: string;
  runner: Runner;
  config: () => Config;
  /** Pontos quentes dos logs de produção (undefined: Kibana não conectado). */
  logHotspots: (horas: number) => LogHotspot[] | undefined;
  notify: () => void;
  progress: (estado: SonarState) => void;
}) {
  const { store, secrets } = deps;
  const sonar = new SonarStore(deps.arquivo);
  const cfg = (): SonarConfig => withSonarDefaults(store.getSetting<Partial<SonarConfig>>(KEY));
  const configurado = (c = cfg()) => !!c.url && secrets.has(SEGREDO);
  let estado: SonarState = { sincronizando: false, ...(store.getSetting<SonarState['ultima']>('sonar:ultima') ? { ultima: store.getSetting<SonarState['ultima']>('sonar:ultima')! } : {}) };
  let ctrl: AbortController | undefined;
  let timer: NodeJS.Timeout | undefined;

  const conexao = (c = cfg(), token = secrets.get(SEGREDO)) => sonarConnection(c, token);
  // Os pontos quentes dos logs mudam devagar: guardados por 5 min para a tela não recalcular a cada clique.
  let pontos: { em: number; v: LogHotspot[] | undefined } | undefined;
  const hotspots = () => {
    if (!pontos || Date.now() - pontos.em > 5 * 60e3) pontos = { em: Date.now(), v: deps.logHotspots(24 * 7) };
    return pontos.v;
  };

  async function sincronizar(forcar = false) {
    if (ctrl) return estado;
    const c = cfg();
    if (!configurado(c)) throw new Error('Cadastre o endereço e o token do SonarQube antes de sincronizar.');
    if (!c.projetos.length) throw new Error('Escolha pelo menos um projeto do SonarQube.');
    ctrl = new AbortController();
    const meu = ctrl;
    estado = { ...estado, sincronizando: true, progresso: 'Conectando' };
    deps.progress(estado);
    void (async () => {
      let ultima: NonNullable<SonarState['ultima']>;
      try {
        const r = await syncSonar({
          con: conexao(c), store: sonar, cfg: c, forcar, signal: meu.signal,
          progress: (texto) => { if (ctrl === meu) { estado = { ...estado, progresso: texto }; deps.progress(estado); } },
        });
        ultima = { em: new Date().toISOString(), ok: true, projetos: r.atualizados, avisos: r.avisos };
      } catch (e) {
        ultima = { em: new Date().toISOString(), ok: false, erro: (e as Error).message, projetos: 0, avisos: [] };
      }
      if (ctrl !== meu) return;
      ctrl = undefined;
      pontos = undefined;
      store.setSetting('sonar:ultima', ultima);
      estado = { sincronizando: false, ultima };
      deps.progress(estado);
      deps.notify();
    })();
    return estado;
  }

  function devido(c = cfg()): boolean {
    if (!configurado(c) || !c.projetos.length || !c.intervaloHoras) return false;
    const ultima = estado.ultima?.em ? Date.parse(estado.ultima.em) : 0;
    return Date.now() - ultima >= c.intervaloHoras * H;
  }

  /** Pastas que podem ser projetos do Sonar: as dos projetos do AgentOps, com a chave do sonar-project.properties e o nome do repositório. */
  async function pastasCandidatas() {
    return Promise.all(store.listProjects().map(async (p) => {
      let chaveSonar: string | undefined;
      const prop = join(p.pasta, 'sonar-project.properties');
      try { if (existsSync(prop)) chaveSonar = projectKeyFromProperties(readFileSync(prop, 'utf8')); } catch { /* sem acesso */ }
      const url = await remoteUrl(p.pasta).catch(() => undefined);
      const repositorio = url ? basename(url.replace(/\.git$/i, '').replace(/[\\/]+$/, '')) : undefined;
      return { caminho: p.pasta, nome: basename(p.pasta), ...(chaveSonar ? { chaveSonar } : {}), ...(repositorio ? { repositorio } : {}) };
    }));
  }

  function riscoPorProjeto(): (chave: string) => number {
    const h = hotspots();
    return (chave) => (h ? combinedRisk(sonar, chave, h).length : 0);
  }

  function investigar(opts: { chave: string; arquivo?: string; projetoId: string; alvo: ChatTarget; pedido: string }) {
    const projeto = store.getProject(opts.projetoId);
    if (!projeto) throw new Error('Escolha o projeto onde o agente vai trabalhar.');
    const alvo = opts.alvo;
    if (alvo.tipo === 'planejar') throw new Error('Escolha um agente, um workflow ou um motor para investigar.');
    if (alvo.tipo !== 'direto') {
      const c = deps.config();
      const lista: { nome: string; origem?: string }[] = alvo.tipo === 'agente' ? c.agents : c.workflows;
      if (!lista.some((i) => i.nome === alvo.nome && (!alvo.pasta || samePath(i.origem, alvo.pasta)))) {
        throw new Error(`${alvo.tipo === 'agente' ? 'O agente' : 'O workflow'} "${alvo.nome}" não está nas pastas de agentes.`);
      }
    }
    const c = cfg();
    const link = c.projetos.find((p) => p.chave === opts.chave);
    if (!link) throw new Error('Projeto do SonarQube não encontrado.');
    let corpo: string;
    if (opts.arquivo) {
      const { lista } = sonar.issues(link.chave, { texto: opts.arquivo, limite: 30 });
      const doArquivo = lista.filter((i) => i.arquivo === opts.arquivo);
      const r = (hotspots() ? combinedRisk(sonar, link.chave, hotspots()!) : []).find((x) => x.arquivo === opts.arquivo);
      corpo = [
        `# Arquivo ${opts.arquivo} (SonarQube: ${link.nome})`,
        r ? `- Em produção: ${r.producao.erros.toLocaleString('pt-BR')} erros, ${r.producao.tipos} tipo(s), ${r.producao.ambientes} ambiente(s) nos últimos 7 dias` : '',
        r?.sonar.cobertura !== undefined ? `- Cobertura de testes: ${r.sonar.cobertura.toFixed(1).replace('.', ',')}%` : '',
        '## Apontamentos abertos do arquivo',
        ...(doArquivo.length ? doArquivo.map((i) => `- [${SONAR_TYPE_LABEL[i.tipo]} · ${SONAR_SEVERITY_LABEL[i.severidade]}] linha ${i.linha ?? '?'}: ${i.mensagem} (regra ${i.regra})`) : ['- Nenhum apontamento aberto; o risco vem da cobertura e dos erros em produção.']),
      ].filter(Boolean).join('\n');
    } else {
      corpo = sonarBrief(sonar, c, link, {}, hotspots());
    }
    const chat = store.createChat(opts.projetoId, alvo);
    const titulo = `Sonar: ${opts.arquivo ? opts.arquivo.split('/').pop() : link.nome}`.slice(0, 80);
    const feito = store.updateChat(chat.id, { titulo });
    void deps.runner.submit(chat.id, [opts.pedido.trim(), '', corpo].join('\n'));
    return feito;
  }

  return {
    start() {
      if (devido()) void sincronizar().catch(() => undefined);
      timer = setInterval(() => { if (devido()) void sincronizar().catch(() => undefined); }, 15 * 60e3);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      ctrl?.abort();
      sonar.close();
    },
    /** Contexto do Sonar para o agente com `sonar:`, achando o projeto pela pasta da conversa. */
    agentContext(agent: Agent, cwd: string): string | undefined {
      if (!agent.sonar) return undefined;
      const c = cfg();
      if (!configurado(c)) return '# Qualidade do código (SonarQube)\nO SonarQube ainda não foi conectado no AgentOps desta máquina. Avise isso e siga o pedido só com o código.';
      const link = agent.sonar.projeto ? c.projetos.find((p) => p.chave === agent.sonar!.projeto) ?? { chave: agent.sonar.projeto, nome: agent.sonar.projeto } : linkForFolder(c.projetos, cwd);
      if (!link) return `# Qualidade do código (SonarQube)\nNenhum projeto do SonarQube está ligado à pasta ${cwd} (aba Qualidade > Configurar). Avise isso e siga o pedido só com o código.`;
      return sonarBrief(sonar, c, link, agent.sonar, hotspots());
    },
    handlers: {
      sonarConfig: () => ({ config: cfg(), temToken: secrets.has(SEGREDO) }),
      saveSonarConfig: (input: SonarConfig, token?: string | null) => {
        const c = withSonarDefaults(input);
        if (c.url) sonarConnection(c, undefined); // valida o endereço
        if (typeof token === 'string') {
          if (token.trim()) secrets.set(SEGREDO, token.trim());
          else secrets.remove(SEGREDO);
        }
        store.setSetting(KEY, c);
        sonar.keepOnly(c.projetos.map((p) => p.chave));
        pontos = undefined;
        deps.notify();
        return { config: c, temToken: secrets.has(SEGREDO) };
      },
      testSonar: (input: SonarConfig, token?: string | null) => {
        const c = withSonarDefaults(input);
        const t = typeof token === 'string' && token.trim() ? token.trim() : secrets.get(SEGREDO);
        return testSonar(conexao(c, t));
      },
      sonarRemoteProjects: async (input: SonarConfig, token?: string | null): Promise<SonarRemoteProject[]> => {
        const c = withSonarDefaults(input);
        const t = typeof token === 'string' && token.trim() ? token.trim() : secrets.get(SEGREDO);
        const [remotos, pastas] = await Promise.all([listProjects(conexao(c, t)), pastasCandidatas()]);
        return remotos.map((r) => {
          const sugestao = suggestFolder(r, pastas);
          return { ...r, ...(sugestao ? { sugestao } : {}) };
        });
      },
      syncSonar: (forcar?: boolean) => sincronizar(!!forcar),
      stopSyncSonar: () => { ctrl?.abort(); ctrl = undefined; estado = { ...estado, sincronizando: false }; deps.progress(estado); return estado; },
      sonarOverview: (): SonarOverview => {
        const c = cfg();
        return { estado, projetos: summaries(sonar, c, riscoPorProjeto()), configurado: configurado(c) };
      },
      sonarProject: (chave: string, filtro: SonarIssueFilter = {}) => projectView(sonar, cfg(), String(chave), filtro ?? {}, hotspots()),
      sonarBriefPreview: (opcoes: AgentSonar, pasta?: string) => {
        const c = cfg();
        if (!configurado(c)) return '';
        const link = opcoes?.projeto ? c.projetos.find((p) => p.chave === opcoes.projeto) ?? { chave: opcoes.projeto, nome: opcoes.projeto }
          : pasta ? linkForFolder(c.projetos, pasta) : c.projetos[0];
        if (!link) return `Nenhum projeto do SonarQube ligado à pasta ${pasta ?? ''}. Ligue o projeto à pasta em Qualidade > Configurar.`;
        return sonarBrief(sonar, c, link, opcoes ?? {}, hotspots());
      },
      investigateSonar: (opts: Parameters<typeof investigar>[0]) => investigar(opts),
      sonarIssueUrl: (chave: string, issue?: string) => projectUrl(cfg(), String(chave), issue ? String(issue) : undefined),
    },
  };
}
