// Navegador embutido do AgentOps no processo principal: abas (WebContentsView) numa sessão própria e
// persistente (o login nos sites fica guardado), a posição da página na janela, o servidor MCP local que
// os agentes usam e o PageDriver que lê e mexe nas páginas. Regras puras em src/core/browser.

import { app, clipboard, Menu, nativeImage, session, shell, WebContentsView, type BrowserWindow, type MenuItemConstructorOptions, type Session, type WebContents } from 'electron';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Store } from '../core/db.ts';
import type { BrowserAccess, BrowserAccessRequest } from '../core/runner.ts';
import { startMcpServer, type McpHost, type McpServerHandle } from '../core/browser/mcp.ts';
import {
  browserInstructions, browserTools, callBrowserTool, dispositionName, ToolError, type BrowserGrant, type FileResponse, type PageDriver, type TabSummary,
} from '../core/browser/tools.ts';
import {
  addressToUrl, cleanBrowserRules, type BrowserActivity, type BrowserAgentRules, type BrowserBounds, type BrowserFavorite, type BrowserState, type BrowserTab,
} from '../shared/browser.ts';
import * as scripts from './browser-scripts.ts';

const PARTITION = 'persist:navegador';
const SETTINGS_KEY = 'navegador';
/** Mundo isolado dos scripts do AgentOps nas páginas. */
const WORLD = 1717;
const SERVER_NAME = 'agentops_navegador';
/** Permissões que as páginas recebem sem perguntar; o resto (câmera, notificações, localização...) é negado. */
const PERMISSOES = new Set(['clipboard-sanitized-write', 'fullscreen']);

interface Tab {
  id: number;
  view: WebContentsView;
  /** Já navegou alguma vez (aba em branco mostra a página inicial da interface, sem a view). */
  usada: boolean;
  favicon?: string;
  erro?: string;
  /** Endereço que falhou (Tentar de novo carrega ele outra vez). */
  falhou?: string;
  /** Conversa que abriu a aba (agente). */
  dono?: { chatId: string; agente: string };
  /** Último agente que mexeu na aba. */
  uso?: { chatId: string; agente: string };
}

type Grant = BrowserGrant & { token: string; em: number; acao?: string; detalhe?: string; parado?: boolean; fila: Promise<unknown> };

interface Settings {
  favoritos?: BrowserFavorite[];
  seguir?: boolean;
  /** Regras dos agentes nesta máquina: consultas POST liberadas, downloads e máscara de dados pessoais. */
  regras?: BrowserAgentRules;
}

/** Imagem que o agente recebe: no máximo 1600 px no lado maior. */
const IMAGEM_LADO = 1600;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new ToolError(msg)), ms); })]).finally(() => clearTimeout(t));
}

/** Espera a página parar de carregar (com teto). */
function settled(wc: WebContents, ms: number): Promise<void> {
  if (wc.isDestroyed() || !wc.isLoading()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      if (!wc.isDestroyed()) wc.off('did-stop-loading', done);
      resolve();
    };
    const t = setTimeout(done, ms);
    wc.on('did-stop-loading', done);
  });
}

const REF_RE = /^e\d{1,7}$/;
const refOf = (ref: string) => {
  const r = ref.trim().replace(/^\[|\]$/g, '');
  if (!REF_RE.test(r)) throw new ToolError(`ref inválida: ${ref} (use a ref de elementos, ex.: e12).`);
  return r;
};

/** Tecla no formato do Electron (sendInputEvent) e o caractere que ela digita, se digitar. */
const TECLAS: Record<string, string> = {
  enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', del: 'Delete',
  arrowup: 'Up', up: 'Up', cima: 'Up', arrowdown: 'Down', down: 'Down', baixo: 'Down', arrowleft: 'Left', left: 'Left', esquerda: 'Left',
  arrowright: 'Right', right: 'Right', direita: 'Right', pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End', space: 'Space', espaco: 'Space',
};
const MODIFICADORES: Record<string, 'control' | 'shift' | 'alt' | 'meta'> = { ctrl: 'control', control: 'control', shift: 'shift', alt: 'alt', meta: 'meta', cmd: 'meta', command: 'meta' };

