import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Popover as P } from 'radix-ui';
import { Check, ChevronDown, RefreshCw, Search, UserRound, Workflow as WorkflowIcon } from 'lucide-react';
import type { AccountInfo, ChatTarget, Config, EngineName, ModelInfo } from '../../../shared/api';
import { cn } from '@/lib/utils';
import { effortLabel, findModel, loadModels, modelLabel, useModels } from '@/lib/models';
import { Avatar } from './ui/avatar';
import { MenuContent, MenuItem, MenuLabel, MenuRoot, MenuSeparator, MenuTrigger } from './ui/menu';
import { EngineIcon, ENGINE_LABEL } from './EngineDot';
import { findItem, folderLabel, samePath, useFolders } from '@/lib/folders';

export const targetKey = (t: ChatTarget) => `${t.tipo}:${'motor' in t ? t.motor : t.nome}${'pasta' in t && t.pasta ? `@${t.pasta.replace(/\\/g, '/').toLowerCase()}` : ''}`;

/** O item do menu é o alvo atual? Alvo antigo sem pasta: o item que responde de fato (o da pasta de contexto primeiro). */
const isCurrent = <T extends { nome: string; origem?: string }>(value: ChatTarget, tipo: 'agente' | 'workflow', item: T, list: T[], contexto?: string) =>
  value.tipo === tipo && value.nome === item.nome && (value.pasta ? samePath(value.pasta, item.origem) : findItem(list, value.nome, contexto) === item);

/** Menu de quem responde no chat: agentes, workflows ou o CLI direto. */
export function TargetMenu({ config, value, onChange, children, align = 'start', side, plan = true, pasta }: {
  config: Config | null;
  value: ChatTarget;
  onChange: (t: ChatTarget) => void;
  children: ReactNode;
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  /** Mostrar o modo Planejar (não serve para execução sem ninguém olhando, como a agenda). */
  plan?: boolean;
  /** Pasta onde um alvo sem pasta é resolvido (a do projeto da conversa). */
  pasta?: string;
}) {
  const cur = targetKey(value);
  const { folders, projects } = useFolders();
  // Nome repetido em mais de uma pasta: a pasta aparece ao lado para diferenciar.
  const repetido = (list: { nome: string }[], nome: string) => list.filter((x) => x.nome === nome).length > 1;
  const pastaDe = (origem?: string) => folderLabel(folders, projects, origem);
  return (
    <MenuRoot>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align={align} side={side} className="w-[340px] max-h-[min(680px,var(--radix-dropdown-menu-content-available-height))]">
        {!!config?.agents.length && <MenuLabel>Agentes</MenuLabel>}
        {config?.agents.map((a) => (
          <MenuItem key={a.arquivo} large icon={<Avatar name={a.nome} size={24} />} checked={isCurrent(value, 'agente', a, config.agents, pasta)}
            hint={repetido(config.agents, a.nome) ? `${pastaDe(a.origem)} · ${ENGINE_LABEL[a.motor]}` : ENGINE_LABEL[a.motor]}
            onSelect={() => onChange({ tipo: 'agente', nome: a.nome, ...(a.origem ? { pasta: a.origem } : {}) })}>{a.titulo ?? a.nome}</MenuItem>
        ))}
        {!!config?.workflows.length && <><MenuSeparator /><MenuLabel>Workflows</MenuLabel></>}
        {config?.workflows.map((w) => (
          <MenuItem key={w.arquivo} icon={<WorkflowIcon />} checked={isCurrent(value, 'workflow', w, config.workflows, pasta)}
            hint={repetido(config.workflows, w.nome) ? `${pastaDe(w.origem)} · ${w.passos.length} passos` : `${w.passos.length} passos`}
            onSelect={() => onChange({ tipo: 'workflow', nome: w.nome, ...(w.origem ? { pasta: w.origem } : {}) })}>{w.nome}</MenuItem>
        ))}
        {plan && (
          <>
            <MenuSeparator />
            <MenuLabel>Planejar</MenuLabel>
            {ENGINES.map((m) => (
              <MenuItem key={m} icon={<EngineIcon motor={m} />} checked={cur === `planejar:${m}`}
                onSelect={() => onChange({ tipo: 'planejar', motor: m })}>Planejar com {ENGINE_LABEL[m]}</MenuItem>
            ))}
          </>
        )}
        <MenuSeparator />
        <MenuLabel>Sem agente</MenuLabel>
        {(['claude', 'codex'] as EngineName[]).map((m) => (
          <MenuItem key={m} icon={<EngineIcon motor={m} />} checked={cur === `direto:${m}`} onSelect={() => onChange({ tipo: 'direto', motor: m })}>
            {ENGINE_LABEL[m]} direto
          </MenuItem>
        ))}
      </MenuContent>
    </MenuRoot>
  );
}

