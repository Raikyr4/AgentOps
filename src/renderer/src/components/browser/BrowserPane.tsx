import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, Bot, Code2, ExternalLink, Eye, Globe, Lock, MoreHorizontal, Plus, RotateCw, ShieldCheck, Square, Star, Trash2, TriangleAlert, X,
} from 'lucide-react';
import type { BrowserAgentUse, BrowserState, BrowserTab } from '../../../../shared/api';
import { hostOf, isBlank } from '../../../../shared/browser';
import { cn, errMsg } from '@/lib/utils';
import { useBrowser } from '@/lib/browser';
import { Avatar } from '../ui/avatar';
import { agentTitle } from '../ui/face';
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from '../ui/menu';
import { TabShape, ViewHeader } from '../ViewHeader';
import { BrowserRulesDialog } from './BrowserRules';

/**
 * Navegador embutido. `aba`: tela inteira (trilho Navegador), com as abas no cabeçalho.
 * `painel`: ao lado da conversa, para acompanhar o agente trabalhando.
 */
export function BrowserPane({ modo, chatId, onClose, onOpenChat, aviso }: {
  modo: 'aba' | 'painel';
  /** Painel: quem responde na conversa não tem o navegador (diz como ligar). */
  aviso?: string;
  /** Conversa ao lado (painel): o aviso destaca o agente dela. */
  chatId?: string;
  onClose?: () => void;
  onOpenChat?: (chatId: string) => void;
}) {
  const estado = useBrowser();
  const ativa = estado?.abas.find((a) => a.id === estado.ativa);
  const endereco = useRef<HTMLInputElement>(null);
  const [erro, setErro] = useState<string>();

  // Ctrl+L (na página ou na interface): foco na barra de endereço.
  useEffect(() => window.agentops.onBrowserFocusAddress(() => { endereco.current?.focus(); endereco.current?.select(); }), []);
  // Na interface (foco fora da página): Ctrl+L; na tela do Navegador também Ctrl+T e Ctrl+W, como na página.
  const ativaId = useRef<number | undefined>(undefined);
  ativaId.current = estado?.ativa;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'l') {
        e.preventDefault();
        endereco.current?.focus();
        endereco.current?.select();
      } else if (modo === 'aba' && k === 't') {
        e.preventDefault();
        void window.agentops.browserNewTab().then(() => setTimeout(() => endereco.current?.focus(), 30));
      } else if (modo === 'aba' && k === 'w' && ativaId.current !== undefined) {
        e.preventDefault();
        void window.agentops.browserCloseTab(ativaId.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modo]);

  const acao = (p: Promise<unknown>) => void p.catch((err) => setErro(errMsg(err)));
  const novaAba = () => acao(window.agentops.browserNewTab().then(() => setTimeout(() => endereco.current?.focus(), 30)));

  const usando = (estado?.agentes ?? []).filter((a) => (modo === 'painel' && chatId ? a.chatId === chatId : true));

  return (
    <div className={cn('flex min-h-0 flex-col', modo === 'aba' ? 'h-full' : 'h-full min-w-0 flex-1')}>
      {modo === 'aba' ? (
        <ViewHeader>
          <TabsHeader estado={estado} onNew={novaAba} />
        </ViewHeader>
      ) : (
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border pl-2 pr-1.5">
          <Globe className="size-4 shrink-0 text-text-muted" />
          <TabsStrip estado={estado} onNew={novaAba} />
          {onClose && (
            <button type="button" onClick={onClose} title="Fechar o navegador" aria-label="Fechar o navegador"
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text">
              <X className="size-4" />
            </button>
          )}
        </div>
      )}

      <Toolbar tab={ativa} estado={estado} inputRef={endereco} onError={setErro} />
      {erro && (
        <div className="mx-2 mb-1.5 flex items-center gap-2 rounded-md bg-danger/10 px-3 py-1.5 text-xs text-danger-text">
          <TriangleAlert className="size-3.5 shrink-0" /><span className="min-w-0 flex-1 truncate">{erro}</span>
          <button onClick={() => setErro(undefined)} className="shrink-0 hover:text-text"><X className="size-3.5" /></button>
        </div>
      )}
      {aviso && !usando.length && (
        <p className="mx-2 mb-1.5 flex items-center gap-1.5 rounded-md bg-surface/70 px-2.5 py-1.5 text-xs text-text-muted">
          <Bot className="size-3.5 shrink-0" /><span className="min-w-0">{aviso}</span>
        </p>
      )}
      {usando.map((a) => (
        <AgentBanner key={a.id} uso={a} tab={estado?.abas.find((t) => t.id === a.abaId)} ativa={a.abaId === estado?.ativa}
          onOpenChat={onOpenChat && (modo === 'aba' || a.chatId !== chatId) ? () => onOpenChat(a.chatId) : undefined} />
      ))}
      <Surface tab={ativa} estado={estado} onNavigate={(texto) => acao(window.agentops.browserNavigate(ativa?.id, texto))} />
    </div>
  );
}

