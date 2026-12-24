// Logs de produção no processo principal: configuração (ajuste local), senha no cofre do sistema,
// coleta automática com o app aberto, análise e o contexto que os agentes recebem.
//
// A coleta roda aqui mesmo, sem processo separado: a rede é assíncrona e a gravação é feita por
// janela de 1 h, devolvendo a vez entre janelas. Com volumes muito grandes vale mover para um
// utilityProcess.

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Notification } from 'electron';
import { parseAgentLogs, saveAgent, saveWorkflow, type Agent, type Config } from '../core/config.ts';
import type { AgentLogs } from '../shared/logs.ts';
import { samePath } from '../core/library.ts';
import { BUG_TEAM, BUG_WORKFLOW } from '../core/logs/team.ts';
import type { LogsToolDeps } from '../core/logs/agent-tools.ts';
import type { Store } from '../core/db.ts';
import type { Runner } from '../core/runner.ts';
import {
  agentBrief, environmentOptions, checkNoiseRule, checkQuery, hasCollectFilter, clientsView, logEnvironmentLabels, tenantNames, collect, connection, detect, environments, errorQuery, fetchInventory, indicesFor, LogStore,
  mergeInventory, Noise, overview, parseCatalog, parseServerTypes, sampleDocument, sanitize, search, signatureBrief, signatureDetail,
  suggestFields, whoAmI, withDefaults, panel, signaturePage, retentionCut, cleanDeleteTarget, deleteTargetHours,
  RETENCAO_MAX_DIAS, RETENCAO_MIN_DIAS, RETENCAO_PADRAO,
  type Catalog, type CleanupRun, type LogDeletePreview, type LogDeleteTarget, type LogPeriod, type RetentionPreview, type RetentionState, type FindingStatus, type Inventory, type InventoryClient, type InventoryHost, type InventoryState, type LogsConfig,
  type LogsFilter, type LogsState, type NoiseRule, type RadarStatus, type CollectProgress,
} from '../core/logs/index.ts';
import type { WorkerMessage } from './logs-worker.ts';

/** Thread da coleta, gerada pelo build ao lado do index.js. Sem o arquivo (testes), a coleta roda aqui mesmo. */
const WORKER = join(import.meta.dirname, 'logs-worker.js');
type Medida = { fonte: string; de: string; documentos: number; baixarMs: number; gravarMs: number };
import type { Secrets } from './secrets.ts';

const KEY = 'logs';
const INVENTARIO = 'logs:inventario';
/** Cadastro local de ambientes e clientes (importado pela tela de Clientes). */
const CATALOGO = 'logs:catalogo';
const SEGREDO = 'kibana';
const MIN = 60e3;
const H = 3600e3;


type Alvo = { tipo: 'agente' | 'workflow'; nome: string; pasta?: string } | { tipo: 'direto'; motor: 'claude' | 'codex' };

