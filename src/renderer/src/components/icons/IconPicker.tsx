import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Popover as P } from 'radix-ui';
import { Check, Search, X } from 'lucide-react';
import {
  CURATED_ICONS, ICON_GROUP_LABEL, ICON_GROUPS, iconLabel, resolveErrorIcon, SEVERITY_DEFAULT_ICON, SEVERITY_LABEL,
  type IconGroup, type IconName, type Severity,
} from '../../../../shared/icons';
import { cn, errMsg } from '@/lib/utils';
import { ICON_COMPONENTS, SEVERITY_TINT, setErrorIcon, useIconPrefs } from '@/lib/icons';

// Seletor de ícone do conjunto curado (src/shared/icons.ts): busca, grade por grupo e a opção "Padrão".
// Teclado: setas andam pela grade, Enter/Espaço escolhem, Esc fecha; na busca, Enter pega o primeiro e a seta para baixo entra na grade.

const COLUNAS = 8;

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export interface IconPickerPadrao {
  /** Nome da opção sem escolha (ex.: "Pela severidade", "Iniciais"). */
  rotulo: string;
  detalhe?: string;
  /** Como fica sem escolha (o ícone ou as iniciais). */
  preview?: ReactNode;
  /** O padrão é o que vale agora? Sem isto: quando não há `value` (ex.: falso com uma imagem escolhida). */
  ativo?: boolean;
}

export interface IconPickerPanelProps {
  /** Nome escolhido; vazio = padrão. */
  value?: string | null;
  /** null = voltar ao padrão. */
  onPick: (nome: IconName | null) => void;
  /** Grupos mostrados, nesta ordem (padrão: todos). */
  grupos?: IconGroup[];
  padrao?: IconPickerPadrao;
  /** Acima da busca (ex.: escolher se vale para o erro ou para o tipo). */
  header?: ReactNode;
  /** Abaixo da grade (ex.: enviar imagem). */
  footer?: ReactNode;
  /** Cor dos ícones da grade (classe de texto). */
  tint?: string;
  searchRef?: RefObject<HTMLInputElement | null>;
}