// ---------- abas ----------

function TabIcon({ tab, className }: { tab: BrowserTab; className?: string }) {
  const [falhou, setFalhou] = useState(false);
  useEffect(() => setFalhou(false), [tab.favicon]);
  if (tab.carregando) return <span className={cn('size-3.5 shrink-0 animate-spin rounded-full border-[1.5px] border-text-dim border-t-accent-text', className)} />;
  if (tab.favicon && !falhou) return <img src={tab.favicon} alt="" onError={() => setFalhou(true)} className={cn('size-3.5 shrink-0 rounded-[3px] object-contain', className)} />;
  return <Globe className={cn('size-3.5 shrink-0 text-text-muted', className)} />;
}

export const tabTitle = (t: BrowserTab) => t.titulo || (isBlank(t.url) ? 'Nova aba' : hostOf(t.url));

/** Abas no cabeçalho da tela: a ativa encaixa no cartão, como numa janela de navegador. */
function TabsHeader({ estado, onNew }: { estado: BrowserState | null; onNew: () => void }) {
  const usadas = new Set((estado?.agentes ?? []).map((a) => a.abaId));
  return (
    <div className="flex min-w-0 flex-1 items-end gap-0.5 self-stretch overflow-hidden">
      {(estado?.abas ?? []).map((t) => {
        const ativa = t.id === estado?.ativa;
        const conteudo = (
          <span className="group flex h-7 min-w-0 items-center gap-1.5 pl-2 pr-1 text-xs leading-[18px]">
            <TabIcon tab={t} />
            <span className={cn('truncate', ativa ? 'text-text' : 'text-text-muted group-hover:text-text-secondary')}>{tabTitle(t)}</span>
            {usadas.has(t.id) && <Bot className="size-3.5 shrink-0 text-accent-text" aria-label="Um agente está usando esta aba" />}
            <span role="button" tabIndex={0} aria-label="Fechar aba" title="Fechar aba (Ctrl+W)"
              onClick={(e) => { e.stopPropagation(); void window.agentops.browserCloseTab(t.id); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); void window.agentops.browserCloseTab(t.id); } }}
              className={cn('no-drag ml-auto flex size-5 shrink-0 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text', !ativa && 'opacity-0 group-hover:opacity-100')}>
              <X className="size-3" />
            </span>
          </span>
        );
        return ativa ? (
          <TabShape key={t.id} className="w-[200px] min-w-[96px] shrink">{conteudo}</TabShape>
        ) : (
          <button key={t.id} type="button" onClick={() => void window.agentops.browserSelectTab(t.id)} title={t.url}
            className="mb-[3px] w-[180px] min-w-[72px] shrink self-end rounded-md hover:bg-white/[0.04]">
            {conteudo}
          </button>
        );
      })}
      <button type="button" onClick={onNew} title="Nova aba (Ctrl+T)" aria-label="Nova aba"
        className="mb-1 ml-0.5 flex size-7 shrink-0 items-center justify-center self-end rounded-md text-text-muted hover:bg-surface-hover hover:text-text">
        <Plus className="size-4" />
      </button>
    </div>
  );
}