export function parseKey(tecla: string): { keyCode: string; modifiers: ('control' | 'shift' | 'alt' | 'meta')[]; char?: string } {
  const partes = tecla.split('+').map((p) => p.trim()).filter(Boolean);
  const ultima = partes.pop();
  if (!ultima) throw new ToolError('Informe a tecla.');
  const modifiers = partes.map((p) => {
    const m = MODIFICADORES[p.toLowerCase()];
    if (!m) throw new ToolError(`Modificador desconhecido: ${p} (use Ctrl, Shift, Alt).`);
    return m;
  });
  const nome = ultima.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const especial = TECLAS[nome] ?? (/^f([1-9]|1[0-2])$/.test(nome) ? nome.toUpperCase() : undefined);
  if (!especial && [...ultima].length !== 1) throw new ToolError(`Tecla desconhecida: ${ultima}.`);
  const keyCode = especial ?? ultima;
  const semAtalho = !modifiers.some((m) => m === 'control' || m === 'alt' || m === 'meta');
  const char = keyCode === 'Enter' ? '\r' : keyCode === 'Space' ? ' ' : !especial && semAtalho ? ultima : undefined;
  return { keyCode, modifiers, ...(char && semAtalho ? { char } : {}) };
}

export function browserModule(deps: {
  store: Store;
  window: () => BrowserWindow | null;
  send: (canal: string, payload: unknown) => void;
}) {
  const tabs: Tab[] = [];
  let seq = 0;
  let ativa: number | undefined;
  /** Onde a interface quer a página (null: o painel não está na tela). */
  let bounds: BrowserBounds | null = null;
  /** Um menu ou diálogo da interface está por cima da página. */
  let coberta = false;
  let presa: Tab | undefined;
  const grants = new Map<string, Grant>();
  let server: Promise<McpServerHandle> | undefined;
  let ses: Session | undefined;

  const settings = (): Settings => deps.store.getSetting<Settings>(SETTINGS_KEY) ?? {};
  const saveSettings = (patch: Settings) => deps.store.setSetting(SETTINGS_KEY, { ...settings(), ...patch });

  // ---------- estado para a interface ----------

  let aviso: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(aviso);
    aviso = setTimeout(() => deps.send('browser-state', state()), 40);
  };

  function info(t: Tab): BrowserTab {
    const wc = t.view.webContents;
    const vivo = !wc.isDestroyed();
    const url = vivo ? wc.getURL() : '';
    const titulo = vivo ? wc.getTitle() : '';
    return {
      id: t.id,
      url,
      titulo: titulo && titulo !== url ? titulo : '',
      ...(t.favicon ? { favicon: t.favicon } : {}),
      carregando: vivo && wc.isLoading(),
      podeVoltar: vivo && wc.navigationHistory.canGoBack(),
      podeAvancar: vivo && wc.navigationHistory.canGoForward(),
      ...(t.erro ? { erro: t.erro, ...(t.falhou ? { falhou: t.falhou } : {}) } : {}),
      ...(t.uso ?? t.dono ? { chatId: (t.uso ?? t.dono)!.chatId, agente: (t.uso ?? t.dono)!.agente } : {}),
    };
  }

  function state(): BrowserState {
    const s = settings();
    return {
      abas: tabs.map(info),
      ...(ativa !== undefined ? { ativa } : {}),
      agentes: [...grants.values()].map((g) => ({
        id: g.id, chatId: g.chatId, agente: g.agente, leitura: g.leitura, em: g.em,
        ...(g.aba !== undefined ? { abaId: g.aba } : {}), ...(g.acao ? { acao: g.acao } : {}), ...(g.detalhe ? { detalhe: g.detalhe } : {}),
        ...(g.sites?.length ? { sites: g.sites } : {}),
      })),
      favoritos: s.favoritos ?? [],
      seguir: s.seguir ?? true,
      regras: cleanBrowserRules(s.regras),
    };
  }

  // ---------- sessão e abas ----------

  function browserSession(): Session {
    if (ses) return ses;
    ses = session.fromPartition(PARTITION);
    // Alguns logins (Google, Microsoft) recusam navegadores que se identificam como Electron.
    ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|agentops)\/\S+/gi, ''));
    ses.setPermissionRequestHandler((_wc, permissao, responder) => responder(PERMISSOES.has(permissao)));
    ses.setPermissionCheckHandler((_wc, permissao) => PERMISSOES.has(permissao));
    return ses;
  }

  function find(id: number): Tab {
    const t = tabs.find((x) => x.id === id);
    if (!t || t.view.webContents.isDestroyed()) throw new ToolError(`A aba ${id} foi fechada.`);
    return t;
  }

  function createTab(opts: { url?: string; dono?: Tab['dono']; ativar?: boolean } = {}): Tab {
    const view = new WebContentsView({
      webPreferences: {
        session: browserSession(), sandbox: true, contextIsolation: true, nodeIntegration: false,
        // Agentes usam abas que não estão na tela (agenda, painel fechado): sem pausar timers nem desenho.
        backgroundThrottling: false,
      },
    });
    view.setBackgroundColor('#ffffff');
    view.setBorderRadius(8);
    // Tamanho inicial: a página tem onde se desenhar antes de aparecer na tela.
    view.setBounds({ x: 0, y: 0, width: bounds?.width || 1280, height: bounds?.height || 800 });
    const tab: Tab = { id: ++seq, view, usada: false, ...(opts.dono ? { dono: opts.dono } : {}) };
    wire(tab);
    tabs.push(tab);
    if (opts.ativar !== false || ativa === undefined) ativa = tab.id;
    if (opts.url) {
      tab.usada = true;
      void view.webContents.loadURL(opts.url).catch(() => { /* o erro aparece pelo did-fail-load */ });
    }
    layout();
    changed();
    return tab;
  }

  function closeTab(id: number): void {
    const i = tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [tab] = tabs.splice(i, 1);
    if (presa === tab) {
      const w = deps.window();
      if (w && !w.isDestroyed()) w.contentView.removeChildView(tab!.view);
      presa = undefined;
    }
    if (ativa === id) ativa = (tabs[i] ?? tabs[i - 1])?.id;
    for (const g of grants.values()) if (g.aba === id) g.aba = undefined;
    if (!tab!.view.webContents.isDestroyed()) tab!.view.webContents.close();
    layout();
    changed();
  }

  function select(id: number): void {
    find(id);
    ativa = id;
    layout();
    changed();
  }

  /** Prende a view da aba ativa na janela, na área do painel; tira quando o painel some ou algo cobre. */
  function layout(): void {
    const w = deps.window();
    if (!w || w.isDestroyed()) {
      presa = undefined;
      return;
    }
    const tab = tabs.find((t) => t.id === ativa);
    // Aba em branco ou com erro: a interface desenha a página inicial ou o aviso no lugar.
    const quer = !coberta && bounds && bounds.width > 0 && bounds.height > 0 && tab?.usada && !tab.erro ? tab : undefined;
    if (presa && presa !== quer) {
      w.contentView.removeChildView(presa.view);
      presa = undefined;
    }
    if (quer && bounds) {
      if (presa !== quer) {
        w.contentView.addChildView(quer.view);
        presa = quer;
      }
      quer.view.setBounds(bounds);
    }
  }

  function wire(tab: Tab): void {
    const wc = tab.view.webContents;
    const atualiza = () => changed();
    wc.on('did-start-loading', atualiza);
    wc.on('did-stop-loading', atualiza);
    wc.on('page-title-updated', atualiza);
    wc.on('did-navigate-in-page', atualiza);
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) {
        tab.favicon = undefined;
        if (tab.erro) {
          tab.erro = undefined;
          layout();
          changed();
        }
      }
    });
    wc.on('did-navigate', () => {
      tab.usada = true;
      layout();
      changed();
    });
    wc.on('page-favicon-updated', (_e, icones) => {
      tab.favicon = icones.find((u) => /^https?:|^data:image\//.test(u));
      changed();
    });
    wc.on('did-fail-load', (_e, codigo, descricao, url, principal) => {
      // -3: a navegação foi trocada por outra (redirecionamento de página única), não é erro.
      if (!principal || codigo === -3) return;
      tab.erro = descricao || 'Falha ao carregar';
      tab.falhou = url;
      layout();
      changed();
    });
    wc.on('render-process-gone', () => {
      tab.erro = 'A página travou. Recarregue.';
      layout();
      changed();
    });
    // beforeunload não segura a aba (nem o agente) num "Deseja sair do site?".
    wc.on('will-prevent-unload', (e) => e.preventDefault());
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!/^https?:/i.test(url)) return { action: 'deny' };
      // Janelinhas de login (OAuth com window.opener) ficam numa janela própria na mesma sessão.
      if (disposition === 'new-window') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: deps.window() ?? undefined, width: 560, height: 720, autoHideMenuBar: true, backgroundColor: '#ffffff',
            webPreferences: { session: browserSession(), sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        };
      }
      const nova = createTab({ url, ativar: disposition !== 'background-tab', ...(tab.dono ? { dono: tab.dono } : {}) });
      if (disposition !== 'background-tab') select(nova.id);
      return { action: 'deny' };
    });
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const mod = input.control || input.meta;
      const k = input.key.toLowerCase();
      const acao = mod && k === 'l' ? () => deps.send('browser-focus-address', null)
        : mod && k === 't' ? () => { createTab(); deps.send('browser-focus-address', null); }
        : mod && k === 'w' ? () => closeTab(tab.id)
        : (mod && k === 'r') || input.key === 'F5' ? () => wc.reload()
        : input.alt && input.key === 'ArrowLeft' ? () => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack()
        : input.alt && input.key === 'ArrowRight' ? () => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward()
        : mod && input.shift && k === 'i' ? () => wc.toggleDevTools()
        : mod && input.shift && k === 'b' ? () => deps.send('browser-toggle-dock', null)
        : undefined;
      if (acao) {
        e.preventDefault();
        acao();
      }
    });
    wc.on('context-menu', (_e, p) => {
      const itens: MenuItemConstructorOptions[] = [];
      if (p.linkURL && /^https?:/i.test(p.linkURL)) {
        itens.push(
          { label: 'Abrir link em nova aba', click: () => createTab({ url: p.linkURL, ativar: false }) },
          { label: 'Copiar endereço do link', click: () => clipboard.writeText(p.linkURL) },
          { type: 'separator' },
        );
      }
      if (p.isEditable) {
        itens.push({ label: 'Recortar', role: 'cut', enabled: p.editFlags.canCut }, { label: 'Copiar', role: 'copy', enabled: p.editFlags.canCopy },
          { label: 'Colar', role: 'paste', enabled: p.editFlags.canPaste }, { label: 'Selecionar tudo', role: 'selectAll' }, { type: 'separator' });
      } else if (p.selectionText.trim()) {
        itens.push({ label: 'Copiar', role: 'copy' }, { type: 'separator' });
      }
      itens.push(
        { label: 'Voltar', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: 'Avançar', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
        { label: 'Recarregar', click: () => wc.reload() },
        { type: 'separator' },
        { label: 'Inspecionar', click: () => wc.inspectElement(p.x, p.y) },
      );
      const w = deps.window();
      if (w && !w.isDestroyed()) Menu.buildFromTemplate(itens).popup({ window: w, x: (bounds?.x ?? 0) + p.x, y: (bounds?.y ?? 0) + p.y });
    });
  }

  // ---------- o que os agentes fazem nas páginas ----------

  function run<T>(id: number, code: string, ms = 15_000): Promise<T> {
    const wc = find(id).view.webContents;
    return withTimeout(wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]) as Promise<T>, ms, 'A página não respondeu a tempo.');
  }

  /** Depois de clicar ou teclar: dá tempo de a página reagir e espera uma navegação que tenha começado. */
  async function afterAction(id: number): Promise<void> {
    await sleep(350);
    const wc = find(id).view.webContents;
    if (wc.isLoading()) {
      await settled(wc, 15_000);
      await sleep(250);
    }
  }

  function press(wc: WebContents, tecla: string): void {
    const k = parseKey(tecla);
    wc.sendInputEvent({ type: 'keyDown', keyCode: k.keyCode, modifiers: k.modifiers });
    if (k.char) wc.sendInputEvent({ type: 'char', keyCode: k.char, modifiers: k.modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k.keyCode, modifiers: k.modifiers });
  }

  const driver: PageDriver = {
    tabs: (): TabSummary[] => tabs.filter((t) => !t.view.webContents.isDestroyed()).map((t) => {
      const i = info(t);
      return { id: t.id, url: i.url, titulo: i.titulo, carregando: i.carregando, ativa: t.id === ativa, ...(t.dono ? { chatId: t.dono.chatId, agente: t.dono.agente } : {}) };
    }),

    newTab: async (g) => createTab({ dono: { chatId: g.chatId, agente: g.agente }, ativar: false }).id,

    closeTab: (id) => closeTab(id),

    navigate: async (id, url) => {
      const tab = find(id);
      tab.usada = true;
      tab.erro = undefined;
      layout();
      const wc = tab.view.webContents;
      try {
        await withTimeout(wc.loadURL(url), 30_000, 'tempo');
      } catch (err) {
        const msg = (err as Error).message;
        // ERR_ABORTED: outra navegação (redirecionamento) assumiu; tempo: a página segue carregando coisas.
        if (!/ERR_ABORTED|\(-3\)|^tempo$/.test(msg)) throw new ToolError(`Não abriu ${url}: ${msg.replace(/^Error invoking.*?: /, '')}`);
      }
      await settled(wc, 10_000);
      await sleep(300);
      changed();
    },

    history: async (id, acao) => {
      const wc = find(id).view.webContents;
      const h = wc.navigationHistory;
      if (acao === 'voltar') {
        if (!h.canGoBack()) throw new ToolError('Não há página anterior nesta aba.');
        h.goBack();
      } else if (acao === 'avancar') {
        if (!h.canGoForward()) throw new ToolError('Não há página seguinte nesta aba.');
        h.goForward();
      } else wc.reload();
      await sleep(200);
      await settled(wc, 15_000);
      await sleep(250);
    },

    read: (id) => run(id, scripts.readText()),

    elements: (id) => run(id, scripts.listElements()),

    click: async (id, alvo) => {
      let x: number;
      let y: number;
      let desc: string;
      if ('ref' in alvo) {
        const r = await run<{ erro?: string; x: number; y: number; desc: string }>(id, scripts.clickTarget(refOf(alvo.ref)));
        if (r.erro) throw new ToolError(r.erro);
        ({ x, y, desc } = r);
      } else {
        x = Math.round(alvo.x);
        y = Math.round(alvo.y);
        desc = await run<string>(id, scripts.describePoint(x, y));
      }
      const wc = find(id).view.webContents;
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      await afterAction(id);
      return desc;
    },

    type: async (id, texto, { ref, limpar, enter }) => {
      const r = ref ? refOf(ref) : undefined;
      const alvo = await run<{ erro?: string; senha?: boolean; desc: string }>(id, scripts.focusField(r, limpar));
      if (alvo.senha) throw new ToolError('Campo de senha: o login é com o usuário. Peça para ele entrar pelo painel Navegador do AgentOps.');
      if (alvo.erro) throw new ToolError(alvo.erro);
      const wc = find(id).view.webContents;
      if (texto) {
        await wc.insertText(texto);
        await run(id, scripts.ensureTyped(r, texto, limpar));
      } else if (limpar) press(wc, 'Delete');
      if (enter) press(wc, 'Enter');
      await afterAction(id);
      return alvo.desc;
    },

    choose: async (id, ref, opcao) => {
      const r = await run<{ erro?: string; ok?: string }>(id, scripts.chooseOption(refOf(ref), opcao));
      if (r.erro) throw new ToolError(r.erro);
      await afterAction(id);
      return r.ok ?? 'Escolhido.';
    },

    key: async (id, tecla) => {
      press(find(id).view.webContents, tecla);
      await afterAction(id);
    },

    scroll: async (id, { direcao, telas, ref }) => {
      const r = await run<{ erro?: string; antes: number; depois: number; max: number }>(id, scripts.scrollBy(ref ? refOf(ref) : undefined, telas, direcao === 'baixo' ? 1 : -1));
      if (r.erro) throw new ToolError(r.erro);
      await sleep(250);
      if (r.depois === r.antes) return `Não rolou: já estava no ${direcao === 'baixo' ? 'fim' : 'topo'} (posição ${r.depois} de ${r.max} px).`;
      return `Rolou ${Math.abs(r.depois - r.antes)} px para ${direcao} (posição ${r.depois} de ${r.max} px).`;
    },

    screenshot: async (id) => {
      const wc = find(id).view.webContents;
      let img = await withTimeout(wc.capturePage(), 10_000, 'A captura demorou demais.');
      if (img.isEmpty()) throw new ToolError('Não deu para capturar a aba agora. Use ler ou elementos.');
      // Na escala da página (px CSS): as coordenadas da imagem servem direto para clicar com x e y.
      const largura = await run<number>(id, scripts.viewportWidth()).catch(() => 0);
      if (largura > 0 && img.getSize().width > largura * 1.05) img = img.resize({ width: largura, quality: 'good' });
      const { width, height } = img.getSize();
      return { data: img.toJPEG(72).toString('base64'), mimeType: 'image/jpeg', largura: width, altura: height };
    },

    fetch: async (id, url) => {
      const r = await run<{ erro?: string; status: number; tipo: string; corpo: string }>(id, scripts.fetchGet(url), 35_000);
      if (r.erro) throw new ToolError(`A requisição falhou: ${r.erro}. A URL precisa ser do mesmo site da aba.`);
      return r;
    },

    post: async (id, url, corpo, tipo) => {
      const r = await run<{ erro?: string; status: number; tipo: string; corpo: string }>(id, scripts.fetchPost(url, corpo, tipo), 65_000);
      if (r.erro) throw new ToolError(`A consulta falhou: ${r.erro}. A URL precisa ser do mesmo site da aba.`);
      return r;
    },

    file: async (url, maxBytes): Promise<FileResponse> => {
      const controle = new AbortController();
      const tempo = setTimeout(() => controle.abort(), maxBytes > 20 * 1024 * 1024 ? 180_000 : 60_000);
      try {
        // Pela sessão do navegador (cookies do login), seguindo redirecionamentos: anexos costumam morar em outro domínio.
        const r = await browserSession().fetch(url, { credentials: 'include', redirect: 'follow', signal: controle.signal });
        if (!/^https?:/i.test(r.url || url)) throw new ToolError('O endereço final não é http(s).');
        const partes: Uint8Array[] = [];
        let total = 0;
        let cortado = false;
        const leitor = r.body?.getReader();
        while (leitor) {
          const { done, value } = await leitor.read();
          if (done) break;
          if (total + value.length > maxBytes) {
            partes.push(value.subarray(0, maxBytes - total));
            total = maxBytes;
            cortado = true;
            await leitor.cancel().catch(() => {});
            break;
          }
          partes.push(value);
          total += value.length;
        }
        const dados = new Uint8Array(total);
        let pos = 0;
        for (const p of partes) {
          dados.set(p, pos);
          pos += p.length;
        }
        const nome = dispositionName(r.headers.get('content-disposition'));
        return { status: r.status, tipo: r.headers.get('content-type') ?? '', url: r.url || url, ...(nome ? { nome } : {}), dados, cortado };
      } catch (err) {
        if (err instanceof ToolError) throw err;
        throw new ToolError(controle.signal.aborted ? `O arquivo demorou demais: ${url}` : `Não deu para ler ${url}: ${(err as Error).message}`);
      } finally {
        clearTimeout(tempo);
      }
    },

    image: (dados) => {
      let img = nativeImage.createFromBuffer(Buffer.from(dados));
      if (img.isEmpty()) return undefined;
      const { width, height } = img.getSize();
      if (Math.max(width, height) > IMAGEM_LADO) img = img.resize(width >= height ? { width: IMAGEM_LADO, quality: 'good' } : { height: IMAGEM_LADO, quality: 'good' });
      return { data: img.toJPEG(80).toString('base64'), mimeType: 'image/jpeg' };
    },

    wait: async (id, { texto, segundos }) => {
      const fim = Date.now() + segundos * 1000;
      const wc = find(id).view.webContents;
      if (!texto) {
        await sleep(segundos * 1000);
        return true;
      }
      while (Date.now() < fim) {
        if (!wc.isLoading() && await run<boolean>(id, scripts.hasText(texto), 5_000).catch(() => false)) return true;
        await sleep(400);
      }
      return false;
    },

    activity: (g, acao, detalhe) => {
      const grant = g as Grant;
      grant.acao = acao;
      grant.detalhe = detalhe;
      const tab = grant.aba !== undefined ? tabs.find((t) => t.id === grant.aba) : undefined;
      if (tab) {
        tab.uso = { chatId: g.chatId, agente: g.agente };
        if (settings().seguir ?? true) {
          ativa = tab.id;
          layout();
        }
      }
      const ev: BrowserActivity = { chatId: g.chatId, agente: g.agente, acao, ...(detalhe ? { detalhe } : {}), ...(tab ? { abaId: tab.id } : {}) };
      deps.send('browser-activity', ev);
      changed();
    },
  };

  // ---------- servidor MCP e acessos por turno ----------

  const host: McpHost<Grant> = {
    name: 'agentops-navegador',
    version: app.getVersion(),
    auth: (token) => grants.get(token),
    instructions: (g) => browserInstructions(g),
    tools: (g) => browserTools(g),
    call: (g, nome, args) => {
      // Uma ferramenta por vez em cada acesso: duas ações ao mesmo tempo na mesma aba se atrapalham.
      const vez = g.fila.then(async () => {
        if (g.parado) return { content: [{ type: 'text' as const, text: 'O usuário parou o seu acesso ao navegador neste turno. Siga sem ele.' }], isError: true };
        try {
          return await callBrowserTool(driver, g, nome, args);
        } catch (err) {
          return { content: [{ type: 'text' as const, text: (err as Error).message || 'Erro no navegador.' }], isError: true };
        }
      });
      g.fila = vez.catch(() => undefined);
      return vez;
    },
  };

  const ensureServer = () => {
    server ??= startMcpServer(host).catch((err) => {
      server = undefined;
      throw err;
    });
    return server;
  };

  /** Acesso de um turno: token próprio, válido até o turno acabar. */
  async function access(req: BrowserAccessRequest): Promise<BrowserAccess> {
    const srv = await ensureServer();
    const token = randomBytes(24).toString('hex');
    const regras = cleanBrowserRules(settings().regras);
    // O agente só restringe (navegador: leitura); quem amplia (consultas, downloads) são as regras desta máquina.
    const leitura = req.permissao === 'leitura' || req.navegador.modo === 'leitura';
    const grant: Grant = {
      id: randomUUID(), token, chatId: req.chatId, agente: req.agente, leitura, em: Date.now(), fila: Promise.resolve(),
      ...(req.navegador.sites?.length ? { sites: req.navegador.sites } : {}),
      ...(regras.consultas.length ? { consultas: regras.consultas } : {}),
      ...(regras.mascarar ? { mascarar: true } : {}),
      ...(regras.baixar && !leitura && req.cwd && req.aprovar ? { cwd: req.cwd, aprovar: req.aprovar } : {}),
    };
    grants.set(token, grant);
    changed();
    const nomes = browserTools(grant).map((t) => t.name).join(', ');
    return {
      server: { name: SERVER_NAME, url: srv.url, token },
      instructions: `## Navegador\n${browserInstructions(grant)}\nAs ferramentas ficam no servidor MCP ${SERVER_NAME}: ${nomes}.`,
      release: () => {
        grants.delete(token);
        changed();
      },
    };
  }

  // ---------- ações da interface ----------

  const tabFor = (id?: number) => (id !== undefined ? find(id) : tabs.find((t) => t.id === ativa));

  const handlers = {
    browserState: (): BrowserState => state(),
    browserLayout: (b: BrowserBounds | null) => {
      bounds = b && [b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n))
        ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) }
        : null;
      layout();
    },
    /** Menu ou diálogo da interface por cima: tira a página e devolve uma foto dela para ficar no lugar. */
    browserCover: async (on: boolean): Promise<string | null> => {
      if (!on) {
        coberta = false;
        layout();
        return null;
      }
      let foto: string | null = null;
      if (presa && !coberta) {
        try {
          const img = await withTimeout(presa.view.webContents.capturePage(), 400, 'tempo');
          if (!img.isEmpty()) foto = `data:image/jpeg;base64,${img.toJPEG(80).toString('base64')}`;
        } catch { /* sem foto: o painel mostra o fundo */ }
      }
      coberta = true;
      layout();
      return foto;
    },
    browserNewTab: (url?: string) => {
      const destino = url ? addressToUrl(url) : undefined;
      return createTab(destino ? { url: destino } : {}).id;
    },
    browserCloseTab: (id: number) => closeTab(id),
    browserSelectTab: (id: number) => select(id),
    browserNavigate: (id: number | undefined, texto: string) => {
      const url = addressToUrl(texto);
      if (!url) throw new Error('Endereço vazio.');
      const tab = tabFor(id) ?? createTab();
      tab.usada = true;
      tab.erro = undefined;
      ativa = tab.id;
      layout();
      void tab.view.webContents.loadURL(url).catch(() => { /* aparece pelo did-fail-load */ });
      changed();
    },
    browserGo: (id: number | undefined, acao: 'voltar' | 'avancar' | 'recarregar' | 'parar') => {
      const tab = tabFor(id);
      if (!tab) return;
      const wc = tab.view.webContents;
      if (acao === 'voltar' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else if (acao === 'avancar' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      else if (acao === 'recarregar' && tab.erro && tab.falhou) void wc.loadURL(tab.falhou).catch(() => {});
      else if (acao === 'recarregar') wc.reload();
      else if (acao === 'parar') wc.stop();
    },
    /** Põe o foco do teclado na página (depois de Enter na barra de endereço). */
    browserFocus: () => {
      if (presa && !presa.view.webContents.isDestroyed()) presa.view.webContents.focus();
    },
    browserSetFollow: (on: boolean) => {
      saveSettings({ seguir: !!on });
      changed();
    },
    /** Regras dos agentes nesta máquina (consultas POST liberadas, downloads, máscara). Valem a partir do próximo turno. */
    browserSetRules: (regras: BrowserAgentRules): BrowserAgentRules => {
      const limpas = cleanBrowserRules(regras);
      saveSettings({ regras: limpas });
      changed();
      return limpas;
    },
    browserAddFavorite: (url: string, titulo: string) => {
      if (!/^https?:\/\//i.test(String(url))) throw new Error('Só endereços http(s) entram nos favoritos.');
      const lista = (settings().favoritos ?? []).filter((f) => f.url !== url);
      saveSettings({ favoritos: [...lista, { url, titulo: String(titulo || url).slice(0, 120) }].slice(-40) });
      changed();
    },
    browserRemoveFavorite: (url: string) => {
      saveSettings({ favoritos: (settings().favoritos ?? []).filter((f) => f.url !== url) });
      changed();
    },
    /** Para o acesso de um agente agora (as próximas ações dele no navegador são recusadas até o turno acabar). */
    browserRevoke: (id: string) => {
      for (const g of grants.values()) if (g.id === id) g.parado = true;
      changed();
    },
    browserOpenExternal: async (id?: number) => {
      const url = tabFor(id)?.view.webContents.getURL();
      if (url && /^https?:/i.test(url)) await shell.openExternal(url);
    },
    browserDevTools: (id?: number) => {
      tabFor(id)?.view.webContents.toggleDevTools();
    },
    /** Sai de todos os sites: apaga cookies, armazenamento e cache da sessão do navegador. */
    browserClearData: async () => {
      const s = browserSession();
      await s.clearStorageData();
      await s.clearCache();
      for (const t of tabs) if (t.usada && !t.view.webContents.isDestroyed()) t.view.webContents.reload();
    },
  };

  return {
    handlers,
    access,
    /** Fecha o servidor e as abas (ao sair do app). */
    stop: () => {
      void server?.then((s) => s.close()).catch(() => {});
      for (const t of tabs.splice(0)) if (!t.view.webContents.isDestroyed()) t.view.webContents.close();
    },
    /** A janela fechou: a view presa saiu junto. */
    windowClosed: () => {
      presa = undefined;
      bounds = null;
    },
  };
}