/** Conteúdo do seletor, sem o popover: para montar dentro de outro painel. */
export function IconPickerPanel({ value, onPick, grupos = ICON_GROUPS, padrao, header, footer, tint, searchRef }: IconPickerPanelProps) {
  const [q, setQ] = useState('');
  const [ativo, setAtivo] = useState(0);
  const botoes = useRef<(HTMLButtonElement | null)[]>([]);
  const busca = useRef<HTMLInputElement>(null);
  const inputRef = searchRef ?? busca;
  const termo = semAcento(q.trim());
  const padraoAtivo = padrao?.ativo ?? !value;

  // Grupos visíveis, a lista plana (ordem do Tab e das setas) e as linhas da grade.
  const { secoes, plano, linhas } = useMemo(() => {
    const secoes = grupos.map((g) => ({
      grupo: g,
      itens: CURATED_ICONS.filter((i) => i.grupo === g && (!termo || semAcento(`${i.rotulo} ${i.nome}`).includes(termo))).map((i) => i.nome as IconName),
    })).filter((s) => s.itens.length);
    const plano = secoes.flatMap((s) => s.itens);
    const linhas: number[][] = [];
    let base = 0;
    for (const s of secoes) {
      for (let i = 0; i < s.itens.length; i += COLUNAS) linhas.push(s.itens.slice(i, i + COLUNAS).map((_, j) => base + i + j));
      base += s.itens.length;
    }
    return { secoes, plano, linhas };
  }, [grupos, termo]);

  // O item que recebe o Tab: o escolhido, se está na lista; senão o primeiro.
  useEffect(() => {
    const i = value ? plano.indexOf(value as IconName) : -1;
    setAtivo(i >= 0 ? i : 0);
  }, [plano, value]);

  const focar = (i: number) => {
    const alvo = Math.max(0, Math.min(plano.length - 1, i));
    setAtivo(alvo);
    botoes.current[alvo]?.focus();
  };

  const navegar = (e: KeyboardEvent<HTMLDivElement>) => {
    const atual = botoes.current.indexOf(e.target as HTMLButtonElement);
    if (atual < 0) return;
    const r = linhas.findIndex((l) => l.includes(atual));
    const c = linhas[r]!.indexOf(atual);
    const vertical = (dr: number) => {
      const l = linhas[r + dr];
      if (l) focar(l[Math.min(c, l.length - 1)]!);
      else if (dr < 0) inputRef.current?.focus();
    };
    const acoes: Record<string, () => void> = {
      ArrowRight: () => focar(atual + 1),
      ArrowLeft: () => focar(atual - 1),
      ArrowDown: () => vertical(1),
      ArrowUp: () => vertical(-1),
      Home: () => focar(0),
      End: () => focar(plano.length - 1),
    };
    const acao = acoes[e.key];
    if (acao) {
      e.preventDefault();
      acao();
    }
  };

  let indice = -1;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}
      <div className="mx-3 mt-3 flex h-8 shrink-0 items-center gap-2 rounded-md border border-border-strong bg-black/20 px-2.5 focus-within:border-text-dim">
        <Search className="size-3.5 shrink-0 text-text-dim" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && termo && plano[0]) { e.preventDefault(); onPick(plano[0]); }
            if (e.key === 'ArrowDown' && plano.length) { e.preventDefault(); focar(ativo); }
          }}
          placeholder="Buscar ícone"
          aria-label="Buscar ícone"
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-text-dim"
        />
        {q && <button onClick={() => { setQ(''); inputRef.current?.focus(); }} aria-label="Limpar busca" className="text-text-dim hover:text-text"><X className="size-3.5" /></button>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2">
        {padrao && !termo && (
          <button onClick={() => onPick(null)} aria-pressed={padraoAtivo}
            className={cn('mb-1 flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
              padraoAtivo ? 'bg-white/[0.06]' : 'hover:bg-surface-hover')}>
            {padrao.preview && <span className="flex size-7 shrink-0 items-center justify-center">{padrao.preview}</span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-text">{padrao.rotulo}</span>
              {padrao.detalhe && <span className="block truncate text-xs text-text-muted">{padrao.detalhe}</span>}
            </span>
            {padraoAtivo && <Check className="size-4 shrink-0 text-text" />}
          </button>
        )}
        <div onKeyDown={navegar}>
          {secoes.map((s) => (
            <div key={s.grupo} role="group" aria-label={ICON_GROUP_LABEL[s.grupo]} className="mt-1.5">
              <p className="px-0.5 pb-1 text-xs font-medium text-text-muted">{ICON_GROUP_LABEL[s.grupo]}</p>
              <div className="grid grid-cols-8 gap-1">
                {s.itens.map((nome) => {
                  const i = ++indice;
                  const Icon = ICON_COMPONENTS[nome];
                  const rotulo = iconLabel(nome) ?? nome;
                  const escolhido = value === nome;
                  return (
                    <button
                      key={nome}
                      ref={(el) => { botoes.current[i] = el; }}
                      tabIndex={i === ativo ? 0 : -1}
                      onClick={() => onPick(nome)}
                      onFocus={() => setAtivo(i)}
                      title={rotulo}
                      aria-label={rotulo}
                      aria-pressed={escolhido}
                      className={cn('flex size-8 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
                        escolhido ? 'bg-accent/15 text-accent-text ring-1 ring-inset ring-accent/40' : cn('hover:bg-surface-hover', tint ?? 'text-text-secondary'))}
                    >
                      <Icon className="size-4" aria-hidden />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {!plano.length && <p className="px-1 py-4 text-center text-sm text-text-muted">Nenhum ícone com esse nome.</p>}
      </div>
      {footer && <div className="shrink-0 border-t border-border-strong px-3 py-2.5">{footer}</div>}
    </div>
  );
}

const CONTEUDO = 'pop z-50 flex max-h-[min(500px,var(--radix-popover-content-available-height))] w-[320px] flex-col overflow-hidden rounded-card border border-border-strong bg-surface-raised shadow-2xl shadow-black/60 outline-none';

/**
 * Seletor de ícone num popover. `children` é o botão que abre. A escolha sai por `onChange`
 * (null = "Padrão"); o popover fecha sozinho depois de escolher.
 */
export function IconPicker({ value, onChange, children, titulo, align = 'start', side, open: abertoFora, onOpenChange, ...panel }: Omit<IconPickerPanelProps, 'onPick' | 'searchRef'> & {
  onChange: (nome: IconName | null) => void;
  children: ReactNode;
  /** Título no topo do popover. */
  titulo?: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** Controle de fora (opcional): por exemplo, para não fechar enquanto uma imagem é enviada. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [abertoDentro, setAbertoDentro] = useState(false);
  const aberto = abertoFora ?? abertoDentro;
  const setAberto = (v: boolean) => { if (abertoFora === undefined) setAbertoDentro(v); onOpenChange?.(v); };
  const busca = useRef<HTMLInputElement>(null);
  return (
    <P.Root open={aberto} onOpenChange={setAberto}>
      <P.Trigger asChild>{children}</P.Trigger>
      <P.Portal>
        <P.Content align={align} side={side} sideOffset={6} collisionPadding={10} className={CONTEUDO}
          onOpenAutoFocus={(e) => { e.preventDefault(); busca.current?.focus(); }}>
          <IconPickerPanel
            {...panel}
            value={value}
            searchRef={busca}
            header={titulo || panel.header ? <>{titulo && <p className="px-3.5 pt-3 text-sm font-semibold">{titulo}</p>}{panel.header}</> : undefined}
            onPick={(nome) => { onChange(nome); setAberto(false); }}
          />
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

/**
 * Ícone de um erro: o escolhido para a assinatura, senão o do tipo (exceção raiz), senão o padrão da
 * severidade. A cor vem da severidade; o título diz de onde veio o ícone.
 */
export function ErrorIcon({ assinatura, tipo, severidade = 'media', className }: {
  assinatura?: string;
  tipo?: string;
  severidade?: Severity;
  className?: string;
}) {
  const prefs = useIconPrefs();
  const { nome, origem } = resolveErrorIcon(prefs, { assinatura, tipo, severidade });
  const Icon = ICON_COMPONENTS[nome];
  const titulo = origem === 'assinatura'
    ? `${iconLabel(nome)}: ícone escolhido para este erro`
    : origem === 'tipo'
      ? `${iconLabel(nome)}: ícone escolhido para o tipo ${tipo}`
      : `Severidade ${SEVERITY_LABEL[severidade].toLowerCase()} (ícone padrão)`;
  return (
    <span role="img" aria-label={titulo} title={titulo} className="inline-flex shrink-0">
      <Icon aria-hidden className={cn('size-4', SEVERITY_TINT[severidade], className)} />
    </span>
  );
}

/**
 * Botão com o ícone de um erro que abre o seletor. Com `tipo`, dá para escolher se o ícone vale só para
 * este erro (assinatura) ou para todos os erros desse tipo. `children` troca o botão padrão.
 */
export function ErrorIconPicker({ assinatura, tipo, severidade = 'media', className, children, align = 'start', side }: {
  assinatura: string;
  tipo?: string;
  severidade?: Severity;
  /** Classe do ícone no botão padrão. */
  className?: string;
  children?: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  const prefs = useIconPrefs();
  const [aberto, setAberto] = useState(false);
  const [escopo, setEscopo] = useState<'assinatura' | 'tipo'>('assinatura');
  const [falha, setFalha] = useState<string>();
  const busca = useRef<HTMLInputElement>(null);
  const doErro = prefs.erros[assinatura];
  const doTipo = tipo ? prefs.tipos[tipo] : undefined;

  useEffect(() => {
    if (!aberto) return;
    setFalha(undefined);
    setEscopo(!doErro && doTipo ? 'tipo' : 'assinatura');
    // Só ao abrir: depois quem manda é a escolha na tela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const porTipo = escopo === 'tipo' && !!tipo;
  const padraoNome = porTipo || !doTipo ? SEVERITY_DEFAULT_ICON[severidade] : resolveErrorIcon(prefs, { tipo, severidade }).nome;
  const PadraoIcon = ICON_COMPONENTS[padraoNome];

  async function escolher(nome: IconName | null) {
    try {
      setFalha(undefined);
      await setErrorIcon(porTipo ? { tipo: tipo! } : { assinatura }, nome);
      setAberto(false);
    } catch (e) {
      setFalha(errMsg(e));
    }
  }

  return (
    <P.Root open={aberto} onOpenChange={setAberto}>
      <P.Trigger asChild>
        {children ?? (
          <button aria-label="Trocar o ícone do erro" title="Trocar o ícone do erro"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-accent/50 data-[state=open]:bg-surface-hover">
            <ErrorIcon assinatura={assinatura} tipo={tipo} severidade={severidade} className={className} />
          </button>
        )}
      </P.Trigger>
      <P.Portal>
        <P.Content align={align} side={side} sideOffset={6} collisionPadding={10} className={CONTEUDO}
          onOpenAutoFocus={(e) => { e.preventDefault(); busca.current?.focus(); }}>
          <IconPickerPanel
            value={porTipo ? doTipo : doErro}
            onPick={(nome) => void escolher(nome)}
            searchRef={busca}
            tint={SEVERITY_TINT[severidade]}
            header={
              <div className="px-3.5 pt-3">
                <p className="text-sm font-semibold">Ícone do erro</p>
                {tipo && (
                  <div role="group" aria-label="Vale para" className="mt-2 flex h-7 items-center rounded-full border border-border-strong p-0.5">
                    {([['assinatura', 'Só este erro'], ['tipo', 'Todo o tipo']] as const).map(([id, rotulo]) => (
                      <button key={id} aria-pressed={escopo === id} onClick={() => setEscopo(id)}
                        title={id === 'tipo' ? tipo : undefined}
                        className={cn('h-full flex-1 rounded-full px-2.5 text-xs transition-colors', escopo === id ? 'bg-surface-hover text-text' : 'text-text-muted hover:text-text')}>
                        {rotulo}
                      </button>
                    ))}
                  </div>
                )}
                {porTipo && <p className="mt-1.5 truncate text-[11px] text-text-dim" title={tipo}>Vale para todos os erros {tipo}</p>}
              </div>
            }
            padrao={{
              rotulo: 'Padrão',
              detalhe: !porTipo && doTipo ? 'Usa o ícone escolhido para o tipo' : `Pela severidade (${SEVERITY_LABEL[severidade].toLowerCase()})`,
              preview: <PadraoIcon className={cn('size-4', SEVERITY_TINT[severidade])} aria-hidden />,
            }}
            footer={falha ? <p className="text-xs text-danger-text">{falha}</p> : undefined}
          />
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