/** Abas compactas (painel ao lado da conversa). */
function TabsStrip({ estado, onNew }: { estado: BrowserState | null; onNew: () => void }) {
  const usadas = new Set((estado?.agentes ?? []).map((a) => a.abaId));
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
      {(estado?.abas ?? []).map((t) => {
        const ativa = t.id === estado?.ativa;
        return (
          <div key={t.id} role="button" tabIndex={0} title={t.url} onClick={() => void window.agentops.browserSelectTab(t.id)}
            onKeyDown={(e) => e.key === 'Enter' && void window.agentops.browserSelectTab(t.id)}
            className={cn('group flex h-7 min-w-[64px] max-w-[170px] shrink-0 items-center gap-1.5 rounded-md pl-2 pr-1 text-xs',
              ativa ? 'bg-surface text-text' : 'text-text-muted hover:bg-white/[0.04] hover:text-text-secondary')}>
            <TabIcon tab={t} />
            <span className="truncate">{tabTitle(t)}</span>
            {usadas.has(t.id) && <Bot className="size-3.5 shrink-0 text-accent-text" />}
            <button type="button" aria-label="Fechar aba" onClick={(e) => { e.stopPropagation(); void window.agentops.browserCloseTab(t.id); }}
              className={cn('ml-auto flex size-5 shrink-0 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text', !ativa && 'opacity-0 group-hover:opacity-100')}>
              <X className="size-3" />
            </button>
          </div>
        );
      })}
      <button type="button" onClick={onNew} title="Nova aba" aria-label="Nova aba"
        className="flex size-7 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text">
        <Plus className="size-4" />
      </button>
    </div>
  );
}

// ---------- barra de endereço ----------

const botao = 'flex size-8 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-hover hover:text-text disabled:pointer-events-none disabled:text-text-dim disabled:opacity-50';

