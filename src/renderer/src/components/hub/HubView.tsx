import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, ArrowUpCircle, ArrowUpRight, Bot, Check, ChevronDown, Copy, CornerDownRight, Download, FileCode2, FileText, Flame, FolderGit2, History, Loader2, MessageSquare,
  MoreHorizontal, Package, RefreshCw, Search, Server, Sparkles, Star, Store, Terminal, Trash2, Upload, Users, X,
} from 'lucide-react';
import type {
  Config, HubAgentDetail, HubComment, HubEngine, HubFile, HubHighlights, HubInstallItem, HubInstallResult, HubItemDetail, HubItemSummary, HubOrdem,
  HubProduct, HubSkillDetail, HubTipo,
} from '../../../../shared/api';
import { HUB_LIMITES, HUB_ORDEM_LABEL, HUB_RECURSO_LABEL, badgesOf, isScript, tipoOfId } from '../../../../shared/hub';
import { cn, errMsg } from '@/lib/utils';
import { HUB_TXT, plural, since, useHub } from '@/lib/hub';
import { folderLabel, samePath, useFolders } from '@/lib/folders';
import { HeaderTab, ViewHeader } from '../ViewHeader';
import { PillButton } from '../EmptyState';
import { Alert } from '../logs/LogsView';
import { fmtNum } from '../logs/charts';
import { Markdown } from '../Markdown';
import { Dialog } from '../ui/dialog';
import { Button } from '../ui/button';
import { Textarea } from '../ui/input';
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from '../ui/menu';
import { AgentFace } from '../ui/face';
import { ENGINE_LABEL } from '../EngineDot';
import { FolderSelect } from '../FolderSelect';
import {
  Badge, CardSkeleton, FaceShelf, InstallChip, ItemAvatar, ItemCard, LookShelf, PersonAvatar, ProductAvatar, ShelfTitle, SkillGlyph, StarInput, Stars, skillLook,
} from './parts';

export interface HubNav {
  /**
   * Vai para outra tela do hub ('inicio', 'meus', 'p:<produto>', 'a:<id>'). `tipo` troca de hub (agentes ou skills);
   * um item ('a:') abre sempre no hub do tipo dele.
   */
  go: (hubKey: string, tipo?: HubTipo) => void;
  /** Janela de publicar (item e pasta de produto já escolhidos, se vierem). */
  publish: (o?: { arquivo?: string; produto?: string }) => void;
  newProduct: () => void;
  /** Janela do servidor do hub (endereço e token). */
  server: () => void;
  /** Depois de instalar: relê a configuração e as pastas. */
  installed: () => Promise<void>;
  /** Abre o que foi instalado: a conversa com o agente ou o editor da skill. */
  openItem: (tipo: HubTipo, nome: string, pasta: string) => void;
}

export function HubScreen({ tipo, hubKey, config, nav }: { tipo: HubTipo; hubKey: string; config: Config | null; nav: HubNav }) {
  const hub = useHub();
  if (!hub.status) return <Loading />;
  if (!hub.status.ok) return <HubOffline tipo={tipo} nav={nav} />;
  if (hubKey === 'meus') return <HubMine tipo={tipo} config={config} nav={nav} />;
  if (hubKey.startsWith('p:')) return <HubProductScreen key={hubKey} tipo={tipo} id={hubKey.slice(2)} nav={nav} />;
  if (hubKey.startsWith('a:')) return <HubItemScreen key={hubKey} id={hubKey.slice(2)} config={config} nav={nav} />;
  return <HubHome tipo={tipo} nav={nav} />;
}

// ---------- peças da tela ----------

/**
 * Estado que sobrevive à tela montada de novo (F5, voltar e avançar): a aba aberta e o rascunho do comentário.
 * Fica na sessionStorage, como o rascunho do chat; vazio ou igual ao inicial, sai de lá.
 */
function useSessionState<T extends string>(chave: string, inicial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (sessionStorage.getItem(chave) as T | null) ?? inicial);
  const set = useCallback((x: T) => {
    setV(x);
    if (x && x !== inicial) sessionStorage.setItem(chave, x); else sessionStorage.removeItem(chave);
  }, [chave, inicial]);
  return [v, set];
}

function Loading() {
  return (
    <div className="flex h-full flex-col">
      <ViewHeader>{null}</ViewHeader>
      <div className="flex flex-1 items-center justify-center"><Loader2 className="size-5 animate-spin text-text-muted" /></div>
    </div>
  );
}

function HubHeader({ icon, title, sub, children, nav }: { icon: ReactNode; title: string; sub?: string; children?: ReactNode; nav: HubNav }) {
  const hub = useHub();
  const st = hub.status;
  const onde = !st?.configurado ? 'nenhum hub' : !st.ok ? 'sem conexão' : st.local ? 'hub local' : 'hub do time';
  return (
    <ViewHeader>
      <HeaderTab icon={icon} title={title} sub={sub} />
      <div className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        <button onClick={nav.server} title={st?.ok ? `Conectado a ${st.url}. Clique para trocar o servidor` : st?.erro ?? 'Conectar a um hub'}
          className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
          <span className={cn('size-1.5 rounded-full', st?.ok ? 'bg-success' : st?.configurado ? 'bg-danger' : 'bg-text-dim')} />
          {onde}
        </button>
        {children}
      </div>
    </ViewHeader>
  );
}

function PublishPill({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} className="flex h-7 items-center gap-1.5 rounded-full bg-light px-3 text-xs font-semibold text-light-fg hover:bg-white">
      <Upload className="size-3.5" /> {label}
    </button>
  );
}

function Body({ children, width = 'max-w-[980px]' }: { children: ReactNode; width?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn('mx-auto flex flex-col gap-7 px-6 pb-16 pt-4', width)}>{children}</div>
    </div>
  );
}

function SearchBox({ value, onChange, placeholder, big, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; big?: boolean; autoFocus?: boolean }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2 rounded-full border border-border-strong bg-black/20 focus-within:border-text-muted/50',
      big ? 'h-11 pl-4 pr-2' : 'h-8 pl-3 pr-1.5')}>
      <Search className={cn('shrink-0 text-text-muted', big ? 'size-[18px]' : 'size-4')} />
      <input value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onChange('')} autoFocus={autoFocus}
        placeholder={placeholder} className={cn('h-full min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-text-dim', big ? 'text-md' : 'text-sm')} />
      {value && <button onClick={() => onChange('')} className="flex size-6 items-center justify-center rounded-full text-text-muted hover:text-text"><X className="size-3.5" /></button>}
    </div>
  );
}

function useDebounced<T>(v: T, ms = 250): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

function Grid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 }) {
  return <div className={cn('grid gap-3', cols === 3 ? 'grid-cols-[repeat(auto-fill,minmax(270px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(340px,1fr))]')}>{children}</div>;
}

const productOf = (produtos: HubProduct[], id: string) => produtos.find((p) => p.id === id);

// ---------- vitrine ----------

const HERO: Record<HubTipo, { h1: string; texto: string; busca: string; fundo: string; vazio: string; semAchado: string }> = {
  agente: {
    h1: 'Agentes do time, prontos para instalar',
    texto: 'Cada produto tem a sua pasta. Publique os agentes que funcionam para você, avalie e comente os dos colegas e instale com um clique numa pasta sua.',
    busca: 'Buscar por nome, skill, tag ou autor',
    fundo: 'radial-gradient(90% 120% at 100% 0%, color-mix(in srgb, var(--accent) 24%, transparent), transparent 60%), radial-gradient(60% 90% at 0% 100%, color-mix(in srgb, #17b3a3 10%, transparent), transparent 70%), var(--surface)',
    vazio: 'Publique o primeiro agente: ele vai com as skills que usa, e quem instalar recebe os arquivos numa pasta própria.',
    semAchado: 'Tente o nome de uma skill, um produto ou quem publicou.',
  },
  skill: {
    h1: 'Skills do time, prontas para os seus agentes',
    texto: 'Procedimentos, modelos e scripts que deram certo, separados por produto. Instale numa pasta sua e ponha o nome da skill no agente que deve usá-la.',
    busca: 'Buscar por nome, descrição, tag ou autor',
    fundo: 'radial-gradient(90% 120% at 100% 0%, color-mix(in srgb, #9a55ef 24%, transparent), transparent 60%), radial-gradient(60% 90% at 0% 100%, color-mix(in srgb, #efb428 9%, transparent), transparent 70%), var(--surface)',
    vazio: 'Publique a primeira skill: a pasta dela vai inteira, com os arquivos de apoio, e quem instalar passa a usá-la nos próprios agentes.',
    semAchado: 'Tente outra palavra, um produto ou quem publicou.',
  },
};