export interface ModelChoice {
  modelo?: string;
  esforco?: string;
}

const ENGINES: EngineName[] = ['claude', 'codex'];

/**
 * Seletor de modelo: motores num trilho à esquerda, busca, modelos com versão e descrição,
 * e o esforço no rodapé (só os níveis que o modelo escolhido aceita).
 */
export function ModelPicker({ motor, value, fallback, fallbackMotor, fallbackFrom = 'do agente', onChange, onMotorChange, disabled, align = 'end', variant = 'pill', className }: {
  motor: EngineName;
  value: ModelChoice;
  /** O que vale quando nada foi escolhido aqui (o modelo e o esforço do agente). */
  fallback?: ModelChoice;
  /** Motor do fallback (padrão: o próprio). Em outro motor ele não vale, mas o Padrão desse motor continua mostrando de onde vem. */
  fallbackMotor?: EngineName;
  fallbackFrom?: string;
  onChange: (v: ModelChoice) => void;
  /** Sem isto, o motor fica fixo (vem do agente). */
  onMotorChange?: (m: EngineName, v: ModelChoice) => void;
  disabled?: boolean;
  align?: 'start' | 'end';
  variant?: 'pill' | 'field';
  className?: string;
}) {
  const catalog = useModels();
  const [open, setOpen] = useState(false);
  const [rail, setRail] = useState<EngineName>(motor);
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setRail(motor);
      setQ('');
    }
  }, [open, motor]);

  const fbMotor = fallbackMotor ?? motor;
  const fb = fbMotor === motor ? fallback : undefined;
  const list = catalog[motor];
  const effModel = value.modelo ?? fb?.modelo;
  const effEffort = value.esforco ?? fb?.esforco;
  const info = findModel(list, effModel);
  const label = effModel ? modelLabel(list, effModel) : modelLabel(list, undefined);

  const choose = (m: EngineName, modelo: string | undefined) => {
    const next = m === motor ? findModel(catalog[m], modelo ?? fb?.modelo) : findModel(catalog[m], modelo);
    // Esforço que o novo modelo não aceita volta para o padrão.
    const esforco = value.esforco && next?.esforcos.includes(value.esforco) ? value.esforco : undefined;
    if (m !== motor) onMotorChange?.(m, { modelo, esforco: undefined });
    else onChange({ modelo, esforco });
  };

  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger asChild disabled={disabled}>
        <button
          title={`${ENGINE_LABEL[motor]} · ${label}${effEffort ? ` · esforço ${effortLabel(effEffort).toLowerCase()}` : ''}`}
          className={cn(
            'flex min-w-0 items-center gap-1.5 text-xs font-[470] transition-colors disabled:opacity-50',
            variant === 'pill' ? 'rounded-md' : 'rounded-full',
            variant === 'pill'
              ? 'h-7 pl-2 pr-[9px] leading-[18px] text-text-secondary hover:bg-surface-hover data-[state=open]:bg-surface-hover'
              : 'h-8 border border-border-strong bg-black/10 px-3 text-text hover:bg-surface-hover data-[state=open]:bg-surface-hover',
            className,
          )}
        >
          <EngineIcon motor={motor} />
          <span className="truncate">{label}</span>
          {!value.modelo && fb?.modelo && <span className="shrink-0 text-text-dim">· {fallbackFrom}</span>}
          {effEffort && (
            variant === 'pill'
              ? <span className="shrink-0 font-normal text-text-muted">{effortLabel(effEffort)}</span>
              : <span className="shrink-0 rounded-full bg-white/[0.07] px-1.5 text-[11px] leading-[18px] text-text-muted">{effortLabel(effEffort)}</span>
          )}
          <ChevronDown className="size-3.5 shrink-0 text-text-muted" />
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          align={align}
          sideOffset={8}
          collisionPadding={10}
          onOpenAutoFocus={(e) => { e.preventDefault(); search.current?.focus(); }}
          className="pop z-50 flex h-[min(440px,var(--radix-popover-content-available-height))] w-[min(560px,calc(100vw-20px))] overflow-hidden rounded-card border border-border-strong bg-surface-raised shadow-2xl shadow-black/60 outline-none"
        >
          {/* Trilho de motores */}
          <div className="flex w-[56px] shrink-0 flex-col items-center gap-1.5 border-r border-border-strong bg-black/15 py-2.5">
            {ENGINES.map((m) => {
              const locked = m !== motor && !onMotorChange;
              return (
                <button
                  key={m}
                  disabled={locked}
                  onClick={() => setRail(m)}
                  title={locked ? `${ENGINE_LABEL[m]}: o motor vem do agente` : ENGINE_LABEL[m]}
                  className={cn(
                    'relative flex size-10 items-center justify-center rounded-[11px] transition-colors disabled:opacity-30',
                    rail === m ? 'bg-surface-hover ring-1 ring-border-strong' : 'hover:bg-white/[0.05]',
                  )}
                >
                  <EngineIcon motor={m} className="size-5" />
                  {m === motor && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full border-2 border-surface-raised bg-accent" />}
                </button>
              );
            })}
            <button
              title="Atualizar a lista de modelos"
              onClick={async () => { setRefreshing(true); await loadModels(true); setRefreshing(false); }}
              className="mt-auto flex size-8 items-center justify-center rounded-md text-text-dim hover:bg-white/[0.05] hover:text-text"
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
            </button>
          </div>

          <ModelPanel
            key={rail}
            motor={rail}
            list={catalog[rail]}
            q={q}
            setQ={setQ}
            searchRef={search}
            selected={rail === motor ? value.modelo : '\u0000'}
            fallback={rail === fbMotor ? fallback : undefined}
            fallbackFrom={fallbackFrom}
            onPick={(id) => choose(rail, id)}
            effort={rail === motor ? { info, value: value.esforco, fallback: fb?.esforco, onChange: (e) => onChange({ modelo: value.modelo, esforco: e }) } : undefined}
            onClose={() => setOpen(false)}
          />
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

function ModelPanel({ motor, list, q, setQ, searchRef, selected, fallback, fallbackFrom, onPick, effort, onClose }: {
  motor: EngineName;
  list: ModelInfo[];
  q: string;
  setQ: (s: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  /** Modelo escolhido aqui (undefined = padrão). */
  selected?: string;
  fallback?: ModelChoice;
  fallbackFrom: string;
  onPick: (id: string | undefined) => void;
  effort?: { info?: ModelInfo; value?: string; fallback?: string; onChange: (e: string | undefined) => void };
  onClose: () => void;
}) {
  const term = q.trim().toLowerCase();
  const padrao = list.find((m) => m.padrao);
  const models = useMemo(
    () => list.filter((m) => !m.padrao && (!term || `${m.nome} ${m.versao ?? ''} ${m.id} ${m.descricao ?? ''}`.toLowerCase().includes(term))),
    [list, term],
  );
  const exact = list.some((m) => m.id.toLowerCase() === term);
  const isSel = (id: string | undefined) => selected !== '\u0000' && (selected ?? undefined) === id;

  const defaultDesc = fallback?.modelo
    ? `${fallbackFrom}: ${modelLabel(list, fallback.modelo)}`
    : padrao?.versao ? `O que o CLI usar · hoje ${padrao.versao}` : 'O que o CLI usar';

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-baseline gap-2 px-3.5 pb-2 pt-3">
        <strong className="text-md font-semibold">{ENGINE_LABEL[motor]}</strong>
        <span className="truncate text-xs text-text-muted">
          {list.length ? `${list.filter((m) => !m.padrao).length} modelos da sua conta` : 'Carregando modelos…'}
        </span>
      </div>
      <div className="mx-3 flex h-8 items-center gap-2 rounded-md border border-border-strong bg-black/20 px-2.5 focus-within:border-text-dim">
        <Search className="size-3.5 shrink-0 text-text-dim" />
        <input
          ref={searchRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const first = models[0];
              if (term && !exact && !first) onPick(q.trim());
              else if (first) onPick(first.id);
            }
          }}
          placeholder="Buscar modelo"
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-text-dim"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {!term && (
          <ModelRow name="Padrão" desc={defaultDesc} checked={isSel(undefined)} onClick={() => onPick(undefined)} />
        )}
        {models.map((m) => (
          <ModelRow key={m.id} name={m.nome} versao={m.versao} desc={m.descricao} checked={isSel(m.id)} onClick={() => onPick(m.id)} />
        ))}
        {term && !exact && (
          <ModelRow name={`Usar “${q.trim()}”`} desc="Nome ou alias aceito pelo CLI" onClick={() => onPick(q.trim())} />
        )}
        {!list.length && !term && (
          <p className="px-2.5 py-3 text-sm text-text-muted">Perguntando ao {ENGINE_LABEL[motor]} quais modelos a conta tem…</p>
        )}
      </div>

      <div className="flex h-12 shrink-0 items-center gap-3 border-t border-border-strong px-3.5">
        <span className="text-sm font-medium text-text-secondary">Esforço</span>
        {effort ? (
          effort.info?.esforcos.length ? (
            <MenuRoot>
              <MenuTrigger asChild>
                <button className="ml-auto flex h-7 items-center gap-1.5 rounded-md border border-border-strong bg-black/15 px-2.5 text-sm hover:bg-surface-hover data-[state=open]:bg-surface-hover">
                  {effort.value ? effortLabel(effort.value) : effort.fallback ? `${effortLabel(effort.fallback)} · ${fallbackFrom}` : `Padrão${effort.info.esforcoPadrao ? ` · ${effortLabel(effort.info.esforcoPadrao)}` : ''}`}
                  <ChevronDown className="size-3.5 text-text-muted" />
                </button>
              </MenuTrigger>
              <MenuContent align="end" side="top" className="min-w-[180px]">
                <MenuItem checked={!effort.value} hint={effort.fallback ? fallbackFrom : effort.info.esforcoPadrao ? effortLabel(effort.info.esforcoPadrao) : 'do CLI'}
                  onSelect={() => { effort.onChange(undefined); onClose(); }}>Padrão</MenuItem>
                <MenuSeparator />
                {effort.info.esforcos.map((e) => (
                  <MenuItem key={e} checked={effort.value === e} onSelect={() => { effort.onChange(e); onClose(); }}>{effortLabel(e)}</MenuItem>
                ))}
              </MenuContent>
            </MenuRoot>
          ) : (
            <span className="ml-auto text-xs text-text-muted">{effort.info ? 'Este modelo não tem ajuste de esforço' : 'Escolha um modelo da lista'}</span>
          )
        ) : (
          <span className="ml-auto text-xs text-text-muted">Escolha um modelo para trocar de motor</span>
        )}
      </div>
    </div>
  );
}