function Toolbar({ tab, estado, inputRef, onError }: {
  tab?: BrowserTab; estado: BrowserState | null; inputRef: React.RefObject<HTMLInputElement | null>; onError: (e: string) => void;
}) {
  const url = tab && !isBlank(tab.url) ? tab.url : '';
  const [texto, setTexto] = useState(url);
  const [editando, setEditando] = useState(false);
  useEffect(() => { if (!editando) setTexto(url); }, [url, editando, tab?.id]);
  const favorito = !!url && !!estado?.favoritos.some((f) => f.url === url);
  const [regrasAbertas, setRegrasAbertas] = useState(false);
  const seguro = url.startsWith('https://');
  const go = (acao: 'voltar' | 'avancar' | 'recarregar' | 'parar') => void window.agentops.browserGo(tab?.id, acao).catch((e) => onError(errMsg(e)));

  const enviar = async () => {
    const t = texto.trim();
    if (!t) return;
    try {
      await window.agentops.browserNavigate(tab?.id, t);
      setEditando(false);
      inputRef.current?.blur();
      void window.agentops.browserFocus();
    } catch (e) {
      onError(errMsg(e));
    }
  };

  return (
    <div className="relative flex h-11 shrink-0 items-center gap-0.5 px-1.5">
      <button className={botao} disabled={!tab?.podeVoltar} onClick={() => go('voltar')} title="Voltar" aria-label="Voltar"><ArrowLeft className="size-[18px]" /></button>
      <button className={botao} disabled={!tab?.podeAvancar} onClick={() => go('avancar')} title="Avançar" aria-label="Avançar"><ArrowRight className="size-[18px]" /></button>
      {tab?.carregando
        ? <button className={botao} onClick={() => go('parar')} title="Parar" aria-label="Parar"><Square className="size-3.5 fill-current" /></button>
        : <button className={botao} disabled={!url && !tab?.erro} onClick={() => go('recarregar')} title="Recarregar (F5)" aria-label="Recarregar"><RotateCw className="size-[17px]" /></button>}
      <form className="mx-1 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-surface pl-3 pr-1 focus-within:ring-1 focus-within:ring-border-strong"
        onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        {seguro && !editando ? <Lock className="size-3.5 shrink-0 text-text-muted" /> : <Globe className="size-3.5 shrink-0 text-text-muted" />}
        <input
          ref={inputRef}
          value={texto}
          onChange={(e) => { setTexto(e.target.value); setEditando(true); }}
          onFocus={(e) => { setEditando(true); e.currentTarget.select(); }}
          onBlur={() => setEditando(false)}
          onKeyDown={(e) => { if (e.key === 'Escape') { setTexto(url); setEditando(false); e.currentTarget.blur(); } }}
          placeholder="Digite um endereço ou pesquise"
          spellCheck={false}
          aria-label="Endereço"
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-text-muted"
        />
        {url && (
          <button type="button" title={favorito ? 'Tirar dos favoritos' : 'Adicionar aos favoritos'} aria-pressed={favorito}
            onClick={() => void (favorito ? window.agentops.browserRemoveFavorite(url) : window.agentops.browserAddFavorite(url, tab?.titulo || hostOf(url))).catch((e) => onError(errMsg(e)))}
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text">
            <Star className={cn('size-3.5', favorito && 'fill-warning text-warning')} />
          </button>
        )}
      </form>
      <MenuRoot>
        <MenuTrigger asChild>
          <button className={botao} title="Mais opções" aria-label="Mais opções do navegador"><MoreHorizontal className="size-[18px]" /></button>
        </MenuTrigger>
        <MenuContent align="end" className="w-[310px]">
          <MenuItem icon={<Eye />} checked={estado?.seguir ?? true} onSelect={() => void window.agentops.browserSetFollow(!(estado?.seguir ?? true))}>Mostrar a aba que o agente usa</MenuItem>
          <MenuItem icon={<ShieldCheck />} onSelect={() => setRegrasAbertas(true)}>Regras dos agentes...</MenuItem>
          <MenuSeparator />
          <MenuItem icon={<ExternalLink />} onSelect={() => void window.agentops.browserOpenExternal(tab?.id)}>Abrir no navegador do sistema</MenuItem>
          <MenuItem icon={<Code2 />} hint="Ctrl+Shift+I" onSelect={() => void window.agentops.browserDevTools(tab?.id)}>Inspecionar a página</MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={() => {
            if (!confirm('Sair de todos os sites no navegador do AgentOps?\n\nApaga cookies, logins guardados e o cache deste navegador (o do sistema não muda). Os agentes vão precisar que você entre de novo nos sites.')) return;
            void window.agentops.browserClearData().catch((e) => onError(errMsg(e)));
          }}>Limpar dados de navegação</MenuItem>
        </MenuContent>
      </MenuRoot>
      {tab?.carregando && <span aria-hidden className="browser-progress absolute inset-x-2 bottom-0 h-[2px] overflow-hidden rounded-full" />}
      <BrowserRulesDialog open={regrasAbertas} onOpenChange={setRegrasAbertas} regras={estado?.regras} urlAtual={url} />
    </div>
  );
}

// ---------- agente usando ----------