export function logsModule(deps: {
  store: Store;
  secrets: Secrets;
  arquivo: string;
  runner: Runner;
  config: () => Config;
  /** Raiz de gravação (`.agentops` ou a raiz) de uma pasta de agentes ou de projeto. */
  folderRoot: (pasta: string) => string;
  /** Avisa a interface (estado da coleta e novos achados): ela relê os painéis. */
  notify: () => void;
  /** Só o andamento da coleta (leve: a interface não relê nada). */
  progress?: (estado: { coletando: boolean; progresso?: string }) => void;
  /** Abre a conversa na interface (clique na notificação). */
  openLogs?: () => void;
}) {
  const { store, secrets } = deps;
  const logs = new LogStore(deps.arquivo);
  logs.closeOpenRuns(new Date().toISOString());
  let coletando: AbortController | undefined;
  let progresso: string | undefined;
  let avisos: string[] = [];
  let radar: RadarStatus | undefined;
  let timer: NodeJS.Timeout | undefined;
  let limpando: Promise<CleanupRun> | undefined;
  /** A coleta está gravando no logs.db (pela thread): a limpeza espera ela terminar. */
  let escrevendo = false;
  let rollupTimer: NodeJS.Timeout | undefined;

  const cfg = (): LogsConfig => withDefaults(store.getSetting<Partial<LogsConfig>>(KEY));
  const inventario = (): Inventory | null => store.getSetting<Inventory>(INVENTARIO) ?? null;
  const catalogo = (): Catalog | null => store.getSetting<Catalog>(CATALOGO) ?? null;
  let inventariando: Promise<Inventory> | undefined;
  let erroInventario: string | undefined;

  function estadoInventario(): InventoryState {
    const inv = inventario();
    return {
      ...(inv ? { em: inv.em, horas: inv.horas } : {}),
      ambientes: new Set(inv?.hosts.map((h) => h.ambiente)).size,
      servidores: new Set(inv?.hosts.filter((h) => h.host).map((h) => `${h.ambiente}\n${h.host}`)).size,
      clientes: inv?.clientes?.length ?? 0,
      ...(inv && !inv.clientes ? { desatualizado: true } : {}),
      avisos: inv?.avisos ?? [],
      atualizando: !!inventariando,
      ...(erroInventario ? { erro: erroInventario } : {}),
    };
  }

  /**
   * Lê do Kibana quais ambientes, servidores e versões existem (qualquer log, não só erro).
   * Independe da coleta: roda ao mesmo tempo e é uma agregação leve, sem trazer documentos.
   */
  async function atualizarInventario(horas: number): Promise<InventoryState> {
    if (!inventariando) {
      const c = cfg();
      if (!configurado(c)) throw new Error('Cadastre o Kibana e ao menos uma fonte de logs.');
      const con = connection(c, secrets.get(SEGREDO));
      inventariando = (async () => {
        const ate = new Date();
        const de = new Date(ate.getTime() - horas * 3600e3);
        const hosts: InventoryHost[] = [];
        const clientes: InventoryClient[] = [];
        const falhas: string[] = [];
        const vaziosPorFonte: string[][] = [];
        // uma fonte por vez, as fontes ao mesmo tempo: cada uma já faz suas fatias em sequência
        await Promise.all(c.fontes.filter((x) => x.ativo).map(async (f) => {
          try {
            const r = await fetchInventory(con, c, f, de, ate);
            for (const h of r.hosts) hosts.push({ ...h, fontes: [f.nome] });
            for (const x of r.clientes) clientes.push({ ...x, fonte: f.nome });
            vaziosPorFonte.push(r.vazios);
          } catch (e) {
            falhas.push(`${f.nome}: ${(e as Error).message}`);
          }
        }));
        if (!hosts.length && falhas.length) throw new Error(falhas.join(' '));
        // o mapeamento de campos vale para todas as fontes: só avisa o campo que nenhuma fonte trouxe
        const vazios = vaziosPorFonte.length ? vaziosPorFonte.reduce((a, b) => a.filter((x) => b.includes(x))) : [];
        if (vazios.length) falhas.push(`Nenhum valor em ${vazios.join(', ')} (confira o nome do campo).`);
        const junto = mergeInventory(inventario(), hosts, clientes, ate);
        const inv: Inventory = { em: ate.toISOString(), horas, hosts: junto.hosts, clientes: junto.clientes, avisos: falhas };
        store.setSetting(INVENTARIO, inv);
        return inv;
      })();
      erroInventario = undefined;
      deps.notify();
      inventariando.then(() => { erroInventario = undefined; }, (e) => { erroInventario = (e as Error).message; })
        .finally(() => { inventariando = undefined; deps.notify(); });
    }
    await inventariando.catch(() => {});
    return estadoInventario();
  }
  const configurado = (c = cfg()) => !!c.url && c.fontes.some((f) => f.ativo);
  const fontes = (c: LogsConfig) => c.fontes.filter((f) => f.ativo).map((f) => f.id);

  function proxima(c: LogsConfig): number | undefined {
    if (!configurado(c) || c.coletarACadaMin <= 0) return undefined;
    const ultima = logs.lastRun();
    const base = ultima?.fim ? Date.parse(ultima.fim) : 0;
    return Math.max(Date.now(), base + c.coletarACadaMin * MIN);
  }

  function estado(): LogsState {
    const c = cfg();
    const ultima = logs.lastRun();
    const inicio = logs.historyStart(fontes(c));
    const fim = logs.historyEnd(fontes(c));
    const prox = coletando ? undefined : proxima(c);
    return {
      configurado: configurado(c),
      coletando: !!coletando,
      ...(progresso ? { progresso } : {}),
      ...(ultima ? { ultima } : {}),
      ...(prox ? { proximaEm: new Date(prox).toISOString() } : {}),
      ...(inicio && fim ? { historico: { inicio, fim } } : {}),
    };
  }

  // A thread falhou ao subir (ex.: o pacote não deixa abrir o arquivo): daí em diante coleta aqui mesmo.
  let semThread = false;

  /** Coleta na thread à parte (a janela não trava); se ela não subir, coleta aqui mesmo. */
  function rodarColeta(c: LogsConfig, senha: string | undefined, signal: AbortSignal, progresso: (p: CollectProgress) => void, medida: (m: Medida) => void) {
    const aqui = () => collect({ store: logs, cfg: c, noise: new Noise(c.ruido), con: connection(c, senha), signal, progresso, medida });
    if (semThread || !existsSync(WORKER)) return aqui();
    return new Promise<Awaited<ReturnType<typeof collect>>>((ok, falha) => {
      let fim = false;
      let falou = false;
      const w = new Worker(WORKER, { workerData: { arquivo: deps.arquivo, cfg: c, senha } });
      const parar = () => w.postMessage('parar');
      signal.addEventListener('abort', parar, { once: true });
      const encerrar = (f: () => void) => { if (fim) return; fim = true; signal.removeEventListener('abort', parar); f(); };
      // não subiu (nenhuma mensagem): coleta aqui mesmo, como antes
      const naoSubiu = (motivo: string) => encerrar(() => { semThread = true; console.warn(`[logs] thread da coleta não subiu (${motivo}); coletando na thread principal`); aqui().then(ok, falha); });
      w.on('message', (m: WorkerMessage) => {
        falou = true;
        if (m.tipo === 'progresso') progresso(m.p);
        else if (m.tipo === 'medida') medida(m.m);
        else if (m.tipo === 'fim') encerrar(() => ok(m.r));
        else if (m.tipo === 'erro') encerrar(() => falha(new Error(m.erro)));
      });
      w.on('error', (e: Error) => (falou ? encerrar(() => falha(e)) : naoSubiu(e.message)));
      w.on('exit', (codigo) => (falou ? encerrar(() => falha(new Error(`A coleta parou sem terminar (código ${codigo}).`))) : naoSubiu(`saiu com código ${codigo}`)));
    });
  }

  /** Detecta e grava os achados; devolve os que apareceram agora. */
  function analisar(c = cfg()) {
    const agora = new Date();
    const r = detect(logs, c, agora);
    avisos = r.avisos;
    radar = r.radar;
    const novos = logs.transaction(() => r.achados.filter((a) => logs.saveFinding(a, agora.toISOString()) === 'novo'));
    return novos;
  }

  function avisar(novos: ReturnType<typeof analisar>) {
    const importantes = novos.filter((a) => a.detector === 'nova' || a.detector === 'regressao' || a.detector === 'canario');
    if (!importantes.length || !Notification.isSupported()) return;
    const n = new Notification({
      title: importantes.length === 1 ? 'AgentOps: 1 achado novo nos logs' : `AgentOps: ${importantes.length} achados novos nos logs`,
      body: importantes.slice(0, 3).map((a) => a.titulo).join('\n'),
    });
    n.on('click', () => deps.openLogs?.());
    n.show();
  }

  async function coletar(origem: 'manual' | 'auto'): Promise<LogsState> {
    if (coletando) return estado();
    const c = cfg();
    if (!configurado(c)) throw new Error('Cadastre o endereço do Kibana e ao menos uma fonte de logs.');
    const senha = secrets.get(SEGREDO);
    connection(c, senha); // confere o endereço antes de abrir a thread
    const ctrl = new AbortController();
    coletando = ctrl;
    // A limpeza grava no mesmo banco por outra conexão: a coleta espera ela terminar em vez de disputar a trava.
    if (limpando) {
      progresso = 'Esperando a limpeza terminar...';
      deps.notify();
      await limpando.catch(() => undefined);
    }
    progresso = 'Conectando...';
    deps.notify();
    escrevendo = true;
    const id = logs.startRun(new Date().toISOString());
    const porFonte = new Map<string, string>();
    const inicio = Date.now();
    // os painéis são relidos no máximo a cada 15 s durante a coleta (cada releitura custa centenas de ms)
    let releuEm = Date.now();
    try {
      const r = await rodarColeta(c, senha, ctrl.signal,
        (p) => {
          if (coletando !== ctrl) return; // coleta já encerrada: não reacende o andamento
          porFonte.set(p.fonte, `${p.fonte} até ${new Date(p.ate).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`);
          progresso = `${[...porFonte.values()].join(' · ')} (${p.documentos.toLocaleString('pt-BR')} erros)`;
          deps.progress?.({ coletando: true, progresso });
          if (Date.now() - releuEm >= 15_000) { releuEm = Date.now(); deps.notify(); }
        },
        // uma linha por janela no terminal do app: dá para ver onde a coleta gasta o tempo
        (m) => console.log(`[logs] ${m.fonte} ${m.de.slice(0, 16)}: ${m.documentos} docs, baixar ${(m.baixarMs / 1000).toFixed(1)} s, gravar ${(m.gravarMs / 1000).toFixed(1)} s`),
      );
      console.log(`[logs] coleta: ${r.documentos} erros em ${((Date.now() - inicio) / 1000).toFixed(0)} s`);
      logs.finishRun(id, new Date().toISOString(), { documentos: r.documentos, suprimidos: r.suprimidos, novas: r.novas, ...(r.avisos.length ? { erro: r.avisos.join(' ') } : {}) });
      const novos = analisar(c);
      if (origem === 'auto') avisar(novos);
    } catch (e) {
      logs.finishRun(id, new Date().toISOString(), { erro: (e as Error).message });
      // a coleta falhou (VPN, senha): o radar continua valendo até onde há dados
      try { analisar(c); } catch { /* análise é best-effort */ }
      if (origem === 'manual') throw e;
    } finally {
      escrevendo = false;
      coletando = undefined;
      progresso = undefined;
      deps.notify();
    }
    return estado();
  }

  /** Próxima limpeza automática (ms), ou undefined com a limpeza desligada. */
  function proximaLimpeza(c = cfg()): number | undefined {
    if (!c.retencao.automatica) return undefined;
    const ultima = logs.lastRetentionStart();
    return Math.max(Date.now(), ultima ? Date.parse(ultima) + c.retencao.aCadaHoras * H : 0);
  }

  /**
   * Limpeza em lotes (não trava o banco nem a janela), uma por vez: a da retenção (sem `alvo`) ou uma
   * exclusão à mão (um período ou tudo). Com a coleta gravando, espera ela terminar; uma coleta que
   * começa durante a limpeza espera a limpeza (ver `coletar`). Com uma limpeza já rodando, a da
   * retenção aproveita a que está em curso e a exclusão à mão é recusada (nunca fica esquecida na fila).
   */
  function limpar(origem: 'auto' | 'manual', alvo?: LogDeleteTarget): Promise<CleanupRun> {
    if (limpando) {
      if (!alvo) return limpando;
      return Promise.reject(new Error('Já há uma limpeza em andamento. Espere ela terminar e tente de novo.'));
    }
    const atual: Promise<CleanupRun> = (async () => {
      while (escrevendo) await new Promise((r) => setTimeout(r, 500));
      if (!alvo) {
        const corte = retentionCut(cfg().retencao.dias);
        const r = await logs.cleanup(corte, { origem });
        console.log(`[logs] limpeza ${origem}: ${r.removidos} linhas antes de ${corte}`);
        return r;
      }
      const r = await logs.deleteLogs(alvo);
      console.log(`[logs] exclusão ${alvo.tipo === 'tudo' ? 'de tudo' : `de ${alvo.de} a ${alvo.ate}`}: ${r.removidos} linhas`);
      // banco quase vazio: devolver o espaço ao disco é rápido (best-effort)
      if (alvo.tipo === 'tudo') try { logs.compact(); } catch (e) { console.warn(`[logs] compactar: ${(e as Error).message}`); }
      // o radar e os avisos passam a refletir o que ficou (sem notificar: nada novo chegou)
      try { analisar(); } catch { /* análise é best-effort */ }
      return r;
    })();
    const fim = atual.finally(() => { if (limpando === fim) limpando = undefined; deps.notify(); });
    limpando = fim;
    deps.notify();
    return fim;
  }

  function estadoRetencao(): RetentionState {
    const prox = limpando ? undefined : proximaLimpeza();
    return { limpando: !!limpando, coletando: !!coletando, ...(prox ? { proximaEm: new Date(prox).toISOString() } : {}), historico: logs.cleanupRuns(10) };
  }

  /** Monta o rollup diário que a migração deixou pendente, um dia por vez, sem disputar com a coleta. */
  function montarRollup() {
    if (rollupTimer) clearTimeout(rollupTimer);
    rollupTimer = setTimeout(() => {
      if (coletando || limpando) return montarRollup();
      let dia: string | undefined;
      try { dia = logs.backfillRollupStep(); } catch (e) { console.warn(`[logs] rollup: ${(e as Error).message}`); }
      if (dia) { rollupTimer = setTimeout(montarRollup, 0); return; }
      rollupTimer = undefined;
      deps.notify();
    }, coletando || limpando ? 30_000 : 200);
    rollupTimer.unref?.();
  }

  function agendar() {
    if (timer) clearInterval(timer);
    // Confere a cada minuto: o intervalo vale a partir do fim da última coleta (e da última limpeza).
    timer = setInterval(() => {
      const c = cfg();
      const prox = proxima(c);
      if (prox && prox <= Date.now() && !coletando && !limpando) void coletar('auto');
      const limpeza = proximaLimpeza(c);
      if (limpeza && limpeza <= Date.now() && !coletando && !limpando) void limpar('auto').catch((e) => console.warn(`[logs] limpeza: ${(e as Error).message}`));
    }, MIN);
    timer.unref?.();
  }

  /** Confere e normaliza o que veio da tela. */
  function validar(input: LogsConfig): LogsConfig {
    const c = withDefaults(input);
    c.url = c.url.trim().replace(/\/+$/, '');
    if (c.url && !/^https?:\/\//i.test(c.url)) throw new Error('Informe o endereço completo, com http:// ou https://.');
    c.usuario = c.usuario.trim();
    c.fontes = c.fontes.map((f) => ({ ...f, id: f.id || randomUUID().slice(0, 8), nome: f.nome.trim() || f.indice.trim(), indice: f.indice.trim() }));
    for (const f of c.fontes) if (!f.indice) throw new Error(`Informe o índice da fonte "${f.nome || 'sem nome'}".`);
    if (!c.campos.timestamp.trim() || !c.campos.mensagem.trim()) throw new Error('Os campos de data e de mensagem são obrigatórios.');
    try { new RegExp(c.padraoHomologacao || '(?!)', 'i'); } catch { throw new Error('O padrão de homologação não é uma expressão válida.'); }
    const tipos = parseServerTypes(c.tiposServidor);
    if (tipos.erros.length) throw new Error(`Tipos de servidor: ${tipos.erros.join(' ')}`);
    c.tiposServidor = c.tiposServidor.trim();
    for (const r of c.ruido) {
      const problema = checkNoiseRule(r);
      if (problema) throw new Error(problema);
    }
    c.niveis = c.niveis.map((n) => n.trim()).filter(Boolean);
    if (!c.niveis.length) throw new Error('Informe ao menos um nível de erro (ex.: ERROR).');
    c.framesExternos = c.framesExternos.map((n) => n.trim()).filter(Boolean);
    c.coletarACadaMin = Math.max(0, Math.min(Math.round(c.coletarACadaMin), 24 * 60));
    c.horasPrimeiraColeta = Math.max(1, Math.min(Math.round(c.horasPrimeiraColeta), 24 * 30));
    const dias = Math.round(Number(c.retencao.dias));
    if (!Number.isFinite(dias) || dias < RETENCAO_MIN_DIAS || dias > RETENCAO_MAX_DIAS) {
      throw new Error(`A retenção vai de ${RETENCAO_MIN_DIAS} a ${RETENCAO_MAX_DIAS} dias (os detectores precisam de uma semana de histórico).`);
    }
    c.retencao = {
      dias,
      automatica: c.retencao.automatica !== false,
      aCadaHoras: Math.max(1, Math.min(Math.round(Number(c.retencao.aCadaHoras) || RETENCAO_PADRAO.aCadaHoras), 24 * 7)),
    };
    c.filtro = {
      modoAmbientes: c.filtro.modoAmbientes === 'somente' ? 'somente' : 'excluir',
      ambientes: [...new Set((c.filtro.ambientes ?? []).map((a) => String(a).trim()).filter(Boolean))].slice(0, 200),
      consulta: String(c.filtro.consulta ?? '').trim(),
    };
    const problema = checkQuery(c.filtro.consulta);
    if (problema) throw new Error(`Filtro da coleta: ${problema}`);
    if (c.filtro.ambientes.length && !c.campos.ambiente.trim()) throw new Error('Filtro da coleta: informe o campo de ambiente em Campos para filtrar por ambiente.');
    return c;
  }

  /** Senha: undefined mantém a guardada; texto troca; '' apaga. */
  const senhaPara = (senha?: string | null) => (senha === undefined || senha === null ? secrets.get(SEGREDO) : senha || undefined);

  function salvar(input: LogsConfig, senha?: string | null) {
    const antes = cfg();
    const c = validar(input);
    if (senha !== undefined && senha !== null) {
      if (senha) secrets.set(SEGREDO, senha);
      else secrets.remove(SEGREDO);
    }
    store.setSetting(KEY, c);
    for (const f of antes.fontes) if (!c.fontes.some((x) => x.id === f.id)) logs.dropSource(f.id);
    deps.notify();
    return { config: c, temSenha: secrets.has(SEGREDO) };
  }

  function silenciar(assinatura: string, motivo: string) {
    const c = cfg();
    const a = logs.signature(assinatura);
    if (!a) throw new Error('Erro não encontrado.');
    const id = `silenciar-${assinatura}`;
    if (!c.ruido.some((r) => r.id === id)) {
      const regra: NoiseRule = { id, motivo: motivo.trim() || `Silenciado: ${a.tipoRaiz}`, assinatura };
      store.setSetting(KEY, { ...c, ruido: [...c.ruido, regra] });
    }
    for (const f of logs.findingsOf(assinatura)) logs.setFindingStatus(f.chave, 'ignorado');
    deps.notify();
  }

  /** Abre uma conversa no projeto com o erro (ou o achado) e o pedido para o agente. */
  function investigar(opts: { assinatura: string; projetoId: string; alvo: Alvo; pedido?: string; modo?: 'corrigir' | 'prevenir' }) {
    if (!store.getProject(opts.projetoId)) throw new Error('Escolha o projeto onde o agente vai trabalhar.');
    const alvo = opts.alvo;
    if (alvo.tipo !== 'direto') {
      const c = deps.config();
      const lista: { nome: string; origem?: string }[] = alvo.tipo === 'agente' ? c.agents : c.workflows;
      const existe = lista.some((i) => i.nome === alvo.nome && (!alvo.pasta || samePath(i.origem, alvo.pasta)));
      if (!existe) throw new Error(`${alvo.tipo === 'agente' ? 'O agente' : 'O workflow'} "${alvo.nome}" não está nas pastas de agentes.`);
    }
    const a = logs.signature(opts.assinatura);
    if (!a) throw new Error('Erro não encontrado.');
    const corpo = signatureBrief(logs, a.id, 24 * 7, new Date(), 2);
    const pedido = opts.pedido?.trim() || (opts.modo === 'prevenir'
      ? 'Este erro está acontecendo em produção. Além de corrigir, revise os fluxos vizinhos que podem quebrar do mesmo jeito e liste os riscos com a correção sugerida.'
      : 'Investigue este erro de produção no código deste projeto: explique a causa provável, proponha a correção e diga como testar. Não faça commit.');
    const texto = [pedido, '', '# Erro de produção (Kibana, dados pessoais mascarados)', corpo].join('\n');
    const chat = store.createChat(opts.projetoId, alvo);
    const titulo = `Bug: ${a.tipoRaiz.split('.').pop()}${a.frames[0] ? ` em ${a.frames[0].metodo.split('.').slice(-2).join('.')}` : ''}`.slice(0, 80);
    const feito = store.updateChat(chat.id, { titulo });
    for (const f of logs.findingsOf(a.id)) if (f.status === 'novo' || f.status === 'visto') logs.setFindingStatus(f.chave, 'triado');
    void deps.runner.submit(chat.id, texto);
    deps.notify();
    return feito;
  }

  /** Cria na pasta escolhida os agentes e o workflow de caça a bugs (só o que ainda não existe nela). */
  function criarTime(motor: 'claude' | 'codex', pasta: string) {
    const root = deps.folderRoot(pasta);
    const c = deps.config();
    const daPasta = (i: { origem?: string }) => samePath(i.origem, pasta);
    const criados: string[] = [];
    for (const a of BUG_TEAM(motor)) {
      if (c.agents.some((x) => x.nome === a.nome && daPasta(x))) continue;
      criados.push(saveAgent(root, a));
    }
    if (!c.workflows.some((w) => w.nome === 'caca-bugs' && daPasta(w))) criados.push(saveWorkflow(root, BUG_WORKFLOW));
    return criados;
  }

  return {
    start() {
      agendar();
      montarRollup();
      // o radar já abre explicado (a última análise só existia na memória da sessão anterior)
      if (configurado()) { try { analisar(); } catch { /* best-effort */ } }
      // Se a última coleta já venceu (app ficou fechado), coleta logo depois de abrir.
      setTimeout(() => {
        const prox = proxima(cfg());
        if (prox && prox <= Date.now()) void coletar('auto');
      }, 15_000).unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      if (rollupTimer) clearTimeout(rollupTimer);
      coletando?.abort();
      logs.close();
    },
    /** Pontos quentes do código nos erros das últimas horas (para o risco combinado do Sonar). Sem Kibana: undefined. */
    logHotspots(horas: number) {
      if (!configurado(cfg())) return undefined;
      return logs.hotspots(new Date(Date.now() - horas * 3600e3).toISOString().slice(0, 13), 400);
    },
    /** O que as ferramentas de logs dos agentes usam: o logs.db, a configuração e a conexão com a senha do cofre. */
    toolDeps(): LogsToolDeps {
      return {
        store: logs,
        config: () => {
          const c = cfg();
          return configurado(c) ? c : undefined;
        },
        connection: (c) => connection(c, secrets.get(SEGREDO)),
        clients: (horas) => clientsView(logs, cfg(), catalogo(), inventario(), clampHoras(horas)),
      };
    },
    /** Contexto dos logs para o agente com `logs:` no frontmatter. */
    agentContext(agent: Agent): string | undefined {
      // consulta: nada no começo; o agente usa as ferramentas de logs quando precisar.
      if (!agent.logs || agent.logs.modo === 'consulta') return undefined;
      const c = cfg();
      if (!configurado(c)) return '# Logs de produção\nO Kibana ainda não foi cadastrado no AgentOps desta máquina. Avise isso e siga o pedido só com o código.';
      return agentBrief(logs, c, agent.logs);
    },
    handlers: {
      logsConfig: () => ({ config: cfg(), temSenha: secrets.has(SEGREDO) }),
      saveLogsConfig: (input: LogsConfig, senha?: string | null) => {
        const r = salvar(input, senha);
        agendar();
        return r;
      },
      testLogs: async (input: LogsConfig, senha?: string | null) => {
        const c = validar(input);
        const con = connection(c, senhaPara(senha));
        const usuario = await whoAmI(con);
        const agora = new Date();
        const de = new Date(agora.getTime() - 24 * 3600e3);
        const resultado = await Promise.all(c.fontes.filter((f) => f.ativo).map(async (f) => {
          try {
            const contar = async (comFiltro: boolean) => {
              const raw = await search(con, indicesFor(f.indice, de, agora), errorQuery(comFiltro ? c : { ...c, filtro: undefined }, de, agora, 0), 60);
              return typeof raw?.hits?.total === 'object' ? raw.hits.total.value as number : Number(raw?.hits?.total ?? 0);
            };
            // com filtro, conta também sem ele: dá para ver quanto a coleta ficou mais leve
            const [total, semFiltro] = await Promise.all([contar(true), hasCollectFilter(c.filtro) ? contar(false) : Promise.resolve(undefined)]);
            return { fonte: f.nome, ok: true, erros24h: total, ...(semFiltro !== undefined ? { semFiltro24h: semFiltro } : {}) };
          } catch (e) {
            return { fonte: f.nome, ok: false, erro: (e as Error).message };
          }
        }));
        return { usuario, fontes: resultado };
      },
      detectLogFields: async (input: LogsConfig, senha: string | null | undefined, fonteId: string) => {
        const c = withDefaults(input);
        const fonte = c.fontes.find((f) => f.id === fonteId) ?? c.fontes[0];
        if (!fonte?.indice.trim()) throw new Error('Informe o índice da fonte primeiro.');
        const campos = await sampleDocument(connection(c, senhaPara(senha)), fonte, c.campos.timestamp);
        return { campos: campos.map((x) => ({ ...x, exemplo: sanitize(x.exemplo) })), sugestao: suggestFields(campos) };
      },
      collectLogs: () => coletar('manual'),
      stopCollectLogs: () => { coletando?.abort(); },
      analyzeLogs: () => { analisar(); deps.notify(); return avisos; },
      logsOverview: (horas: number, filtro?: LogsFilter) => {
        const o = overview(logs, cfg(), estado(), clampHoras(horas), avisos, new Date(), filtro ?? {});
        if (radar) o.radar = radar;
        const rotulos = logEnvironmentLabels(catalogo(), o.opcoes.ambientes.map((a) => a.chave));
        for (const a of o.opcoes.ambientes) { const r = rotulos.get(a.chave); if (r) a.rotulo = r; }
        return o;
      },
      logsPanel: (periodo: LogPeriod, filtro?: LogsFilter) => {
        const o = panel(logs, cfg(), estado(), periodo, filtro ?? {}, avisos, new Date());
        if (radar) o.radar = radar;
        const rotulos = logEnvironmentLabels(catalogo(), [...new Set([...o.opcoes.ambientes, ...o.porAmbiente].map((a) => a.chave))]);
        for (const a of o.opcoes.ambientes) { const r = rotulos.get(a.chave); if (r) a.rotulo = r; }
        for (const a of o.porAmbiente) { const r = rotulos.get(a.chave); if (r) a.rotulo = r; }
        return o;
      },
      logsSignaturePage: (periodo: LogPeriod, filtro: LogsFilter | undefined, ordem: string, pagina: number, porPagina: number) =>
        signaturePage(logs, periodo, filtro ?? {}, ordem, pagina, porPagina),
      logsRetentionState: () => estadoRetencao(),
      logsRetentionPreview: (dias: number): RetentionPreview => {
        const d = Math.max(RETENCAO_MIN_DIAS, Math.min(Math.round(Number(dias) || RETENCAO_PADRAO.dias), RETENCAO_MAX_DIAS));
        const corte = retentionCut(d);
        return { dias: d, corte, ...logs.retentionPreview(corte) };
      },
      logsCleanupNow: async () => { await limpar('manual'); return estadoRetencao(); },
      logsDeletePreview: (alvo: unknown): LogDeletePreview => {
        const a = cleanDeleteTarget(alvo);
        const [ini, fim] = deleteTargetHours(a);
        return { alvo: a, ...logs.deletePreview(ini, fim, a.tipo === 'tudo'), guardado: logs.storedDays() };
      },
      logsDelete: async (alvo: unknown) => { await limpar('manual', cleanDeleteTarget(alvo)); return estadoRetencao(); },
      logSignature: (id: string, horas: number) => {
        const d = signatureDetail(logs, String(id), clampHoras(horas));
        if (d) {
          // nome do cliente de cada tenant (cadastro, depois o que os logs trazem)
          const nomes = tenantNames(catalogo(), inventario(), d.tenants.filter((t) => t.ambiente).map((t) => ({ ambiente: t.ambiente!, tenant: t.chave })));
          for (const t of d.tenants) { const n = t.ambiente ? nomes.get(`${t.ambiente}\n${t.chave}`) : undefined; if (n) t.rotulo = n; }
        }
        return d;
      },
      logEnvironments: (horas: number) => {
        const envs = environments(logs, cfg(), clampHoras(horas), new Date(), inventario());
        const nomes = tenantNames(catalogo(), inventario(), envs.flatMap((e) => e.tenants.map((t) => ({ ambiente: e.ambiente, tenant: t.tenant }))));
        for (const e of envs) for (const t of e.tenants) { const n = nomes.get(`${e.ambiente}\n${t.tenant}`); if (n) t.nome = n; }
        return envs;
      },
      logInventory: () => estadoInventario(),
      logClients: (horas: number) => clientsView(logs, cfg(), catalogo(), inventario(), clampHoras(horas)),
      importCatalog: (texto: string) => {
        const c = parseCatalog(String(texto ?? ''));
        store.setSetting(CATALOGO, c);
        deps.notify();
        return { ambientes: c.ambientes.length, clientes: c.clientes.length };
      },
      clearCatalog: () => { store.setSetting(CATALOGO, undefined); deps.notify(); },
      refreshInventory: (horas?: number) => atualizarInventario(Math.min(Math.max(Math.round(Number(horas) || 24), 1), 72)),
      environmentSignatures: (ambiente: string, horas: number) => {
        const ini = new Date(Date.now() - clampHoras(horas) * 3600e3).toISOString().slice(0, 13);
        return logs.signaturesSince(ini, 30, String(ambiente));
      },
      setFindingStatus: (chave: string, status: FindingStatus) => {
        if (!['novo', 'visto', 'triado', 'corrigido', 'ignorado'].includes(status)) throw new Error('Status inválido.');
        logs.setFindingStatus(String(chave), status);
        deps.notify();
      },
      silenceSignature: (id: string, motivo: string) => silenciar(String(id), String(motivo ?? '')),
      removeNoiseRule: (id: string) => {
        const c = cfg();
        store.setSetting(KEY, { ...c, ruido: c.ruido.filter((r) => r.id !== id) });
        deps.notify();
      },
      investigateLog: (opts: Parameters<typeof investigar>[0]) => investigar(opts),
      createBugTeam: (motor: 'claude' | 'codex', pasta: string) => criarTime(motor === 'codex' ? 'codex' : 'claude', String(pasta ?? '')),
      logsEnvironmentOptions: () => {
        if (!configurado(cfg())) return [];
        const o = environmentOptions(logs);
        const rotulos = logEnvironmentLabels(catalogo(), o.map((a) => a.chave));
        for (const a of o) { const r = rotulos.get(a.chave); if (r) a.rotulo = r; }
        return o;
      },
      logsBriefPreview: (opcoes: AgentLogs) => {
        const c = cfg();
        const o = parseAgentLogs(opcoes);
        if (!configurado(c) || !o) return '';
        return agentBrief(logs, c, o);
      },
    },
  };
}

const clampHoras = (h: number) => Math.min(Math.max(Math.round(Number(h) || 24), 1), 24 * 30);