function ModelRow({ name, versao, desc, checked, onClick }: { name: string; versao?: string; desc?: string; checked?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn('flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-[7px] text-left transition-colors', checked ? 'bg-white/[0.06]' : 'hover:bg-surface-hover')}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium text-text">{name}</span>
          {versao && <span className="shrink-0 rounded-xs bg-white/[0.07] px-1 text-[11px] leading-4 text-text-muted">{versao}</span>}
        </span>
        {desc && <span className="block truncate text-xs text-text-muted">{desc}</span>}
      </span>
      {checked && <Check className="size-4 shrink-0 text-text" />}
    </button>
  );
}

const emailCache = new Map<string, string>();

/**
 * Conta que roda este chat: automática (a padrão, com troca perto do limite) ou uma conta fixa do motor.
 * Só aparece quando o motor tem duas contas ou mais. O e-mail vem do status do CLI.
 */
export function AccountPicker({ motor, value, onChange, disabled }: {
  motor: EngineName;
  value?: string;
  onChange: (conta?: string) => void;
  disabled?: boolean;
}) {
  const [contas, setContas] = useState<AccountInfo[]>([]);
  const [emails, setEmails] = useState<Record<string, string>>({});
  useEffect(() => {
    let on = true;
    void window.agentops.accounts().then(async (all) => {
      const list = all.filter((a) => a.motor === motor && !a.maquina);
      if (!on) return;
      setContas(list);
      for (const a of list) {
        const key = `${a.motor}/${a.nome}`;
        let email = emailCache.get(key);
        if (!email) {
          email = (await window.agentops.accountStatus(a.motor, a.nome).catch(() => undefined))?.email;
          if (email) emailCache.set(key, email);
        }
        if (email && on) setEmails((e) => ({ ...e, [a.nome]: email! }));
      }
    }).catch(() => {});
    return () => { on = false; };
  }, [motor]);

  if (contas.length < 2) return null;
  const nome = (n: string) => emails[n] ?? n;
  return (
    <MenuRoot>
      <MenuTrigger asChild disabled={disabled}>
        <button title={value ? `Conta fixa: ${nome(value)}` : 'Conta automática: a padrão, trocando perto do limite'}
          className="no-drag flex h-7 max-w-[200px] items-center gap-1.5 rounded-md px-2 text-xs font-[470] text-text-secondary hover:bg-surface-hover disabled:opacity-50 data-[state=open]:bg-surface-hover">
          <UserRound className="size-3.5 shrink-0" />
          <span className="truncate">{value ? nome(value) : 'Conta automática'}</span>
          <ChevronDown className="size-3.5 shrink-0 text-text-muted" />
        </button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>Conta do {ENGINE_LABEL[motor]}</MenuLabel>
        <MenuItem checked={!value} hint="padrão" onSelect={() => onChange(undefined)}>Automática</MenuItem>
        <MenuSeparator />
        {contas.map((a) => (
          <MenuItem key={a.nome} checked={value === a.nome} hint={emails[a.nome] ? a.nome : undefined} onSelect={() => onChange(a.nome)}>
            {nome(a.nome)}
          </MenuItem>
        ))}
      </MenuContent>
    </MenuRoot>
  );
}