function AgentBanner({ uso, tab, ativa, onOpenChat }: { uso: BrowserAgentUse; tab?: BrowserTab; ativa: boolean; onOpenChat?: () => void }) {
  return (
    <div className="mx-2 mb-1.5 flex min-w-0 items-center gap-2 rounded-lg border border-accent/30 bg-accent/10 py-1 pl-1.5 pr-1 text-xs">
      <Avatar name={uso.agente} size={22} live />
      <span className="min-w-0 flex-1 truncate">
        <strong className="font-medium text-text">{agentTitle(uso.agente)}</strong>
        <span className="text-text-secondary"> {uso.acao ? `· ${uso.acao}` : 'pode usar o navegador neste turno'}</span>
        {uso.detalhe && <span className="text-text-muted"> {uso.detalhe}</span>}
        {tab && !ativa && <span className="text-text-muted"> (aba {tabTitle(tab)})</span>}
        {uso.leitura && <span className="text-text-muted"> · só leitura</span>}
      </span>
      {tab && !ativa && <button type="button" onClick={() => void window.agentops.browserSelectTab(tab.id)} className="shrink-0 rounded-md px-1.5 py-0.5 text-text-secondary hover:bg-white/[0.06] hover:text-text">Ver aba</button>}
      {onOpenChat && <button type="button" onClick={onOpenChat} className="shrink-0 rounded-md px-1.5 py-0.5 text-text-secondary hover:bg-white/[0.06] hover:text-text">Conversa</button>}
      <button type="button" onClick={() => void window.agentops.browserRevoke(uso.id)} title="Recusa as próximas ações deste agente no navegador até o turno acabar"
        className="shrink-0 rounded-md px-1.5 py-0.5 text-danger-text hover:bg-danger/10">Parar</button>
    </div>
  );
}

// ---------- área da página ----------

/** Só uma área manda na posição da página por vez (a montada por último). */
let donoDaArea = 0;

/**
 * Lugar da página: a view nativa do processo principal fica exatamente por cima desta div. Menus e diálogos
 * da interface que passam por cima tiram a página e deixam uma foto dela no lugar.
 */
function Surface({ tab, estado, onNavigate }: { tab?: BrowserTab; estado: BrowserState | null; onNavigate: (texto: string) => void }) {
  const area = useRef<HTMLDivElement>(null);
  const [foto, setFoto] = useState<string | null>(null);
  const meu = useRef(0);

  // Posição: medida a cada mudança de tamanho, de janela, e conferida de tempos em tempos (a lateral pode mudar sem redimensionar).
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const id = (meu.current = ++donoDaArea);
    let ultimo = '';
    const medir = () => {
      if (donoDaArea !== id) return;
      const r = el.getBoundingClientRect();
      const visivel = r.width > 2 && r.height > 2 && el.offsetParent !== null;
      const b = visivel ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
      const chave = JSON.stringify(b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) });
      if (chave === ultimo) return;
      ultimo = chave;
      void window.agentops.browserLayout(b);
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    window.addEventListener('resize', medir);
    const t = setInterval(medir, 300);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', medir);
      clearInterval(t);
      if (donoDaArea === id) void window.agentops.browserLayout(null);
    };
  }, []);

  // Menus, diálogos e a paleta de comandos (portais no body) por cima da área: troca a página pela foto.
  const cobrir = useCallback((on: boolean) => {
    if (donoDaArea !== meu.current) return;
    void window.agentops.browserCover(on).then((f) => setFoto(on ? f : null)).catch(() => {});
  }, []);
  useEffect(() => {
    let coberto = false;
    const confere = () => {
      const el = area.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const algo = Array.from(document.body.children).some((c) => {
        if (c.id === 'root' || c.tagName === 'SCRIPT' || c.tagName === 'STYLE' || c.tagName === 'TEMPLATE') return false;
        const parts = [c, ...Array.from(c.querySelectorAll('[role="dialog"],[role="menu"],[data-radix-popper-content-wrapper]'))];
        return parts.some((p) => {
          const b = p.getBoundingClientRect();
          return b.width > 0 && b.height > 0 && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
        });
      });
      if (algo !== coberto) {
        coberto = algo;
        cobrir(algo);
      }
    };
    const mo = new MutationObserver(() => requestAnimationFrame(confere));
    mo.observe(document.body, { childList: true });
    confere();
    return () => {
      mo.disconnect();
      if (coberto) cobrir(false);
    };
  }, [cobrir]);

  const branca = !tab || (isBlank(tab.url) && !tab.carregando && !tab.erro);
  return (
    <div ref={area} className="relative mx-1.5 mb-1.5 min-h-0 flex-1 overflow-hidden rounded-lg bg-canvas">
      {foto && <img src={foto} alt="" className="pointer-events-none absolute inset-0 size-full object-cover object-left-top" />}
      {!foto && tab?.erro && <ErrorPage tab={tab} />}
      {!foto && branca && <StartPage estado={estado} onNavigate={onNavigate} />}
    </div>
  );
}

