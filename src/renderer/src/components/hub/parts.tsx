import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowUpCircle, Braces, CheckCircle2, Clock, Database, Download, FileText, FlaskConical, Flame, FolderTree, GitPullRequest, MessageSquare, ScanSearch,
  ScrollText, Sparkles, Star, Tag, Terminal, TrendingUp, Wrench, type LucideIcon,
} from 'lucide-react';
import type { HubBadge, HubItemSummary, HubLook, HubTipo } from '../../../../shared/api';
import { badgesOf, HUB_BADGE_LABEL, initials } from '../../../../shared/hub';
import { cn } from '@/lib/utils';
import { productColor, productMonogram, since, useHub } from '@/lib/hub';
import { AgentFace } from '../ui/face';
import { ENGINE_LABEL } from '../EngineDot';
import { fmtNum } from '../logs/charts';

/** Estrelas da média, com a última preenchida pela fração (4,6 = quatro cheias e 60% da quinta). */
export function Stars({ valor, size = 14, className }: { valor: number; size?: number; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-px', className)} aria-label={`${valor.toFixed(1)} de 5`}>
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = Math.max(0, Math.min(1, valor - i));
        return (
          <span key={i} className="relative inline-flex" style={{ width: size, height: size }}>
            <Star className="absolute inset-0 text-white/15" style={{ width: size, height: size }} strokeWidth={1.6} />
            {fill > 0 && (
              <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
                <Star className="fill-warning text-warning" style={{ width: size, height: size }} strokeWidth={1.6} />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** Escolher a própria nota: passa o mouse para ver, clica para votar. */
export function StarInput({ valor, onChange, disabled, size = 22 }: { valor: number; onChange: (n: number) => void; disabled?: boolean; size?: number }) {
  const [hover, setHover] = useState(0);
  const mostra = hover || valor;
  const DICA = ['', 'Não serviu', 'Fraco', 'Ok', 'Bom', 'Excelente'];
  return (
    <span className="inline-flex items-center gap-2" onMouseLeave={() => setHover(0)}>
      <span className="inline-flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" disabled={disabled} onMouseEnter={() => setHover(n)} onClick={() => onChange(n)}
            title={DICA[n]} aria-label={`${n} estrela(s)`}
            className="rounded-sm p-0.5 transition-transform hover:scale-110 disabled:opacity-50">
            <Star style={{ width: size, height: size }} strokeWidth={1.6}
              className={cn('transition-colors', n <= mostra ? 'fill-warning text-warning' : 'text-white/20')} />
          </button>
        ))}
      </span>
      <span className="w-20 text-xs text-text-muted">{DICA[mostra]}</span>
    </span>
  );
}

const PESSOA_TONS = ['#2f7fe6', '#17b3a3', '#22c377', '#efb428', '#e45206', '#df2986', '#9a55ef', '#e94741'];
function tomDe(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0;
  return PESSOA_TONS[h % PESSOA_TONS.length]!;
}

/** Avatar de uma pessoa (autor, quem comentou): iniciais num círculo com a cor do nome. */
export function PersonAvatar({ nome, size = 28, className }: { nome: string; size?: number; className?: string }) {
  const cor = tomDe(nome);
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold', className)}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)), color: cor, background: `color-mix(in srgb, ${cor} 18%, var(--surface))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${cor} 32%, transparent)` }}>
      {initials(nome)}
    </span>
  );
}

/** Ladrilho da pasta de produto: monograma na cor da pasta. */
export function ProductAvatar({ id, nome, size = 46, className }: { id: string; nome: string; size?: number; className?: string }) {
  const cor = productColor(id);
  const style: CSSProperties = {
    width: size, height: size, borderRadius: Math.round(size * 0.3), fontSize: Math.round(size * 0.34),
    color: cor, background: `linear-gradient(150deg, color-mix(in srgb, ${cor} 26%, var(--surface)), color-mix(in srgb, ${cor} 10%, var(--surface)))`,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${cor} 30%, transparent), inset 0 1px 0 rgb(255 255 255 / 0.06)`,
  };
  return <span className={cn('inline-flex shrink-0 items-center justify-center font-semibold tracking-tight', className)} style={style}>{productMonogram(nome)}</span>;
}

/** Estante: os rostos dos agentes da pasta, encavalados. */
export function FaceShelf({ rostos, size = 26, max = 5, vazio }: { rostos: HubLook[]; size?: number; max?: number; vazio?: ReactNode }) {
  if (!rostos.length) return <>{vazio ?? null}</>;
  return (
    <span className="flex items-center">
      {rostos.slice(0, max).map((r, i) => (
        <span key={r.nome} className="rounded-full bg-surface ring-2 ring-surface" style={{ marginLeft: i ? -Math.round(size * 0.28) : 0, zIndex: max - i }}>
          <AgentFace name={r.nome} rosto={r.rosto} cor={r.cor} humor={r.humor} size={size} />
        </span>
      ))}
    </span>
  );
}

/** Ícone de uma skill pelo assunto do nome (SQL, testes, PR...), na falta de um rosto. */
const SKILL_ICONES: [RegExp, LucideIcon][] = [
  [/sql|banco|query|consulta/, Database],
  [/test|qa|valid|verific/, FlaskConical],
  [/pull|pr$|^pr-|commit|git|branch/, GitPullRequest],
  [/revis|review|audit/, ScanSearch],
  [/log|kibana|erro|stack|trace/, ScrollText],
  [/agenda|prazo|escala|jornada|horari/, Clock],
  [/parecer|doc|relat|redac|texto/, FileText],
  [/api|xml|json|schema/, Braces],
  [/versao|release|tag/, Tag],
  [/estrutur|pasta|arquivo/, FolderTree],
  [/corre|fix|bug|ajust/, Wrench],
];
const SKILL_TONS = ['#9a55ef', '#2f7fe6', '#17b3a3', '#22c377', '#efb428', '#e45206', '#df2986', '#7c4dff'];
export function skillLook(nome: string): { Icon: LucideIcon; cor: string } {
  const k = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let h = 0;
  for (let i = 0; i < k.length; i++) h = (h * 37 + k.charCodeAt(i)) >>> 0;
  return { Icon: SKILL_ICONES.find(([re]) => re.test(k))?.[1] ?? Sparkles, cor: SKILL_TONS[h % SKILL_TONS.length]! };
}

/** Ladrilho de uma skill: o ícone do assunto num quadrado com a cor do nome (os agentes têm rosto; as skills, ferramenta). */
export function SkillGlyph({ nome, size = 46, className }: { nome: string; size?: number; className?: string }) {
  const { Icon, cor } = skillLook(nome);
  return (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center overflow-hidden', className)}
      style={{
        width: size, height: size, borderRadius: Math.round(size * 0.3), color: cor,
        background: `radial-gradient(120% 120% at 0% 0%, color-mix(in srgb, ${cor} 34%, var(--surface)), color-mix(in srgb, ${cor} 9%, var(--surface)) 70%)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${cor} 34%, transparent), inset 0 1px 0 rgb(255 255 255 / 0.07)`,
      }}>
      <Icon style={{ width: Math.round(size * 0.46), height: Math.round(size * 0.46) }} strokeWidth={size > 60 ? 1.6 : 1.9} />
    </span>
  );
}

/** Estante de skills: os ladrilhos encavalados, como os rostos dos agentes. */
export function GlyphShelf({ nomes, size = 26, max = 5, vazio }: { nomes: string[]; size?: number; max?: number; vazio?: ReactNode }) {
  if (!nomes.length) return <>{vazio ?? null}</>;
  return (
    <span className="flex items-center">
      {nomes.slice(0, max).map((n, i) => (
        <span key={n} className="rounded-[9px] bg-surface ring-2 ring-surface" style={{ marginLeft: i ? -Math.round(size * 0.22) : 0, zIndex: max - i }}>
          <SkillGlyph nome={n} size={size} />
        </span>
      ))}
    </span>
  );
}

/** Estante de um tipo: rostos (agentes) ou ladrilhos (skills). */
export function LookShelf({ tipo, looks, size, vazio }: { tipo: HubTipo; looks: HubLook[]; size?: number; vazio?: ReactNode }) {
  return tipo === 'skill' ? <GlyphShelf nomes={looks.map((l) => l.nome)} size={size} vazio={vazio} /> : <FaceShelf rostos={looks} size={size} vazio={vazio} />;
}

/** Avatar de um item do hub: o rosto do agente ou o ladrilho da skill. */
export function ItemAvatar({ item, size = 46, live, follow }: { item: { tipo: HubTipo; nome: string; rosto?: string; cor?: string; humor?: string }; size?: number; live?: boolean; follow?: boolean }) {
  return item.tipo === 'skill'
    ? <SkillGlyph nome={item.nome} size={size} />
    : <AgentFace name={item.nome} rosto={item.rosto} cor={item.cor} humor={item.humor} size={size} live={live} follow={follow} />;
}

const BADGE_ICON: Record<HubBadge, ReactNode> = {
  'em-alta': <Flame />, novo: <Sparkles />, 'bem-avaliado': <Star />, atualizado: <TrendingUp />,
};
const BADGE_TOM: Record<HubBadge, string> = {
  'em-alta': 'bg-danger/12 text-danger-text', novo: 'bg-accent/15 text-accent-text', 'bem-avaliado': 'bg-warning/12 text-warning', atualizado: 'bg-success/12 text-success',
};

export function Badge({ b }: { b: HubBadge }) {
  return (
    <span className={cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium [&_svg]:size-3', BADGE_TOM[b])}>
      {BADGE_ICON[b]}{HUB_BADGE_LABEL[b]}
    </span>
  );
}

/** Situação nesta máquina: instalado (em dia) ou com versão nova. */
export function InstallChip({ id, versao }: { id: string; versao: number }) {
  const hub = useHub();
  const inst = hub.instalado(id);
  if (!inst) return null;
  return inst.versao < versao ? (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-accent/15 px-1.5 text-[11px] font-medium text-accent-text" title={`Você tem a v${inst.versao}`}>
      <ArrowUpCircle className="size-3" /> v{versao} disponível
    </span>
  ) : (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-success/12 px-1.5 text-[11px] font-medium text-success">
      <CheckCircle2 className="size-3" /> Instalado
    </span>
  );
}

/** Card de um agente ou skill do hub (vitrine e pasta de produto). */
/** `espacoMenu`: deixa o canto de cima livre para o botão de opções que a tela põe por cima do card. */
export function ItemCard({ a, onClick, produto, espacoMenu }: { a: HubItemSummary; onClick: () => void; produto?: { id: string; nome: string }; espacoMenu?: boolean }) {
  const badges = badgesOf(a);
  const instalado = useHub().instalado(a.id);
  return (
    <button onClick={onClick}
      className="group fade-up flex min-w-0 flex-1 flex-col gap-3 rounded-[14px] border border-border bg-surface p-4 text-left transition-[background-color,transform,box-shadow] hover:-translate-y-px hover:bg-surface-hover hover:shadow-lg hover:shadow-black/30">
      <span className={cn('flex min-w-0 items-center gap-3', espacoMenu && 'pr-7')}>
        <ItemAvatar item={a} size={46} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <strong className="truncate text-md font-semibold leading-5" title={a.titulo ?? a.nome}>{a.titulo ?? a.nome}</strong>
          <span className="flex min-w-0 items-center gap-1 text-xs text-text-muted">
            <span className="truncate">{a.autorNome}</span>
            <span className="text-text-dim">·</span>
            <span className="shrink-0 tabular-nums">v{a.versao}</span>
          </span>
          {produto && (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-text-dim">
              <span className="size-1.5 shrink-0 rounded-full" style={{ background: productColor(produto.id) }} />
              <span className="truncate">{produto.nome}</span>
            </span>
          )}
        </span>
      </span>
      <span className="line-clamp-2 min-h-9 text-sm leading-[18px] text-text-secondary">{a.resumo}</span>
      <span className="-mt-1 flex flex-wrap gap-1">
        {a.tipo === 'agente'
          ? <span className="inline-flex h-5 items-center rounded-full bg-white/6 px-1.5 text-[11px] text-text-muted">{ENGINE_LABEL[a.motor]}</span>
          : a.titulo && <span className="inline-flex h-5 items-center rounded-full bg-white/6 px-1.5 font-mono text-[11px] text-text-muted" title="Nome da skill (o que vai em skills: no agente)">{a.nome}</span>}
        {badges.map((b) => <Badge key={b} b={b} />)}
        {a.scripts && <span className="inline-flex h-5 items-center gap-1 rounded-full bg-white/6 px-1.5 text-[11px] text-text-muted" title={a.tipo === 'agente' ? 'Leva scripts nas skills' : 'Leva scripts'}><Terminal className="size-3" />scripts</span>}
      </span>
      <span className="mt-auto flex items-center gap-3 border-t border-border pt-3 text-xs text-text-muted">
        {a.votos ? (
          <span className="flex items-center gap-1.5"><Stars valor={a.nota} size={12} /><span className="tabular-nums text-text-secondary">{a.nota.toFixed(1).replace('.', ',')}</span><span className="tabular-nums">({a.votos})</span></span>
        ) : <span className="text-text-dim">sem notas</span>}
        <span className="flex items-center gap-1 tabular-nums" title="Instalações"><Download className="size-3.5" />{fmtNum(a.instalacoes)}</span>
        {a.comentarios > 0 && <span className="flex items-center gap-1 tabular-nums" title="Comentários"><MessageSquare className="size-3.5" />{a.comentarios}</span>}
        <span className="ml-auto flex items-center gap-1.5">
          <InstallChip id={a.id} versao={a.versao} />
          {!instalado && <span className="text-text-dim">{since(a.atualizadoEm)}</span>}
        </span>
      </span>
    </button>
  );
}

/** Esqueleto de card enquanto a lista chega. */
export function CardSkeleton() {
  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-border bg-surface p-4">
      <div className="flex items-center gap-3">
        <div className="pulse size-[46px] rounded-full bg-white/6" />
        <div className="flex flex-1 flex-col gap-1.5"><div className="pulse h-3.5 w-2/3 rounded bg-white/6" /><div className="pulse h-3 w-1/3 rounded bg-white/5" /></div>
      </div>
      <div className="pulse h-3 w-full rounded bg-white/5" />
      <div className="pulse h-3 w-4/5 rounded bg-white/5" />
    </div>
  );
}

/** Título de seção da vitrine: ícone, nome e uma ação à direita. */
export function ShelfTitle({ icon, children, action }: { icon: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-0.5">
      <span className="flex size-6 items-center justify-center rounded-md bg-white/6 text-text-muted [&_svg]:size-3.5">{icon}</span>
      <h3 className="text-sm font-semibold text-text">{children}</h3>
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}