function HubHome({ tipo, nav }: { tipo: HubTipo; nav: HubNav }) {
  const hub = useHub();
  const T = HUB_TXT[tipo];
  const H = HERO[tipo];
  const [dest, setDest] = useState<HubHighlights | null>(null);
  const [erro, setErro] = useState<string>();
  const [q, setQ] = useState('');
  const termo = useDebounced(q.trim());
  const [achados, setAchados] = useState<HubItemSummary[] | null>(null);

  useEffect(() => {
    window.agentops.hubHighlights(tipo).then((d) => { setDest(d); setErro(undefined); }, (e) => setErro(errMsg(e)));
  }, [tipo]);
  useEffect(() => {
    if (!termo) { setAchados(null); return; }
    let vivo = true;
    setAchados(null);
    window.agentops.hubItems(tipo, { q: termo, ordem: 'em-alta' }).then((l) => { if (vivo) setAchados(l); }, (e) => vivo && setErro(errMsg(e)));
    return () => { vivo = false; };
  }, [tipo, termo]);

  const total = (tipo === 'skill' ? hub.status?.saude?.skills : hub.status?.saude?.agentes) ?? 0;
  const instalacoes = hub.produtos.reduce((s, p) => s + p.por[tipo].instalacoes, 0);
  const atualizacoes = hub.atualizacoes.filter((i) => i.tipo === tipo);
  // Desfile do topo: os em alta e os que acabaram de chegar (rostos dos agentes, ladrilhos das skills).
  const desfile = useMemo(() => {
    const vistos = new Set<string>();
    return [...(dest?.emAlta ?? []), ...(dest?.recentes ?? []), ...(dest?.melhores ?? [])].filter((a) => !vistos.has(a.id) && !!vistos.add(a.id)).slice(0, 7);
  }, [dest]);
  // Prateleiras sem repetir: num hub pequeno, os em alta também são os mais bem avaliados e os mais novos.
  const prateleiras = useMemo(() => {
    if (!dest) return null;
    const vistos = new Set<string>();
    const pega = (l: HubItemSummary[], n: number) => l.filter((a) => !vistos.has(a.id)).slice(0, n).map((a) => { vistos.add(a.id); return a; });
    return { emAlta: pega(dest.emAlta, 3), melhores: pega(dest.melhores.filter((a) => a.votos > 0), 3), recentes: pega(dest.recentes, 6) };
  }, [dest]);
  const abrir = (a: HubItemSummary) => nav.go(`a:${a.id}`);

  return (
    <div className="flex h-full flex-col">
      <HubHeader icon={<Store className="size-3.5 text-text-muted" />} title={T.titulo} sub="Vitrine" nav={nav}>
        <PublishPill onClick={() => nav.publish()} label={T.publicar} />
      </HubHeader>
      <Body>
        <section className="relative overflow-hidden rounded-[18px] border border-border-strong px-7 py-7" style={{ background: H.fundo }}>
          <div className="relative z-[1] flex items-end gap-6">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium uppercase tracking-[0.08em] text-accent-text">{T.titulo}</p>
              <h1 className="mt-1.5 text-[26px] font-semibold leading-8 tracking-tight">{H.h1}</h1>
              <p className="mt-1.5 max-w-[520px] text-sm text-text-muted">{H.texto}</p>
              <div className="mt-5 max-w-[560px]"><SearchBox big value={q} onChange={setQ} placeholder={H.busca} /></div>
              <div className="mt-3 flex items-center gap-4 text-xs text-text-muted">
                <span><strong className="font-semibold tabular-nums text-text">{fmtNum(total)}</strong> {total === 1 ? T.um : T.varios}</span>
                <span><strong className="font-semibold tabular-nums text-text">{hub.produtos.length}</strong> pastas de produto</span>
                <span><strong className="font-semibold tabular-nums text-text">{fmtNum(instalacoes)}</strong> instalações</span>
              </div>
            </div>
            {desfile.length > 0 && (
              <div className="hidden shrink-0 items-end lg:flex" aria-hidden>
                {desfile.map((a, i) => (
                  <span key={a.id} className="-ml-3 first:ml-0"
                    style={{ transform: `translateY(${[0, -10, -2, -14, -4, -9, 0][i] ?? 0}px)${a.tipo === 'skill' ? ` rotate(${[-7, 5, -3, 8, -5, 3, 0][i] ?? 0}deg)` : ''}`, zIndex: 10 - i }}>
                    {a.tipo === 'skill'
                      ? <SkillGlyph nome={a.nome} size={i % 2 ? 46 : 54} className="shadow-lg shadow-black/30" />
                      : <AgentFace name={a.nome} rosto={a.rosto} cor={a.cor} humor={a.humor} size={i % 2 ? 50 : 58} follow />}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {erro && <Alert>{erro}</Alert>}

        {atualizacoes.length > 0 && !termo && (
          <button onClick={() => nav.go('meus')}
            className="fade-up flex items-center gap-3 rounded-[14px] border border-accent/25 bg-accent/10 px-4 py-3 text-left transition-colors hover:bg-accent/15">
            <ArrowUpCircle className="size-5 shrink-0 text-accent-text" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">
                {atualizacoes.length === 1
                  ? `${tipo === 'skill' ? 'Uma skill que você instalou tem' : 'Um agente que você instalou tem'} versão nova`
                  : `${atualizacoes.length} ${T.varios} que você instalou têm versão nova`}
              </span>
              <span className="block truncate text-xs text-text-muted">{atualizacoes.map((i) => i.nome).join(', ')}</span>
            </span>
            <span className="text-xs font-medium text-accent-text">Ver e atualizar</span>
          </button>
        )}

        {termo ? (
          <section className="flex flex-col gap-3">
            <ShelfTitle icon={<Search />}>{achados ? `${plural(achados.length, 'resultado', 'resultados')} para "${termo}"` : `Buscando "${termo}"...`}</ShelfTitle>
            {!achados ? <Grid>{[0, 1, 2].map((i) => <CardSkeleton key={i} />)}</Grid> : !achados.length ? (
              <div className="rounded-[14px] border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">Nada com "{termo}". {H.semAchado}</div>
            ) : <Grid>{achados.map((a) => <ItemCard key={a.id} a={a} onClick={() => abrir(a)} produto={productOf(hub.produtos, a.produto)} />)}</Grid>}
          </section>
        ) : !dest ? (
          <Grid>{[0, 1, 2].map((i) => <CardSkeleton key={i} />)}</Grid>
        ) : !dest.recentes.length ? (
          <section className="flex flex-col items-center gap-3 rounded-[18px] border border-dashed border-border-strong px-6 py-12 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-surface text-text-muted">{tipo === 'skill' ? <Sparkles className="size-6" /> : <Package className="size-6" />}</span>
            <div>
              <p className="text-md font-semibold">{tipo === 'skill' ? 'Nenhuma skill no hub ainda' : 'O hub ainda está vazio'}</p>
              <p className="mt-1 max-w-sm text-sm text-text-muted">{H.vazio}</p>
            </div>
            <PillButton onClick={() => nav.publish()}><Upload /> Publicar {T.primeiro}</PillButton>
          </section>
        ) : (
          <>
            {([
              ['emAlta', <Flame key="i" />, 'Em alta esta semana'],
              ['melhores', <Star key="i" />, T.melhores],
              ['recentes', <Sparkles key="i" />, 'Chegaram agora'],
            ] as const).map(([k, icone, titulo]) => prateleiras && prateleiras[k].length > 0 && (
              <section key={k} className="flex flex-col gap-3">
                <ShelfTitle icon={icone}>{titulo}</ShelfTitle>
                <Grid>{prateleiras[k].map((a) => <ItemCard key={a.id} a={a} onClick={() => abrir(a)} produto={productOf(hub.produtos, a.produto)} />)}</Grid>
              </section>
            ))}
          </>
        )}

        {!termo && (
          <section className="flex flex-col gap-3">
            <ShelfTitle icon={<FolderGit2 />} action={<button onClick={nav.newProduct} className="text-xs text-text-muted hover:text-text">Nova pasta de produto</button>}>Pastas dos produtos</ShelfTitle>
            <Grid>{hub.produtos.map((p) => <ProductCard key={p.id} p={p} tipo={tipo} onClick={() => nav.go(`p:${p.id}`)} />)}</Grid>
          </section>
        )}
      </Body>
    </div>
  );
}

function ProductCard({ p, tipo, onClick }: { p: HubProduct; tipo: HubTipo; onClick: () => void }) {
  const T = HUB_TXT[tipo];
  const c = p.por[tipo];
  return (
    <button onClick={onClick} className="group flex min-w-0 flex-col gap-3 rounded-[14px] border border-border bg-surface p-4 text-left transition-colors hover:bg-surface-hover">
      <span className="flex items-center gap-3">
        <ProductAvatar id={p.id} nome={p.nome} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-md font-semibold">{p.nome}</span>
          <span className="block text-xs text-text-muted">{c.itens ? plural(c.itens, T.um, T.varios) : T.nenhumAinda}</span>
        </span>
      </span>
      {p.descricao && <span className="line-clamp-2 text-xs leading-4 text-text-muted">{p.descricao}</span>}
      <span className="mt-auto flex h-7 items-center justify-between gap-2">
        <LookShelf tipo={tipo} looks={c.destaque} vazio={<span className="text-xs text-text-dim">Seja o primeiro a publicar aqui</span>} />
        {c.instalacoes > 0 && <span className="flex items-center gap-1 text-xs tabular-nums text-text-muted"><Download className="size-3.5" />{fmtNum(c.instalacoes)}</span>}
      </span>
    </button>
  );
}

// ---------- pasta de um produto ----------

function HubProductScreen({ tipo, id, nav }: { tipo: HubTipo; id: string; nav: HubNav }) {
  const hub = useHub();
  const T = HUB_TXT[tipo];
  const produto = productOf(hub.produtos, id);
  const outro: HubTipo = tipo === 'skill' ? 'agente' : 'skill';
  const nOutro = produto?.por[outro].itens ?? 0;
  const [ordem, setOrdem] = useState<HubOrdem>('em-alta');
  const [motor, setMotor] = useState<HubEngine>();
  const [q, setQ] = useState('');
  const termo = useDebounced(q.trim());
  const [lista, setLista] = useState<HubItemSummary[] | null>(null);
  const [erro, setErro] = useState<string>();
  const filtroMotor = tipo === 'agente' ? motor : undefined;
  useEffect(() => {
    let vivo = true;
    window.agentops.hubItems(tipo, { produto: id, ordem, ...(filtroMotor ? { motor: filtroMotor } : {}), ...(termo ? { q: termo } : {}) })
      .then((l) => { if (vivo) { setLista(l); setErro(undefined); } }, (e) => vivo && setErro(errMsg(e)));
    return () => { vivo = false; };
  }, [tipo, id, ordem, filtroMotor, termo]);
  const notas = (lista ?? []).filter((a) => a.votos);
  const media = notas.length ? notas.reduce((s, a) => s + a.nota * a.votos, 0) / notas.reduce((s, a) => s + a.votos, 0) : 0;

  return (
    <div className="flex h-full flex-col">
      <HubHeader icon={<FolderGit2 className="size-3.5 text-text-muted" />} title={produto?.nome ?? id} sub={T.titulo} nav={nav}>
        <PublishPill onClick={() => nav.publish({ produto: id })} label="Publicar nesta pasta" />
      </HubHeader>
      <Body>
        <section className="flex items-center gap-4">
          <ProductAvatar id={id} nome={produto?.nome ?? id} size={56} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold">{produto?.nome ?? id}</h1>
            {produto?.descricao && <p className="mt-0.5 text-sm text-text-muted">{produto.descricao}</p>}
            {nOutro > 0 && (
              <button onClick={() => nav.go(`p:${id}`, outro)} className="mt-1 inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
                Também nesta pasta: {plural(nOutro, HUB_TXT[outro].um, HUB_TXT[outro].varios)} <ArrowUpRight className="size-3" />
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-5 text-right">
            <Metric valor={fmtNum(produto?.por[tipo].itens ?? 0)} rotulo={T.varios} />
            <Metric valor={fmtNum(produto?.por[tipo].instalacoes ?? 0)} rotulo="instalações" />
            {media > 0 && <Metric valor={media.toFixed(1).replace('.', ',')} rotulo="nota média" icon={<Star className="size-3.5 fill-warning text-warning" />} />}
          </div>
        </section>

        <div className="flex items-center gap-2">
          <div className="w-[300px]"><SearchBox value={q} onChange={setQ} placeholder={`Buscar em ${produto?.nome ?? 'nesta pasta'}`} /></div>
          {tipo === 'agente' && (
            <Segmented value={motor ?? 'todos'} onChange={(v) => setMotor(v === 'todos' ? undefined : (v as HubEngine))}
              options={[['todos', 'Todos'], ['claude', 'Claude Code'], ['codex', 'Codex']]} />
          )}
          <MenuRoot>
            <MenuTrigger asChild>
              <button className="ml-auto flex h-8 items-center gap-1.5 rounded-full px-3 text-sm text-text-muted hover:bg-surface-hover hover:text-text data-[state=open]:text-text">
                {HUB_ORDEM_LABEL[ordem]} <ChevronDown className="size-3.5" />
              </button>
            </MenuTrigger>
            <MenuContent align="end">
              {(Object.keys(HUB_ORDEM_LABEL) as HubOrdem[]).map((o) => <MenuItem key={o} checked={o === ordem} onSelect={() => setOrdem(o)}>{HUB_ORDEM_LABEL[o]}</MenuItem>)}
            </MenuContent>
          </MenuRoot>
        </div>

        {erro && <Alert>{erro}</Alert>}
        {!lista ? <Grid cols={2}>{[0, 1, 2, 3].map((i) => <CardSkeleton key={i} />)}</Grid> : !lista.length ? (
          <div className="flex flex-col items-center gap-3 rounded-[18px] border border-dashed border-border-strong px-6 py-12 text-center">
            <ProductAvatar id={id} nome={produto?.nome ?? id} size={44} />
            <p className="text-sm text-text-muted">{termo || filtroMotor ? `${T.nenhum} com esse filtro.` : `${T.nenhum} nesta pasta ainda.`}</p>
            {!termo && !filtroMotor && <PillButton onClick={() => nav.publish({ produto: id })}><Upload /> Publicar {tipo === 'skill' ? 'a primeira' : 'o primeiro'}</PillButton>}
          </div>
        ) : <Grid cols={2}>{lista.map((a) => <ItemCard key={a.id} a={a} onClick={() => nav.go(`a:${a.id}`)} />)}</Grid>}
      </Body>
    </div>
  );
}

function Metric({ valor, rotulo, icon }: { valor: string; rotulo: string; icon?: ReactNode }) {
  return (
    <span className="flex flex-col items-end">
      <span className="flex items-center gap-1 text-lg font-semibold tabular-nums">{icon}{valor}</span>
      <span className="text-xs text-text-muted">{rotulo}</span>
    </span>
  );
}

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex h-8 items-center rounded-full bg-surface p-0.5">
      {options.map(([v, rotulo]) => (
        <button key={v} onClick={() => onChange(v)}
          className={cn('h-7 rounded-full px-3 text-xs font-medium transition-colors', v === value ? 'bg-surface-hover text-text shadow-sm' : 'text-text-muted hover:text-text')}>
          {rotulo}
        </button>
      ))}
    </div>
  );
}

// ---------- um agente ou uma skill ----------

type Aba = 'sobre' | 'arquivos' | 'versoes' | 'avaliacoes';

function HubItemScreen({ id, config, nav }: { id: string; config: Config | null; nav: HubNav }) {
  const hub = useHub();
  const { folders, projects } = useFolders();
  const tipo = tipoOfId(id);
  const T = HUB_TXT[tipo];
  const icone = tipo === 'skill' ? <Sparkles className="size-3.5 text-text-muted" /> : <Bot className="size-3.5 text-text-muted" />;
  const [d, setD] = useState<HubItemDetail | null>(null);
  const [erro, setErro] = useState<string>();
  const [comentarios, setComentarios] = useState<HubComment[]>([]);
  const [aba, setAba] = useSessionState<Aba>(`agentops:hub-aba:${id}`, 'sobre');
  const [instalar, setInstalar] = useState<{ versao: number; pasta?: string } | null>(null);
  const [remover, setRemover] = useState(false);

  const carregar = async () => {
    try {
      const [a, c] = await Promise.all([window.agentops.hubItem(id), window.agentops.hubComments(id)]);
      setD(a);
      setComentarios(c);
      setErro(undefined);
    } catch (e) {
      setErro(errMsg(e));
    }
  };
  useEffect(() => { void carregar(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erro && !d) {
    return (
      <div className="flex h-full flex-col">
        <HubHeader icon={icone} title={T.Um} nav={nav} />
        <Body width="max-w-[860px]"><Alert>{erro}</Alert><div><Button onClick={() => nav.go('inicio')}>Voltar à vitrine</Button></div></Body>
      </div>
    );
  }
  if (!d) return <Loading />;

  const produto = productOf(hub.produtos, d.produto);
  const inst = hub.instalado(d.id);
  // O arquivo local que corresponde (para publicar versão nova): o da pasta onde foi instalado, senão o primeiro com o nome.
  const local = localFile(config, d, inst?.pasta);
  const badges = badgesOf(d);
  const desatualizado = !!inst && inst.versao < d.versao;
  const halo = d.tipo === 'skill' ? skillLook(d.nome).cor : 'var(--accent)';

  return (
    <div className="flex h-full flex-col">
      <HubHeader icon={icone} title={d.titulo ?? d.nome} sub={produto?.nome} nav={nav}>
        {d.meu && (
          <>
            <button onClick={() => setRemover(true)} title={`Remover ${T.esteItem} do hub`}
              className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-text-muted hover:bg-danger/12 hover:text-danger-text">
              <Trash2 className="size-3.5" /> Remover do hub
            </button>
            <PublishPill onClick={() => nav.publish({ arquivo: local?.arquivo, produto: d.produto })} label="Publicar versão nova" />
          </>
        )}
      </HubHeader>
      <Body width="max-w-[880px]">
        <section className="flex items-start gap-6">
          <span className="relative shrink-0 rounded-[28px] p-2" style={{ background: `radial-gradient(closest-side, color-mix(in srgb, ${halo} 16%, transparent), transparent)` }}>
            <ItemAvatar item={d} size={104} live follow />
          </span>
          <div className="min-w-0 flex-1 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {badges.map((b) => <Badge key={b} b={b} />)}
              <InstallChip id={d.id} versao={d.versao} />
            </div>
            <h1 className="mt-1.5 text-[26px] font-semibold leading-8 tracking-tight">{d.titulo ?? d.nome}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-muted">
              <span className="font-mono text-xs text-text-dim">{d.nome}</span>
              <span className="text-text-dim">·</span>
              <button onClick={() => nav.go(`p:${d.produto}`)} className="flex items-center gap-1.5 hover:text-text">
                <ProductAvatar id={d.produto} nome={produto?.nome ?? d.produto} size={18} />{produto?.nome ?? d.produto}
              </button>
              <span className="text-text-dim">·</span>
              <span className="flex items-center gap-1.5"><PersonAvatar nome={d.autorNome} size={18} />{d.autorNome}</span>
              <span className="text-text-dim">·</span>
              <span>atualizado {since(d.atualizadoEm)}</span>
            </div>
            <p className="selectable mt-3 text-md text-text-secondary">{d.resumo}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {desatualizado ? (
                <button onClick={() => setInstalar({ versao: d.versao, pasta: inst?.pasta })} className="flex h-9 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-hover">
                  <ArrowUpCircle className="size-4" /> Atualizar para v{d.versao}
                </button>
              ) : inst ? (
                <span className="flex h-9 items-center gap-2 rounded-full bg-success/12 px-4 text-sm font-medium text-success">
                  <Check className="size-4" /> Instalad{d.tipo === 'skill' ? 'a' : 'o'} em {folderLabel(folders, projects, inst.pasta)}
                </span>
              ) : (
                <button onClick={() => setInstalar({ versao: d.versao })} className="flex h-9 items-center gap-2 rounded-full bg-light px-4 text-sm font-semibold text-light-fg hover:bg-white">
                  <Download className="size-4" /> Instalar
                </button>
              )}
              {inst && (
                <button onClick={() => nav.openItem(d.tipo, d.nome, inst.pasta)} className="flex h-9 items-center gap-2 rounded-full bg-surface px-4 text-sm text-text hover:bg-surface-hover">
                  {d.tipo === 'skill' ? <><FileText className="size-4" /> Abrir a skill</> : <><MessageSquare className="size-4" /> Conversar</>}
                </button>
              )}
              {inst && <button onClick={() => setInstalar({ versao: d.versao })} className="h-9 rounded-full px-3 text-sm text-text-muted hover:bg-surface-hover hover:text-text">Instalar em outra pasta</button>}
              {d.scripts && <span className="flex items-center gap-1.5 text-xs text-warning"><Terminal className="size-3.5" /> leva scripts: revise em Arquivos</span>}
            </div>
          </div>
        </section>

        <div className="grid grid-cols-4 gap-3">
          <StatTile rotulo="Nota">
            {d.votos ? <span className="flex items-center gap-2"><span className="text-2xl font-semibold tabular-nums">{d.nota.toFixed(1).replace('.', ',')}</span><span className="flex flex-col"><Stars valor={d.nota} size={13} /><span className="text-[11px] text-text-muted">{d.votos} {d.votos === 1 ? 'voto' : 'votos'}</span></span></span>
              : <span className="text-sm text-text-muted">Sem notas ainda</span>}
          </StatTile>
          <StatTile rotulo="Instalações">
            <span className="flex items-baseline gap-2"><span className="text-2xl font-semibold tabular-nums">{fmtNum(d.instalacoes)}</span>{d.instalacoes7d > 0 && <span className="text-xs text-success">+{d.instalacoes7d} na semana</span>}</span>
          </StatTile>
          <StatTile rotulo="Versão">
            <span className="flex items-baseline gap-2"><span className="text-2xl font-semibold tabular-nums">v{d.versao}</span><span className="text-xs text-text-muted">{new Date(d.atualizadoEm).toLocaleDateString('pt-BR')}</span></span>
          </StatTile>
          {d.tipo === 'agente' ? (
            <StatTile rotulo="Motor">
              <span className="flex flex-col"><span className="text-md font-semibold">{ENGINE_LABEL[d.motor]}</span><span className="truncate text-xs text-text-muted">{[d.modelo, d.esforco].filter(Boolean).join(' · ') || 'modelo padrão'}</span></span>
            </StatTile>
          ) : (
            <StatTile rotulo="Agentes do hub que usam">
              {d.relacionados.length ? (
                <span className="flex items-center gap-2.5"><span className="text-2xl font-semibold tabular-nums">{d.relacionados.length}</span><FaceShelf rostos={d.relacionados} size={24} max={4} /></span>
              ) : <span className="text-sm text-text-muted">Nenhum ainda</span>}
            </StatTile>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-1 border-b border-border">
            <Tab ativo={aba === 'sobre'} onClick={() => setAba('sobre')} icon={<FileText />} rotulo="Sobre" />
            <Tab ativo={aba === 'arquivos'} onClick={() => setAba('arquivos')} icon={<FileCode2 />} rotulo="Arquivos" n={d.versoes[0]?.arquivos} />
            <Tab ativo={aba === 'versoes'} onClick={() => setAba('versoes')} icon={<History />} rotulo="Versões" n={d.versoes.length} />
            <Tab ativo={aba === 'avaliacoes'} onClick={() => setAba('avaliacoes')} icon={<MessageSquare />} rotulo="Avaliações e comentários" n={d.votos + comentarios.length} />
          </div>
          {aba === 'sobre' && <AboutTab d={d} nav={nav} />}
          {aba === 'arquivos' && <FilesTab d={d} />}
          {aba === 'versoes' && <VersionsTab d={d} instalada={inst?.versao} onInstall={(versao) => setInstalar({ versao, pasta: inst?.pasta })} />}
          {aba === 'avaliacoes' && <ReviewsTab d={d} comentarios={comentarios} onChange={(a, c) => { if (a) setD(a); if (c) setComentarios(c); void hub.reload(); }} />}
        </div>
      </Body>
      {instalar && (
        <InstallDialog item={d} versao={instalar.versao} pastaInicial={instalar.pasta} onClose={() => setInstalar(null)}
          onDone={async () => { await nav.installed(); await hub.reload(); void carregar(); }}
          onOpen={nav.openItem} />
      )}
      {remover && <RemoveDialog item={d} onClose={() => setRemover(false)} onDone={() => { setRemover(false); nav.go('meus'); }} />}
    </div>
  );
}

/** O arquivo local que corresponde ao item (para publicar versão nova): o da pasta onde foi instalado, senão o primeiro com o nome. */
function localFile(config: Config | null, item: Pick<HubItemSummary, 'tipo' | 'nome'>, pasta?: string): { arquivo: string } | undefined {
  const doMesmoNome = item.tipo === 'agente' ? (config?.agents ?? []).filter((a) => a.nome === item.nome) : (config?.skills ?? []).filter((k) => k.nome === item.nome);
  return doMesmoNome.find((x) => !pasta || samePath(x.origem, pasta)) ?? doMesmoNome[0];
}

function StatTile({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border border-border bg-surface px-4 py-3">
      <span className="text-xs text-text-muted">{rotulo}</span>
      {children}
    </div>
  );
}

function Tab({ ativo, onClick, icon, rotulo, n }: { ativo: boolean; onClick: () => void; icon: ReactNode; rotulo: string; n?: number }) {
  return (
    <button onClick={onClick} className={cn('-mb-px flex h-9 items-center gap-1.5 border-b-2 px-3 text-sm transition-colors [&_svg]:size-4',
      ativo ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text')}>
      {icon}{rotulo}
      {n !== undefined && <span className="rounded-full bg-white/6 px-1.5 text-xs tabular-nums text-text-muted">{fmtNum(n)}</span>}
    </button>
  );
}

function AboutTab({ d, nav }: { d: HubItemDetail; nav: HubNav }) {
  return (
    <div className="grid grid-cols-[1fr_260px] gap-6">
      <div className="min-w-0">
        {d.sobre ? <div className="selectable"><Markdown text={d.sobre} /></div>
          : <p className="text-sm text-text-muted">{d.autorNome} não escreveu uma descrição longa. {d.tipo === 'skill' ? 'Veja o SKILL.md em Arquivos.' : 'Veja as instruções em Arquivos.'}</p>}
      </div>
      <aside className="flex flex-col gap-5">
        {d.tipo === 'agente' ? <AgentAside d={d} nav={nav} /> : <SkillAside d={d} nav={nav} />}
        {d.tags.length > 0 && (
          <div className="flex flex-col gap-2">
            <h4 className="text-xs font-medium text-text-muted">Tags</h4>
            <div className="flex flex-wrap gap-1.5">{d.tags.map((t) => <span key={t} className="inline-flex h-6 items-center rounded-full border border-border-strong px-2 text-xs text-text-muted">#{t}</span>)}</div>
          </div>
        )}
        <p className="rounded-lg bg-white/[0.03] px-3 py-2 text-xs leading-4 text-text-muted">
          {d.tipo === 'skill'
            ? <>Instalar copia a pasta da skill (o SKILL.md e os arquivos de apoio) para a pasta que você escolher, sem commit. Para um agente usar, ponha <span className="font-mono text-text-secondary">{d.nome}</span> em skills: no agente.</>
            : 'Instalar copia o agente e as skills para a pasta que você escolher, sem commit. Ele roda com as suas contas e o seu nível de permissão.'}
        </p>
      </aside>
    </div>
  );
}

/** Lateral do agente: o que ele pede ao AgentOps e as skills que vão junto (as que também estão no hub viram link). */
function AgentAside({ d, nav }: { d: HubAgentDetail; nav: HubNav }) {
  return (
    <>
      {d.recursos.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-medium text-text-muted">Pede ao AgentOps</h4>
          {d.recursos.map((r) => (
            <div key={r} className="rounded-lg border border-border bg-surface px-3 py-2">
              <p className="text-sm font-medium">{HUB_RECURSO_LABEL[r].titulo}</p>
              <p className="text-xs text-text-muted">{HUB_RECURSO_LABEL[r].texto}</p>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h4 className="text-xs font-medium text-text-muted">Skills que vão junto</h4>
        {d.skills.length ? (
          <div className="flex flex-wrap gap-1.5">
            {d.skills.map((s) => {
              const noHub = d.relacionados.find((r) => r.tipo === 'skill' && r.nome === s);
              return noHub ? (
                <button key={s} onClick={() => nav.go(`a:${noHub.id}`)} title="Ver no hub de skills"
                  className="inline-flex h-6 items-center gap-1 rounded-full bg-accent/12 pl-1 pr-2 text-xs text-accent-text hover:bg-accent/20">
                  <SkillGlyph nome={s} size={18} />{s}<ArrowUpRight className="size-3" />
                </button>
              ) : (
                <span key={s} className="inline-flex h-6 items-center gap-1 rounded-full bg-surface px-2 text-xs text-text-secondary"><Sparkles className="size-3 text-text-muted" />{s}</span>
              );
            })}
          </div>
        ) : <p className="text-xs text-text-dim">Nenhuma: só as instruções do agente.</p>}
      </div>
    </>
  );
}

/** Lateral da skill: a descrição do SKILL.md, os agentes publicados que a usam e o grupo de origem. */
function SkillAside({ d, nav }: { d: HubSkillDetail; nav: HubNav }) {
  const hub = useHub();
  return (
    <>
      {d.descricao && (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-medium text-text-muted">Descrição no SKILL.md</h4>
          <p className="selectable rounded-lg border border-border bg-surface px-3 py-2 text-xs leading-4 text-text-secondary">{d.descricao}</p>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h4 className="text-xs font-medium text-text-muted">Agentes do hub que usam</h4>
        {d.relacionados.length ? (
          <div className="-mx-1.5 flex flex-col">
            {d.relacionados.map((r) => (
              <button key={r.id} onClick={() => nav.go(`a:${r.id}`)} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-surface-hover">
                <AgentFace name={r.nome} rosto={r.rosto} cor={r.cor} humor={r.humor} size={26} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{r.titulo ?? r.nome}</span>
                  <span className="block truncate text-[11px] text-text-dim">{productOf(hub.produtos, r.produto)?.nome ?? r.produto}</span>
                </span>
                <ArrowUpRight className="size-3.5 shrink-0 text-text-dim" />
              </button>
            ))}
          </div>
        ) : <p className="text-xs text-text-dim">Nenhum agente publicado usa esta skill ainda.</p>}
      </div>
      {d.grupo && (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-medium text-text-muted">Grupo de origem</h4>
          <span className="self-start rounded-full bg-surface px-2 py-0.5 font-mono text-xs text-text-secondary">skills/{d.grupo}/</span>
        </div>
      )}
    </>
  );
}

function FilesTab({ d }: { d: HubItemDetail }) {
  const [versao, setVersao] = useState(d.versao);
  const [arquivos, setArquivos] = useState<HubFile[] | null>(null);
  const [atual, setAtual] = useState<string>();
  const [erro, setErro] = useState<string>();
  useEffect(() => {
    let vivo = true;
    setArquivos(null);
    window.agentops.hubFiles(d.id, versao).then((r) => {
      if (!vivo) return;
      setArquivos(r.arquivos);
      setAtual((cur) => (cur && r.arquivos.some((f) => f.caminho === cur) ? cur : r.arquivos[0]?.caminho));
    }, (e) => vivo && setErro(errMsg(e)));
    return () => { vivo = false; };
  }, [d.id, versao]);
  const arquivo = arquivos?.find((f) => f.caminho === atual);
  const grupos = useMemo(() => {
    const m = new Map<string, HubFile[]>();
    for (const f of arquivos ?? []) {
      const p = f.caminho.split('/');
      const g = p[0] === 'agents' ? 'Agente' : `skills/${p[1]}`;
      m.set(g, [...(m.get(g) ?? []), f]);
    }
    return [...m];
  }, [arquivos]);
  const nScripts = (arquivos ?? []).filter((f) => isScript(f.caminho)).length;

  if (erro) return <Alert>{erro}</Alert>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        {nScripts > 0 && <span className="flex items-center gap-1.5 rounded-full bg-warning/12 px-2.5 py-1 text-xs text-warning"><AlertTriangle className="size-3.5" />{nScripts} script(s): só rodam no nível Comandos, com a sua aprovação</span>}
        {d.versoes.length > 1 && (
          <MenuRoot>
            <MenuTrigger asChild>
              <button className="ml-auto flex h-7 items-center gap-1.5 rounded-full bg-surface px-3 text-xs text-text hover:bg-surface-hover">Versão v{versao} <ChevronDown className="size-3.5" /></button>
            </MenuTrigger>
            <MenuContent align="end">{d.versoes.map((v) => <MenuItem key={v.numero} checked={v.numero === versao} hint={new Date(v.criadoEm).toLocaleDateString('pt-BR')} onSelect={() => setVersao(v.numero)}>v{v.numero}</MenuItem>)}</MenuContent>
          </MenuRoot>
        )}
      </div>
      <div className="grid h-[520px] grid-cols-[240px_1fr] overflow-hidden rounded-[14px] border border-border">
        <div className="min-h-0 overflow-y-auto border-r border-border bg-sidebar/60 p-1.5">
          {!arquivos ? <div className="flex justify-center py-6"><Loader2 className="size-4 animate-spin text-text-muted" /></div> : grupos.map(([g, fs]) => (
            <div key={g} className="mb-2">
              <p className="truncate px-2 pb-1 pt-1.5 font-mono text-[11px] text-text-dim">{g}</p>
              {fs.map((f) => {
                const nome = f.caminho.split('/').slice(g === 'Agente' ? 1 : 2).join('/');
                return (
                  <button key={f.caminho} onClick={() => setAtual(f.caminho)} title={f.caminho}
                    className={cn('flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs', f.caminho === atual ? 'bg-surface-hover text-text' : 'text-text-muted hover:bg-white/[0.03] hover:text-text')}>
                    {isScript(f.caminho) ? <Terminal className="size-3.5 shrink-0 text-warning" /> : <FileText className="size-3.5 shrink-0" />}
                    <span className="truncate font-mono">{nome}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex min-h-0 min-w-0 flex-col bg-frame/60">
          {arquivo && (
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
              <span className="truncate font-mono text-xs text-text-secondary">{arquivo.caminho}</span>
              <span className="ml-auto shrink-0 text-[11px] tabular-nums text-text-dim">{arquivo.conteudo.split('\n').length} linhas</span>
              <button onClick={() => void navigator.clipboard.writeText(arquivo.conteudo)} title="Copiar" className="flex size-6 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text"><Copy className="size-3.5" /></button>
            </div>
          )}
          <pre className="selectable min-h-0 flex-1 overflow-auto p-3 font-mono text-[12px] leading-[19px] text-text-secondary">
            {arquivo?.conteudo.split('\n').map((l, i) => (
              <div key={i} className="flex"><span className="mr-3 w-8 shrink-0 select-none text-right text-text-dim/70">{i + 1}</span><span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{l || ' '}</span></div>
            ))}
          </pre>
        </div>
      </div>
    </div>
  );
}

function VersionsTab({ d, instalada, onInstall }: { d: HubItemDetail; instalada?: number; onInstall: (versao: number) => void }) {
  return (
    <ol className="relative flex flex-col gap-0 pl-6">
      <span aria-hidden className="absolute bottom-3 left-[7px] top-3 w-px bg-border-strong" />
      {d.versoes.map((v, i) => (
        <li key={v.numero} className="relative pb-6 last:pb-0">
          <span className={cn('absolute -left-6 top-1 flex size-[15px] items-center justify-center rounded-full ring-4 ring-canvas', i === 0 ? 'bg-accent' : 'bg-surface-hover')}>
            {i === 0 && <span className="size-1.5 rounded-full bg-white" />}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-md font-semibold tabular-nums">v{v.numero}</span>
            {i === 0 && <span className="rounded-full bg-accent/15 px-1.5 text-[11px] font-medium leading-5 text-accent-text">atual</span>}
            {instalada === v.numero && <span className="rounded-full bg-success/12 px-1.5 text-[11px] font-medium leading-5 text-success">a sua</span>}
            <span className="text-xs text-text-muted">{new Date(v.criadoEm).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })} · {since(v.criadoEm)}</span>
            <span className="text-xs text-text-dim">· {plural(v.arquivos, 'arquivo', 'arquivos')} · {(v.bytes / 1024).toFixed(v.bytes < 10240 ? 1 : 0).replace('.', ',')} KB · {plural(v.instalacoes, 'instalação', 'instalações')}</span>
            <button onClick={() => onInstall(v.numero)} className="ml-auto h-7 rounded-full px-2.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">Instalar esta versão</button>
          </div>
          {v.notas ? <p className="selectable mt-1.5 whitespace-pre-wrap text-sm text-text-secondary">{v.notas}</p> : <p className="mt-1 text-sm text-text-dim">{v.numero === 1 ? 'Primeira versão.' : 'Sem notas.'}</p>}
        </li>
      ))}
    </ol>
  );
}

function ReviewsTab({ d, comentarios, onChange }: {
  d: HubItemDetail; comentarios: HubComment[]; onChange: (a?: HubItemDetail, c?: HubComment[]) => void;
}) {
  const [votando, setVotando] = useState(false);
  const [texto, setTexto] = useSessionState<string>(`agentops:hub-comentario:${d.id}`, '');
  const [respondendo, setRespondendo] = useState<string>();
  const [resposta, setResposta] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string>();
  const total = d.distribuicao.reduce((s, n) => s + n, 0);
  const raizes = comentarios.filter((c) => !c.respostaA).reverse();
  const respostas = (id: string) => comentarios.filter((c) => c.respostaA === id);

  const votar = async (n: number) => {
    setVotando(true);
    setErro(undefined);
    try { onChange(await window.agentops.hubRate(d.id, n)); } catch (e) { setErro(errMsg(e)); } finally { setVotando(false); }
  };
  const enviar = async (corpo: string, respostaA?: string) => {
    if (!corpo.trim()) return;
    setEnviando(true);
    setErro(undefined);
    try {
      await window.agentops.hubComment(d.id, corpo.trim(), respostaA);
      onChange(undefined, await window.agentops.hubComments(d.id));
      if (respostaA) { setResposta(''); setRespondendo(undefined); } else setTexto('');
    } catch (e) { setErro(errMsg(e)); } finally { setEnviando(false); }
  };
  const apagar = async (c: HubComment) => {
    if (!confirm('Apagar este comentário (e as respostas dele)?')) return;
    try {
      await window.agentops.hubDeleteComment(c.id);
      onChange(undefined, await window.agentops.hubComments(d.id));
    } catch (e) { setErro(errMsg(e)); }
  };

  return (
    <div className="grid grid-cols-[250px_1fr] gap-8">
      <aside className="flex flex-col gap-4">
        <div className="flex items-end gap-3">
          <span className="text-[44px] font-semibold leading-none tabular-nums">{d.votos ? d.nota.toFixed(1).replace('.', ',') : '–'}</span>
          <span className="flex flex-col gap-1 pb-1"><Stars valor={d.nota} size={15} /><span className="text-xs text-text-muted">{d.votos} {d.votos === 1 ? 'avaliação' : 'avaliações'}</span></span>
        </div>
        <div className="flex flex-col gap-1.5">
          {[5, 4, 3, 2, 1].map((n) => {
            const q = d.distribuicao[n - 1] ?? 0;
            return (
              <div key={n} className="flex items-center gap-2 text-xs text-text-muted">
                <span className="w-3 text-right tabular-nums">{n}</span>
                <Star className="size-3 fill-current" />
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
                  <span className="block h-full rounded-full bg-warning transition-[width]" style={{ width: total ? `${(q / total) * 100}%` : 0 }} />
                </span>
                <span className="w-6 text-right tabular-nums">{q}</span>
              </div>
            );
          })}
        </div>
        <div className="rounded-[14px] border border-border bg-surface p-3">
          <p className="mb-1.5 text-xs font-medium text-text-muted">{d.meu ? (d.tipo === 'skill' ? 'Você é o autor desta skill' : 'Você é o autor deste agente') : d.minhaNota ? 'Sua nota' : 'Já usou? Dê a sua nota'}</p>
          {d.meu ? <p className="text-xs text-text-dim">Quem instalar avalia aqui. Responda às dúvidas nos comentários.</p> : (
            <>
              <StarInput valor={d.minhaNota} onChange={(n) => void votar(n === d.minhaNota ? 0 : n)} disabled={votando} />
              {d.minhaNota > 0 && <button onClick={() => void votar(0)} className="mt-1 text-[11px] text-text-dim hover:text-text-muted">Tirar minha nota</button>}
            </>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-col gap-4">
        {erro && <Alert>{erro}</Alert>}
        <div className="flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-3">
          <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} maxLength={HUB_LIMITES.comentario}
            onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void enviar(texto); }}
            placeholder={d.meu ? 'Conte uma novidade ou responda uma dúvida' : 'Como foi usar? Uma dúvida, uma sugestão, um caso em que ajudou'}
            className="resize-none border-0 bg-transparent px-1 focus:border-0" />
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-text-dim">Ctrl+Enter envia · todo o time vê</span>
            <Button size="sm" variant="light" className="ml-auto rounded-full" disabled={!texto.trim() || enviando} onClick={() => void enviar(texto)}>
              {enviando && !respondendo ? <Loader2 className="animate-spin" /> : <MessageSquare />} Comentar
            </Button>
          </div>
        </div>

        {!raizes.length ? <p className="px-1 py-6 text-center text-sm text-text-muted">Nenhum comentário ainda.</p> : raizes.map((c) => (
          <div key={c.id} className="fade-up flex flex-col gap-3">
            <CommentItem c={c} onReply={() => { setRespondendo(c.id); setResposta(''); }} onDelete={() => void apagar(c)} />
            {(respostas(c.id).length > 0 || respondendo === c.id) && (
              <div className="ml-[18px] flex flex-col gap-3 border-l border-border-strong pl-5">
                {respostas(c.id).map((r) => <CommentItem key={r.id} c={r} small onReply={() => { setRespondendo(c.id); setResposta(''); }} onDelete={() => void apagar(r)} />)}
                {respondendo === c.id && (
                  <div className="flex items-start gap-2">
                    <CornerDownRight className="mt-2.5 size-4 shrink-0 text-text-dim" />
                    <Textarea value={resposta} onChange={(e) => setResposta(e.target.value)} rows={2} autoFocus maxLength={HUB_LIMITES.comentario}
                      onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void enviar(resposta, c.id); if (e.key === 'Escape') setRespondendo(undefined); }}
                      placeholder={`Responder a ${c.autorNome}`} className="resize-none" />
                    <div className="flex flex-col gap-1">
                      <Button size="sm" variant="light" className="rounded-full" disabled={!resposta.trim() || enviando} onClick={() => void enviar(resposta, c.id)}>Responder</Button>
                      <Button size="sm" variant="ghost" className="rounded-full" onClick={() => setRespondendo(undefined)}>Cancelar</Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function CommentItem({ c, small, onReply, onDelete }: { c: HubComment; small?: boolean; onReply: () => void; onDelete: () => void }) {
  return (
    <div className="group flex gap-3">
      <PersonAvatar nome={c.autorNome} size={small ? 28 : 36} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-sm font-medium text-text">{c.autorNome}</span>
          {c.doAutor && <span className="rounded-full bg-accent/15 px-1.5 text-[11px] font-medium leading-[18px] text-accent-text">autor</span>}
          {c.versao && <span className="rounded-full bg-white/6 px-1.5 text-[11px] leading-[18px] text-text-muted">usando a v{c.versao}</span>}
          <span className="text-text-dim">{since(c.criadoEm)}</span>
        </div>
        <p className="selectable mt-0.5 whitespace-pre-wrap text-sm leading-5 text-text-secondary [overflow-wrap:anywhere]">{c.texto}</p>
        <div className="mt-1 flex items-center gap-3 text-xs text-text-dim opacity-80 group-hover:opacity-100">
          <button onClick={onReply} className="hover:text-text">Responder</button>
          {c.meu && <button onClick={onDelete} className="hover:text-danger-text">Apagar</button>}
        </div>
      </div>
    </div>
  );
}

// ---------- instalar ----------

const ESTADO: Record<HubInstallItem['estado'], { rotulo: string; cls: string }> = {
  novo: { rotulo: 'Novo', cls: 'bg-success/12 text-success' },
  igual: { rotulo: 'Já está igual', cls: 'bg-white/6 text-text-muted' },
  difere: { rotulo: 'Diferente na pasta', cls: 'bg-warning/12 text-warning' },
};

function InstallDialog({ item, versao, pastaInicial, onClose, onDone, onOpen }: {
  item: HubItemDetail; versao: number; pastaInicial?: string;
  onClose: () => void; onDone: () => Promise<void>; onOpen: (tipo: HubTipo, nome: string, pasta: string) => void;
}) {
  const hub = useHub();
  const T = HUB_TXT[item.tipo];
  const { folders } = useFolders();
  const [pasta, setPasta] = useState<string | undefined>(pastaInicial ?? folders.find((f) => f.existe)?.pasta);
  const [plano, setPlano] = useState<(HubInstallItem & { chave: string })[] | null>(null);
  const [substituir, setSubstituir] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState<string>();
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState<HubInstallResult>();
  const pedido = useRef(0);

  useEffect(() => {
    if (!pasta) return;
    const n = ++pedido.current;
    setPlano(null);
    setErro(undefined);
    window.agentops.hubInstallPlan(item.id, versao, pasta).then((p) => {
      if (n !== pedido.current) return;
      setPlano(p);
      // Atualizando o que veio do hub nesta pasta: o que difere é trocado por padrão.
      const atualizando = hub.instalados.some((i) => i.id === item.id && samePath(i.pasta, pasta));
      setSubstituir(new Set(atualizando ? p.filter((i) => i.estado === 'difere').map((i) => i.chave) : []));
    }, (e) => n === pedido.current && setErro(errMsg(e)));
  }, [pasta, item.id, versao]); // eslint-disable-line react-hooks/exhaustive-deps

  const gravar = async () => {
    if (!pasta) return;
    setGravando(true);
    setErro(undefined);
    try {
      const r = await window.agentops.hubInstall(item.id, versao, pasta, [...substituir]);
      setFeito(r);
      await onDone();
    } catch (e) { setErro(errMsg(e)); } finally { setGravando(false); }
  };
  const scripts = plano?.reduce((s, i) => s + i.scripts, 0) ?? 0;
  const nada = !!plano && plano.every((i) => i.estado === 'igual' || (i.estado === 'difere' && !substituir.has(i.chave)));

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={feito ? (item.tipo === 'skill' ? 'Instalada' : 'Instalado') : `Instalar ${item.titulo ?? item.nome}`}
      description={feito ? undefined : `Versão v${versao}. Os arquivos vão para a pasta escolhida, sem commit: revise e envie quando quiser compartilhar com o time.`}
      className="w-[min(560px,calc(100vw-32px))]">
      {feito ? (
        <div className="flex flex-col items-center gap-4 pb-1 pt-2 text-center">
          {item.tipo === 'skill' ? <SkillGlyph nome={item.nome} size={72} /> : <AgentFace name={item.nome} rosto={item.rosto} cor={item.cor} humor="heureux" size={72} live />}
          <div>
            <p className="text-md font-semibold">{item.titulo ?? item.nome} está na sua pasta</p>
            <p className="mt-1 text-sm text-text-muted">{feito.gravados.length ? `${plural(feito.gravados.length, 'arquivo gravado', 'arquivos gravados')}.` : 'Nada mudou: os arquivos já estavam iguais.'}</p>
          </div>
          {feito.gravados.length > 0 && (
            <div className="max-h-32 w-full overflow-y-auto rounded-lg bg-black/20 px-3 py-2 text-left font-mono text-[11px] leading-[17px] text-text-muted">
              {feito.gravados.map((g) => <div key={g} className="truncate">{g}</div>)}
            </div>
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>Fechar</Button>
            <Button variant="light" className="rounded-full" onClick={() => { onClose(); onOpen(feito.item.tipo, feito.item.nome, feito.item.pasta); }}>
              {feito.item.tipo === 'skill' ? <><FileText /> Abrir a skill</> : <><MessageSquare /> Conversar com o agente</>}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <FolderSelect value={pasta} onChange={setPasta} what={T.oItem} onError={setErro} />
          {erro && <Alert>{erro}</Alert>}
          {pasta && !plano && !erro && <div className="flex justify-center py-4"><Loader2 className="size-4 animate-spin text-text-muted" /></div>}
          {plano && (
            <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface">
              {plano.map((i) => (
                <div key={i.chave} className="flex items-center gap-2.5 border-b border-border px-3 py-2 last:border-b-0">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-white/6 text-text-muted [&_svg]:size-3.5">{i.tipo === 'agente' ? <Bot /> : <Sparkles />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-medium">{i.nome}{i.scripts > 0 && <Terminal className="size-3.5 text-warning" />}</span>
                    <span className="block truncate font-mono text-[11px] text-text-dim">{i.local}{i.arquivos > 1 ? ` · ${i.arquivos} arquivos` : ''}</span>
                  </span>
                  {i.estado === 'difere' && (
                    <label className="flex shrink-0 items-center gap-1.5 text-xs text-text-muted">
                      <input type="checkbox" checked={substituir.has(i.chave)} className="accent-[var(--accent)]"
                        onChange={(e) => setSubstituir((s) => { const n = new Set(s); if (e.target.checked) n.add(i.chave); else n.delete(i.chave); return n; })} />
                      Substituir
                    </label>
                  )}
                  <span className={cn('shrink-0 rounded-full px-2 text-[11px] font-medium leading-5', ESTADO[i.estado].cls)}>{ESTADO[i.estado].rotulo}</span>
                </div>
              ))}
            </div>
          )}
          {plano?.some((i) => i.estado === 'difere' && !substituir.has(i.chave)) && (
            <p className="text-xs text-text-muted">O que está diferente e não for substituído fica como está na pasta{item.tipo === 'agente' ? ' (um agente usa a skill de mesmo nome que já existe lá)' : ''}.</p>
          )}
          {scripts > 0 && <Alert tom="aviso">O pacote traz {scripts} script(s). Eles só rodam no nível Comandos e passam pela aprovação. Revise na aba Arquivos antes, se ainda não olhou.</Alert>}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button variant="light" className="rounded-full" disabled={!plano || gravando || nada} onClick={() => void gravar()}>
              {gravando ? <Loader2 className="animate-spin" /> : <Download />} {nada ? 'Nada a instalar' : 'Instalar'}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

// ---------- remover ----------

/**
 * Remover do hub o que você publicou: some do servidor com as versões, as notas, os comentários e a contagem de instalações.
 * Os arquivos nas pastas (as suas e as de quem instalou) ficam como estão.
 */
function RemoveDialog({ item, onClose, onDone }: { item: HubItemSummary; onClose: () => void; onDone: () => void }) {
  const hub = useHub();
  const T = HUB_TXT[item.tipo];
  const [removendo, setRemovendo] = useState(false);
  const [erro, setErro] = useState<string>();
  const nome = item.titulo ?? item.nome;
  const fem = item.tipo === 'skill';

  const remover = async () => {
    setRemovendo(true);
    setErro(undefined);
    try {
      await window.agentops.hubUnpublish(item.id);
      await hub.reload();
      onDone();
    } catch (e) {
      setErro(errMsg(e));
      setRemovendo(false);
    }
  };

  const somem = [
    item.versao > 1 ? `as ${item.versao} versões` : 'a versão publicada',
    item.votos ? plural(item.votos, 'nota', 'notas') : '',
    item.comentarios ? plural(item.comentarios, 'comentário', 'comentários') : '',
    item.instalacoes ? `a contagem de ${plural(item.instalacoes, 'instalação', 'instalações')}` : '',
  ].filter(Boolean);
  const lista = somem.length > 1 ? `${somem.slice(0, -1).join(', ')} e ${somem.at(-1)}` : somem[0];

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !removendo) onClose(); }} title="Remover do hub?" className="w-[min(480px,calc(100vw-32px))]">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2.5">
          <ItemAvatar item={item} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{nome}</span>
            <span className="block truncate text-xs text-text-muted">{T.Um} · v{item.versao}{item.instalacoes ? ` · ${plural(item.instalacoes, 'instalação', 'instalações')}` : ''}</span>
          </span>
        </div>
        <p className="text-sm text-text-secondary">
          {fem ? 'A skill sai' : 'O agente sai'} do hub para todo o time, junto com {lista}. Não dá para desfazer: para voltar, é preciso publicar de novo.
        </p>
        <p className="text-sm text-text-muted">
          Quem já instalou continua com os arquivos na pasta, como {fem ? 'uma skill comum' : 'um agente comum'}. A sua cópia nas suas pastas também fica.
        </p>
        {erro && <Alert>{erro}</Alert>}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose} disabled={removendo}>Cancelar</Button>
          <Button variant="danger" className="rounded-full" disabled={removendo} onClick={() => void remover()}>
            {removendo ? <Loader2 className="animate-spin" /> : <Trash2 />} Remover do hub
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------- meus ----------

function HubMine({ tipo, config, nav }: { tipo: HubTipo; config: Config | null; nav: HubNav }) {
  const hub = useHub();
  const T = HUB_TXT[tipo];
  const { folders, projects } = useFolders();
  const [meus, setMeus] = useState<HubItemSummary[] | null>(null);
  const [todos, setTodos] = useState<Record<string, HubItemSummary>>({});
  const [erro, setErro] = useState<string>();
  const [remover, setRemover] = useState<HubItemSummary | null>(null);
  const carregar = useCallback(() => {
    Promise.all([window.agentops.hubItems(tipo, { autor: 'eu', ordem: 'recentes' }), window.agentops.hubItems(tipo, { ordem: 'recentes' })])
      .then(([m, t]) => { setMeus(m); setTodos(Object.fromEntries(t.map((a) => [a.id, a]))); setErro(undefined); }, (e) => setErro(errMsg(e)));
  }, [tipo]);
  useEffect(() => { carregar(); }, [carregar]);
  const instalados = hub.instalados.filter((i) => i.tipo === tipo).sort((a, b) => b.em - a.em);
  const totalInst = (meus ?? []).reduce((s, a) => s + a.instalacoes, 0);
  const votos = (meus ?? []).reduce((s, a) => s + a.votos, 0);
  const media = votos ? (meus ?? []).reduce((s, a) => s + a.nota * a.votos, 0) / votos : 0;

  return (
    <div className="flex h-full flex-col">
      <HubHeader icon={<Users className="size-3.5 text-text-muted" />} title="Meus no hub" sub={T.titulo} nav={nav}>
        <PublishPill onClick={() => nav.publish()} label={T.publicar} />
      </HubHeader>
      <Body width="max-w-[880px]">
        {erro && <Alert>{erro}</Alert>}
        <section className="flex flex-col gap-3">
          <ShelfTitle icon={<Download />}>{tipo === 'skill' ? 'Instaladas nesta máquina' : 'Instalados nesta máquina'}</ShelfTitle>
          {!instalados.length ? (
            <div className="rounded-[14px] border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
              Nada instalado do hub ainda. Escolha {tipo === 'skill' ? 'uma skill' : 'um agente'} na <button onClick={() => nav.go('inicio')} className="text-accent-text hover:underline">vitrine</button>.
            </div>
          ) : (
            <div className="overflow-hidden rounded-[14px] border border-border bg-surface">
              {instalados.map((i) => {
                const a = todos[i.id];
                const nova = a && a.versao > i.versao;
                return (
                  <div key={`${i.id}@${i.pasta}`} className="flex items-center gap-3 border-b border-border px-4 py-3 last:border-b-0">
                    <ItemAvatar item={a ?? { tipo, nome: i.nome }} size={36} />
                    <button onClick={() => a && nav.go(`a:${i.id}`)} disabled={!a} className="min-w-0 flex-1 text-left disabled:cursor-default">
                      <span className="block truncate text-sm font-medium">{a?.titulo ?? i.nome}</span>
                      <span className="block truncate text-xs text-text-muted">em {folderLabel(folders, projects, i.pasta)} · v{i.versao} · {since(i.em)}{!a ? ' · saiu do hub' : ''}</span>
                    </button>
                    {nova ? (
                      <button onClick={() => nav.go(`a:${i.id}`)} className="flex h-7 items-center gap-1.5 rounded-full bg-accent px-3 text-xs font-semibold text-white hover:bg-accent-hover"><ArrowUpCircle className="size-3.5" /> v{a.versao} disponível</button>
                    ) : a ? <span className="flex items-center gap-1 text-xs text-success"><Check className="size-3.5" />em dia</span> : null}
                    <button onClick={() => nav.openItem(tipo, i.nome, i.pasta)} title={tipo === 'skill' ? 'Abrir a skill' : 'Conversar'}
                      className="flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text">
                      {tipo === 'skill' ? <FileText className="size-4" /> : <MessageSquare className="size-4" />}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <ShelfTitle icon={<Upload />} action={meus && meus.length > 0 ? (
            <span className="text-xs text-text-muted">{fmtNum(totalInst)} instalações{media ? ` · nota média ${media.toFixed(1).replace('.', ',')}` : ''}</span>
          ) : undefined}>{tipo === 'skill' ? 'Publicadas por você' : 'Publicados por você'}</ShelfTitle>
          {!meus ? <Grid cols={2}>{[0, 1].map((i) => <CardSkeleton key={i} />)}</Grid> : !meus.length ? (
            <div className="flex flex-col items-center gap-3 rounded-[14px] border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
              Você ainda não publicou {tipo === 'skill' ? 'nenhuma skill' : 'nenhum agente'}.
              <PillButton onClick={() => nav.publish()}><Upload /> {T.publicar}</PillButton>
            </div>
          ) : (
            <Grid cols={2}>
              {meus.map((a) => {
                const inst = hub.instalado(a.id);
                return (
                  <div key={a.id} className="relative flex min-w-0 flex-col">
                    <ItemCard a={a} onClick={() => nav.go(`a:${a.id}`)} produto={productOf(hub.produtos, a.produto)} espacoMenu />
                    <MenuRoot>
                      <MenuTrigger asChild>
                        <button title="Opções" aria-label={`Opções de ${a.titulo ?? a.nome}`}
                          className="absolute right-2.5 top-2.5 flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-white/8 hover:text-text data-[state=open]:bg-white/8 data-[state=open]:text-text">
                          <MoreHorizontal className="size-4" />
                        </button>
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem icon={<ArrowUpRight />} onSelect={() => nav.go(`a:${a.id}`)}>Abrir a página</MenuItem>
                        <MenuItem icon={<Upload />} onSelect={() => nav.publish({ arquivo: localFile(config, a, inst?.pasta)?.arquivo, produto: a.produto })}>Publicar versão nova</MenuItem>
                        <MenuSeparator />
                        <MenuItem icon={<Trash2 />} danger onSelect={() => setRemover(a)}>Remover do hub</MenuItem>
                      </MenuContent>
                    </MenuRoot>
                  </div>
                );
              })}
            </Grid>
          )}
        </section>
      </Body>
      {remover && <RemoveDialog item={remover} onClose={() => setRemover(null)} onDone={() => { setRemover(null); carregar(); }} />}
    </div>
  );
}

// ---------- fora do ar ----------

const PASSOS_OFFLINE: Record<HubTipo, { titulo: string; texto: string }[]> = {
  agente: [
    { titulo: 'Uma pasta por produto', texto: 'Suporte, Backend, Vendas, Estoque... cada agente publicado mora na pasta do produto dele.' },
    { titulo: 'Notas e comentários', texto: 'Quem usou avalia de 1 a 5 e comenta. Os melhores sobem na vitrine.' },
    { titulo: 'Instale numa pasta sua', texto: 'O agente chega com as skills, sem commit, e roda com as suas contas.' },
  ],
  skill: [
    { titulo: 'Uma pasta por produto', texto: 'SQL de suporte, revisão, parecer, PR... cada skill publicada mora na pasta do produto dela.' },
    { titulo: 'Notas e comentários', texto: 'Quem usou avalia de 1 a 5 e comenta. As melhores sobem na vitrine.' },
    { titulo: 'Instale numa pasta sua', texto: 'A skill chega com os arquivos de apoio, sem commit, pronta para os seus agentes.' },
  ],
};

function HubOffline({ tipo, nav }: { tipo: HubTipo; nav: HubNav }) {
  const hub = useHub();
  const T = HUB_TXT[tipo];
  const st = hub.status!;
  const icones = [<FolderGit2 key="p" />, <Star key="n" />, <Download key="i" />];
  return (
    <div className="flex h-full flex-col">
      <HubHeader icon={<Store className="size-3.5 text-text-muted" />} title={T.titulo} sub={st.configurado ? 'Sem conexão' : 'Nenhum hub'} nav={nav} />
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-8 pb-20">
        <div className="fade-up flex max-w-[660px] flex-col items-center text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-[18px] bg-surface text-text-muted [&_svg]:size-6">{tipo === 'skill' ? <Sparkles /> : <Store />}</div>
          <h2 className="text-xl font-semibold">{T.titulo}</h2>
          <p className="mt-1.5 max-w-md text-sm text-text-muted">O lugar onde o time publica, avalia e baixa {T.varios}, separad{tipo === 'skill' ? 'as' : 'os'} por produto.</p>
          {st.configurado ? (
            <div className="mt-5 flex w-full max-w-[520px] items-start gap-2.5 rounded-[14px] border border-danger/25 bg-danger/8 px-4 py-3 text-left">
              <Server className="mt-0.5 size-4 shrink-0 text-danger-text" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-text">Sem conexão com o hub do time</p>
                <p className="selectable mt-0.5 text-xs text-text-muted [overflow-wrap:anywhere]">{st.erro}</p>
              </div>
            </div>
          ) : (
            <p className="mt-3 max-w-md text-sm text-text-secondary">
              Ele roda num servidor do próprio time e é opcional. Conecte o endereço que o seu time usa ou suba um com <code className="font-mono text-text">npm run hub</code>.
            </p>
          )}
          <div className="mt-6 grid grid-cols-3 gap-3 text-left">
            {PASSOS_OFFLINE[tipo].map((p, i) => (
              <div key={p.titulo} className="rounded-lg border border-border bg-surface p-3">
                <div className="mb-2 text-text-muted [&_svg]:size-4">{icones[i]}</div>
                <p className="text-sm font-medium">{p.titulo}</p>
                <p className="mt-1 text-xs text-text-muted">{p.texto}</p>
              </div>
            ))}
          </div>
          <div className="mt-6 flex gap-2">
            {st.configurado && <PillButton onClick={() => void hub.reload()}>{hub.carregando ? <Loader2 className="animate-spin" /> : <RefreshCw />} Tentar de novo</PillButton>}
            <PillButton onClick={nav.server}><Server /> {st.configurado ? 'Servidor do hub' : 'Conectar a um hub'}</PillButton>
          </div>
        </div>
      </div>
    </div>
  );
}