function StartPage({ estado, onNavigate }: { estado: BrowserState | null; onNavigate: (texto: string) => void }) {
  const [texto, setTexto] = useState('');
  const favoritos = estado?.favoritos ?? [];
  return (
    <div className="flex size-full flex-col items-center overflow-y-auto px-6 pb-10 pt-[12vh]">
      <div className="fade-up flex w-full max-w-[560px] flex-col items-center text-center">
        <div className="mb-4 flex size-14 items-center justify-center rounded-[18px] bg-surface text-text-muted"><Globe className="size-6" /></div>
        <h2 className="text-xl font-semibold">Navegador do AgentOps</h2>
        <p className="mt-1.5 max-w-[460px] text-sm text-text-muted">
          Entre aqui nos sites que os agentes vão usar (Zendesk, Jira, o painel do sistema). O login fica guardado neste computador,
          separado do seu navegador, e os agentes com o navegador ligado usam estas abas.
        </p>
        <form className="mt-6 flex h-10 w-full items-center gap-2 rounded-full bg-surface pl-4 pr-1.5 focus-within:ring-1 focus-within:ring-border-strong"
          onSubmit={(e) => { e.preventDefault(); if (texto.trim()) onNavigate(texto); }}>
          <Globe className="size-4 shrink-0 text-text-muted" />
          <input value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus placeholder="empresa.zendesk.com" spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-muted" />
          <button type="submit" disabled={!texto.trim()} className="h-7 shrink-0 rounded-full bg-light px-3 text-xs font-semibold text-light-fg disabled:opacity-40">Abrir</button>
        </form>
        {favoritos.length > 0 && (
          <div className="mt-8 grid w-full grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
            {favoritos.map((f) => (
              <div key={f.url} className="group relative">
                <button type="button" onClick={() => onNavigate(f.url)} title={f.url}
                  className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-surface/60 p-2.5 text-left hover:bg-surface-hover">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white/[0.06] text-sm font-semibold uppercase text-text-secondary">{hostOf(f.url).slice(0, 1)}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-text">{f.titulo}</span>
                    <span className="block truncate text-xs text-text-muted">{hostOf(f.url)}</span>
                  </span>
                </button>
                <button type="button" aria-label="Tirar dos favoritos" title="Tirar dos favoritos" onClick={() => void window.agentops.browserRemoveFavorite(f.url)}
                  className="absolute right-1 top-1 hidden size-5 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text group-hover:flex">
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {!favoritos.length && <p className="mt-6 text-xs text-text-dim">Dica: a estrela na barra de endereço guarda o site aqui.</p>}
      </div>
    </div>
  );
}

function ErrorPage({ tab }: { tab: BrowserTab }) {
  return (
    <div className="flex size-full items-center justify-center p-8">
      <div className="fade-up flex max-w-md flex-col items-center text-center">
        <div className="mb-4 flex size-14 items-center justify-center rounded-[18px] bg-surface text-warning"><TriangleAlert className="size-6" /></div>
        <h2 className="text-lg font-semibold">Não deu para abrir a página</h2>
        <p className="selectable mt-1.5 text-sm text-text-muted [overflow-wrap:anywhere]">{tab.erro}</p>
        {tab.falhou && <p className="selectable mt-1 font-mono text-xs text-text-dim [overflow-wrap:anywhere]">{tab.falhou}</p>}
        <div className="mt-5 flex gap-2">
          <Pill onClick={() => void window.agentops.browserGo(tab.id, 'recarregar')}><RotateCw /> Tentar de novo</Pill>
        </div>
      </div>
    </div>
  );
}

function Pill({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-9 items-center gap-1.5 rounded-full bg-light px-4 text-sm font-semibold text-light-fg hover:bg-white [&_svg]:size-4">
      {children}
    </button>
  );
}
