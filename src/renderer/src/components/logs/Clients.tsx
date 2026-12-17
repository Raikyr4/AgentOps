import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleOff, FileUp, GitCompareArrows, Loader2, Search, Server, Trash2, X,
} from 'lucide-react';
import type { ClientEnvironment, ClientEnvStatus, ClientRow, ClientsView, SignatureSummary } from '../../../../shared/api';
import { CLIENT_ENV_STATUS_LABEL } from '../../../../shared/logs';
import { clientIconKey } from '../../../../shared/icons';
import { cn, errMsg } from '@/lib/utils';
import { Button } from '../ui/button';
import { fmtNum } from './charts';
import { ago, shortType, whereLabel } from './common';
import { ClientBadge, ClientIconEditor } from '../icons/ClientBadge';

const PAGINA = 150;

const STATUS: Record<ClientEnvStatus, { icon: typeof CircleCheck; tom: string }> = {
  ok: { icon: CircleCheck, tom: 'text-success' },
  divergente: { icon: GitCompareArrows, tom: 'text-warning' },
  'sem-atividade': { icon: CircleDashed, tom: 'text-text-muted' },
  'sem-log': { icon: CircleOff, tom: 'text-text-dim' },
};

/** Ponto colorido de cada situação nos filtros. */
const STATUS_PONTO: Record<ClientEnvStatus, string> = { ok: 'bg-success', divergente: 'bg-warning', 'sem-atividade': 'bg-text-muted', 'sem-log': 'bg-text-dim' };

/** Fundo da contagem de erros: roxo mais forte quanto mais erros (escala log, relativa ao maior da lista). */
function calor(n: number, max: number): CSSProperties | undefined {
  if (!n || !max) return undefined;
  const pct = Math.round(8 + 40 * (Math.log1p(n) / Math.log1p(max)));
  return { background: `color-mix(in srgb, var(--accent) ${pct}%, transparent)` };
}

const data = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const dataHora = (iso?: string) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
/** Nome para as iniciais e a cor da marca do cliente: o nome, o alias ou o tenant. */
const nomeDaMarca = (c: ClientRow) => c.nome ?? c.alias ?? c.tenant ?? c.ambiente;

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Clientes com a versão do ambiente em que estão, no estilo de um painel de versões. */
export function ClientsPanel({ view, falha, horas, ambiente, onAmbiente, onOpenAmbiente }: {
  view: ClientsView | null;
  falha?: string;
  horas: number;
  /** Ambiente escolhido na barra lateral: a tabela mostra só os clientes dele. */
  ambiente?: string;
  onAmbiente: (id?: string) => void;
  onOpenAmbiente: (nomeNoLog: string) => void;
}) {
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState<string>();
  const [linha, setLinha] = useState<string>();
  const [status, setStatus] = useState<ClientEnvStatus>();
  const [soComLog, setSoComLog] = useState(false);
  const [aberto, setAberto] = useState<string>();
  const [limite, setLimite] = useState(PAGINA);

  const ambientes = useMemo(() => new Map((view?.ambientes ?? []).map((a) => [a.id, a])), [view]);
  const usaTipos = !!view?.tipos.length;

  const filtrados = useMemo(() => {
    if (!view) return [];
    const termos = semAcento(busca).split(/\s+/).filter(Boolean);
    return view.clientes.filter((c) => {
      if (ambiente && c.ambiente !== ambiente) return false;
      const a = ambientes.get(c.ambiente);
      if (soComLog && c.origem === 'cadastro') return false;
      if (tipo && (usaTipos ? a?.tipo !== tipo : (tipo === 'homologacao') !== !!a?.homologacao)) return false;
      if (linha && a?.versoes[0]?.linha !== linha) return false;
      if (status && a?.status !== status) return false;
      if (!termos.length) return true;
      const alvo = semAcento([c.nome, c.alias, c.tenant, c.ambiente, a?.nome, ...(a?.nomes ?? []), ...(a?.servidores.map((s) => s.host) ?? [])].filter(Boolean).join(' '));
      return termos.every((t) => alvo.includes(t));
    });
  }, [view, ambientes, busca, tipo, linha, status, soComLog, usaTipos, ambiente]);

  useEffect(() => setLimite(PAGINA), [busca, tipo, linha, status, soComLog, ambiente]);
  const escolhido = ambiente ? ambientes.get(ambiente) : undefined;
  const maxErros = useMemo(() => filtrados.reduce((m, c) => Math.max(m, c.erros), 0), [filtrados]);

  if (falha) return <p className="flex items-center gap-1.5 text-sm text-danger-text"><CircleAlert className="size-4" />{falha}</p>;
  if (!view) return <div className="flex justify-center py-16"><Loader2 className="size-5 animate-spin text-text-muted" /></div>;

  const contar = (f: (a: ClientEnvironment | undefined) => boolean) => view.clientes.filter((c) => f(ambientes.get(c.ambiente))).length;
  const comLog = view.clientes.filter((c) => c.origem !== 'cadastro').length;
  const filtroTipos: Opcao[] = usaTipos
    ? view.tipos.map((t) => [t, t, contar((a) => a?.tipo === t)])
    : [['producao', 'Produção', contar((a) => !a?.homologacao)], ['homologacao', 'Homologação', contar((a) => !!a?.homologacao)]];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-xs text-text-muted">
          <b className="font-medium text-text">{fmtNum(view.clientes.length)}</b> clientes, {fmtNum(comLog)} vistos nos logs{view.clientesDesde ? ` desde ${data(view.clientesDesde)}` : ''}
          · {view.ambientes.length} ambientes
          {view.inventarioEm && <> · lido do Kibana em {dataHora(view.inventarioEm)}</>}
        </p>
        <CatalogButton view={view} />
      </div>
      {escolhido && <EnvironmentCard a={escolhido} horas={horas} onClose={() => onAmbiente(undefined)} onOpenAmbiente={onOpenAmbiente} />}

      <label className="flex h-9 items-center gap-2 rounded-md border border-border-strong bg-black/10 px-2.5 focus-within:border-text-muted/60">
        <Search className="size-4 shrink-0 text-text-dim" />
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, alias, tenant, ambiente ou servidor"
          className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-dim" />
        {busca && <button onClick={() => setBusca('')} aria-label="Limpar busca" className="text-text-dim hover:text-text"><X className="size-3.5" /></button>}
      </label>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {!escolhido && <ChipGroup rotulo={usaTipos ? 'Tipo' : 'Ambiente'} valor={tipo} onChange={setTipo} opcoes={filtroTipos} />}
        {view.linhas.length > 1 && (
          <ChipGroup rotulo="Linha" valor={linha} onChange={setLinha} mono
            opcoes={view.linhas.slice(0, 6).map((l, i) => [l, `${l}.x`, contar((a) => a?.versoes[0]?.linha === l), i === 0 ? 'bg-accent-text' : undefined])} />
        )}
        <ChipGroup rotulo="Situação" valor={status} onChange={(v) => setStatus(v as ClientEnvStatus | undefined)}
          opcoes={(['ok', 'divergente', 'sem-atividade', 'sem-log'] as const).map((s) => [s, CLIENT_ENV_STATUS_LABEL[s], contar((a) => a?.status === s), STATUS_PONTO[s]] as Opcao).filter((o) => o[2] > 0)} />
        {comLog < view.clientes.length && (
          <label className="flex items-center gap-1.5 text-xs text-text-muted">
            <input type="checkbox" checked={soComLog} onChange={(e) => setSoComLog(e.target.checked)} className="accent-[var(--color-accent)]" />
            Só com log recente
          </label>
        )}
        <span className="ml-auto text-xs tabular-nums text-text-dim">{fmtNum(filtrados.length)} de {fmtNum(escolhido ? escolhido.clientes : view.clientes.length)}</span>
      </div>

      {!view.clientes.length ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">
          Nenhum cliente ainda. Configure o campo de tenant (e, se houver, o de nome do cliente) na conexão do Kibana e clique em "Ler do Kibana",
          ou importe um cadastro.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="grid grid-cols-[minmax(0,2.2fr)_70px_minmax(0,1.3fr)_minmax(0,1.6fr)_64px_76px] gap-3 border-b border-border bg-surface px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-text-dim">
            <span>Cliente</span><span>Tenant</span><span>Ambiente</span><span>Versão</span><span className="text-right">Erros</span><span className="whitespace-nowrap text-right">Último log</span>
          </div>
          {filtrados.slice(0, limite).map((c) => (
            <ClientLine key={c.chave} c={c} a={ambientes.get(c.ambiente)} horas={horas} aberto={aberto === c.chave}
              linhaNova={view.linhas.length > 1 ? view.linhas[0] : undefined} maxErros={maxErros}
              onToggle={() => setAberto((x) => (x === c.chave ? undefined : c.chave))} onOpenAmbiente={onOpenAmbiente} />
          ))}
          {filtrados.length > limite && (
            <button onClick={() => setLimite((n) => n + PAGINA * 2)} className="w-full px-3 py-2 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
              Mostrar mais ({fmtNum(filtrados.length - limite)} restantes)
            </button>
          )}
          {!filtrados.length && <p className="px-3 py-6 text-center text-sm text-text-muted">Nenhum cliente com esses filtros.</p>}
        </div>
      )}
      <p className="text-xs text-text-dim">
        Versão do ambiente: a mais comum entre os servidores ativos (log nas últimas 48 h) do primeiro tipo das regras de "Tipos de servidor".
        "Desde" é o primeiro registro dessa versão que o AgentOps viu; com "antes de", ela já estava lá quando a leitura começou.
      </p>
    </div>
  );
}

/** id, nome, quantidade e, opcional, a classe do ponto colorido. */
type Opcao = [string, string, number, string?];

function ChipGroup({ rotulo, valor, onChange, opcoes, mono }: {
  rotulo: string; valor?: string; onChange: (v: string | undefined) => void; opcoes: Opcao[]; mono?: boolean;
}) {
  if (!opcoes.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-0.5 text-[11px] text-text-dim">{rotulo}</span>
      {opcoes.map(([id, nome, n, ponto]) => (
        <button key={id} onClick={() => onChange(valor === id ? undefined : id)} aria-pressed={valor === id}
          className={cn('flex h-6 items-center gap-1 rounded-full border px-2 text-xs transition-colors',
            valor === id ? 'border-text-muted/60 bg-surface-hover text-text' : 'border-border text-text-muted hover:text-text')}>
          {ponto && <span className={cn('size-1.5 shrink-0 rounded-full', ponto)} />}
          <span className={cn(mono && 'font-mono')}>{nome}</span>
          <span className="tabular-nums text-text-dim">{fmtNum(n)}</span>
        </button>
      ))}
    </div>
  );
}

function StatusIcon({ status, className }: { status: ClientEnvStatus; className?: string }) {
  const { icon: Icon, tom } = STATUS[status];
  return <Icon aria-label={CLIENT_ENV_STATUS_LABEL[status]} className={cn('size-3.5 shrink-0', tom, className)} />;
}

function ClientLine({ c, a, horas, aberto, linhaNova, maxErros, onToggle, onOpenAmbiente }: {
  c: ClientRow; a?: ClientEnvironment; horas: number; aberto: boolean; linhaNova?: string; maxErros: number; onToggle: () => void; onOpenAmbiente: (nome: string) => void;
}) {
  const v = a?.versoes[0];
  return (
    <div className="border-b border-border last:border-b-0">
      <button onClick={onToggle} aria-expanded={aberto}
        className={cn('grid w-full grid-cols-[minmax(0,2.2fr)_70px_minmax(0,1.3fr)_minmax(0,1.6fr)_64px_76px] items-center gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-surface-hover', aberto && 'bg-surface-hover')}>
        <span className="flex min-w-0 items-center gap-1.5">
          <ChevronRight className={cn('size-3.5 shrink-0 text-text-dim transition-transform', aberto && 'rotate-90')} />
          <ClientBadge cliente={clientIconKey(c)} nome={nomeDaMarca(c)} size={24} className="ml-0.5" />
          <span className="min-w-0">
            <span className="block truncate font-medium">{c.nome ?? `Tenant ${c.tenant}`}</span>
            {(c.alias || c.origem === 'cadastro') && (
              <span className="block truncate text-[11px] text-text-dim">{[c.alias, c.origem === 'cadastro' ? 'sem log recente' : ''].filter(Boolean).join(' · ')}</span>
            )}
          </span>
        </span>
        <span className="truncate font-mono text-xs text-text-secondary">{c.tenant ?? ''}</span>
        <span className="min-w-0">
          <span className="flex items-center gap-1">
            {a && <StatusIcon status={a.status} />}
            <span className="truncate">{c.ambiente}</span>
          </span>
          {a && (a.nome !== a.id || a.tipo) && <span className="block truncate text-[11px] text-text-dim">{[a.nome !== a.id ? a.nome : '', a.tipo].filter(Boolean).join(' · ')}</span>}
        </span>
        <span className="min-w-0">
          {v?.versao ? (
            <>
              <span className={cn('inline-block max-w-full truncate rounded-full px-1.5 font-mono text-xs',
                linhaNova && v.linha === linhaNova ? 'bg-accent/15 text-accent-text ring-1 ring-inset ring-accent/30' : 'bg-black/25 text-text-secondary')}>{v.versao}</span>
              {v.desde && <span className="block truncate text-[11px] text-text-dim">{v.desdeAntes ? 'antes de' : 'desde'} {data(v.desde)}</span>}
            </>
          ) : <span className="text-xs text-text-dim">sem versão nos logs</span>}
        </span>
        <span className="text-right">
          {c.tenant && (
            <span style={calor(c.erros, maxErros)} className={cn('inline-block rounded-full px-1.5 text-xs tabular-nums', c.erros ? 'font-medium text-text' : 'text-text-dim')}>
              {fmtNum(c.erros)}
            </span>
          )}
        </span>
        <span className="text-right text-xs text-text-muted">{ago(c.ultima)}</span>
      </button>
      {aberto && a && <ClientDetail c={c} a={a} horas={horas} onOpenAmbiente={onOpenAmbiente} />}
    </div>
  );
}

function ClientDetail({ c, a, horas, onOpenAmbiente }: { c: ClientRow; a: ClientEnvironment; horas: number; onOpenAmbiente: (nome: string) => void }) {
  const [erros, setErros] = useState<SignatureSummary[] | null>(null);
  useEffect(() => {
    let vivo = true;
    Promise.all(a.nomes.slice(0, 4).map((n) => window.agentops.environmentSignatures(n, horas)))
      .then((ls) => vivo && setErros(ls.flat().sort((x, y) => y.n - x.n).slice(0, 5)))
      .catch(() => vivo && setErros([]));
    return () => { vivo = false; };
  }, [a.id, horas]);

  const ativos = a.servidores.filter((s) => s.ativo).length;
  const rotuloJanela = horas <= 24 ? '24 h' : `${Math.round(horas / 24)} dias`;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-4 bg-black/10 px-4 py-3 text-sm">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center gap-3">
          <ClientIconEditor cliente={clientIconKey(c)} nome={nomeDaMarca(c)} size={40} />
          <div className="flex min-w-0 flex-col">
            <span className="text-[11px] font-medium uppercase tracking-wide text-text-dim">Cliente</span>
            <b className="truncate font-medium">{c.nome ?? `Tenant ${c.tenant}`}</b>
            {(c.alias || c.tenant) && <span className="truncate text-xs text-text-dim">{[c.alias, c.tenant ? `tenant ${c.tenant}` : ''].filter(Boolean).join(', ')}</span>}
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium uppercase tracking-wide text-text-dim">Ambiente</span>
          <span className="flex items-center gap-1.5"><StatusIcon status={a.status} /><b className="font-medium">{a.nome}</b>
            <span className="text-xs text-text-muted">{CLIENT_ENV_STATUS_LABEL[a.status]}{a.ultima ? ` · último log há ${ago(a.ultima)}` : ''}</span></span>
          {a.nomes.length > 0 && <span className="text-xs text-text-dim">Nos logs: {a.nomes.join(', ')} · {a.clientes} cliente(s)</span>}
        </div>
        {a.versoes.map((v) => (
          <div key={v.fonte} className="flex flex-col gap-1">
            <span className="text-[11px] font-medium uppercase tracking-wide text-text-dim">Versão · {v.fonte}{v.tipoPrincipal ? ` (${v.tipoPrincipal})` : ''}</span>
            <span className="font-mono text-xs">{v.versao ?? 'sem versão'}{v.desde && <span className="font-sans text-text-dim"> · {v.desdeAntes ? 'antes de' : 'desde'} {dataHora(v.desde)}</span>}</span>
            {v.outras.map((o) => (
              <span key={`${o.tipo}${o.versao}`} className="text-xs text-warning" title={o.hosts.join(', ')}>
                {o.tipo || 'outros'} {o.versao} · {o.hosts.length} servidor(es)
              </span>
            ))}
          </div>
        ))}
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium uppercase tracking-wide text-text-dim">Erros coletados ({rotuloJanela})</span>
          <span className="text-xs text-text-muted">
            {c.tenant ? <><b className="text-text">{fmtNum(c.erros)}</b> deste cliente · </> : null}<b className="text-text">{fmtNum(a.erros)}</b> no ambiente
          </span>
          {erros === null ? <Loader2 className="size-3.5 animate-spin text-text-muted" /> : erros.map((e) => (
            <span key={e.id} className="flex min-w-0 items-center gap-2 text-xs">
              <span className="w-12 shrink-0 text-right tabular-nums text-text-muted">{fmtNum(e.n)}</span>
              <span className="min-w-0 truncate" title={e.mensagem}>{shortType(e.tipo)} <span className="text-text-dim">{whereLabel(e.frames, e.mensagem)}</span></span>
            </span>
          ))}
          {a.nomes[0] && (
            <button onClick={() => onOpenAmbiente(a.nomes[0]!)} className="self-start text-xs text-accent-text hover:underline">Abrir o ambiente</button>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[11px] font-medium uppercase tracking-wide text-text-dim">Servidores ({ativos} ativos de {a.servidores.length})</span>
        {a.servidores.length ? (
          <div className="max-h-[260px] overflow-y-auto rounded-md border border-border">
            {a.servidores.map((s) => {
              const fora = s.ativo && !!s.versao && a.versoes.some((v) => v.fonte === s.fonte && v.versao && s.versao !== v.versao && (!v.tipoPrincipal || v.tipoPrincipal === s.tipo));
              return (
                <div key={`${s.fonte}${s.host}`} className={cn('flex items-center gap-2 border-b border-border px-2.5 py-1.5 text-xs last:border-b-0', !s.ativo && 'text-text-dim')}>
                  <Server className="size-3 shrink-0 text-text-dim" />
                  <span className="selectable min-w-0 flex-1 truncate">{s.host}</span>
                  {s.tipo && <span className="shrink-0 rounded bg-black/20 px-1 text-[10px] font-medium text-text-secondary">{s.tipo}</span>}
                  <span className={cn('shrink-0 font-mono', fora ? 'text-warning' : 'text-text-secondary')} title={fora ? 'Fora da versão do ambiente' : undefined}>{s.versao ?? '-'}</span>
                  <span className="w-12 shrink-0 text-right text-text-muted">{s.ativo ? ago(s.ultima) : 'inativo'}</span>
                </div>
              );
            })}
          </div>
        ) : <p className="text-xs text-text-muted">Nenhum servidor nos logs.</p>}
      </div>
    </div>
  );
}

/** Resumo do ambiente escolhido na barra lateral, em cima da tabela filtrada. */
function EnvironmentCard({ a, horas, onClose, onOpenAmbiente }: { a: ClientEnvironment; horas: number; onClose: () => void; onOpenAmbiente: (nome: string) => void }) {
  const v = a.versoes[0];
  const ativos = a.servidores.filter((s) => s.ativo).length;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-base font-medium"><StatusIcon status={a.status} className="size-4" /><span className="truncate">{a.rotulo}</span></p>
          <p className="mt-0.5 text-xs text-text-muted">
            {[a.tipo, CLIENT_ENV_STATUS_LABEL[a.status], a.ultima ? `último log há ${ago(a.ultima)}` : '', a.nomes.length ? `nos logs: ${a.nomes.join(', ')}` : ''].filter(Boolean).join(' · ')}
          </p>
        </div>
        {a.nomes[0] && <Button size="sm" variant="secondary" onClick={() => onOpenAmbiente(a.nomes[0]!)}>Ver erros do ambiente</Button>}
        <Button size="sm" variant="ghost" onClick={onClose}><X />Todos os clientes</Button>
      </div>
      <div className="grid grid-cols-4 gap-3 text-xs">
        <Info rotulo={`Versão${v?.tipoPrincipal ? ` (${v.tipoPrincipal})` : ''}`}>
          <span className="font-mono text-sm text-text">{v?.versao ?? '-'}</span>
          {v?.desde && <span className="block text-text-dim">{v.desdeAntes ? 'antes de' : 'desde'} {data(v.desde)}</span>}
        </Info>
        <Info rotulo="Servidores"><span className="text-sm text-text">{ativos}</span> <span className="text-text-dim">ativos de {a.servidores.length}</span></Info>
        <Info rotulo="Clientes"><span className="text-sm text-text">{fmtNum(a.clientes)}</span></Info>
        <Info rotulo={`Erros (${horas <= 24 ? '24 h' : `${Math.round(horas / 24)} dias`})`}><span className="text-sm text-text">{fmtNum(a.erros)}</span></Info>
      </div>
      {(v?.outras.length ?? 0) > 0 && (
        <p className="text-xs text-warning">{v!.outras.map((o) => `${o.tipo || 'outros'} ${o.versao} (${o.hosts.length})`).join(' · ')}</p>
      )}
    </div>
  );
}

function Info({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-medium uppercase tracking-wide text-text-dim">{rotulo}</span>
      <span>{children}</span>
    </div>
  );
}

/** Importar ou remover o cadastro local de ambientes e clientes. */
function CatalogButton({ view }: { view: ClientsView }) {
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string }>();
  const [ajuda, setAjuda] = useState(false);

  async function importar(f: File) {
    try {
      const r = await window.agentops.importCatalog(await f.text());
      setMsg({ ok: true, texto: `${r.ambientes} ambientes e ${r.clientes} clientes importados.` });
    } catch (e) {
      setMsg({ ok: false, texto: errMsg(e) });
    }
  }

  return (
    <div className="relative flex shrink-0 items-center gap-1">
      {msg && <span className={cn('text-xs', msg.ok ? 'text-success' : 'text-danger-text')}>{msg.texto}</span>}
      <input ref={input} type="file" accept=".json,application/json" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importar(f); }} />
      <button onClick={() => setAjuda((x) => !x)} className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
        <FileUp className="size-3.5" />{view.catalogoEm ? `Cadastro de ${data(view.catalogoEm)}` : 'Importar cadastro'}
      </button>
      {ajuda && (
        <div className="absolute right-0 top-8 z-20 flex w-[380px] flex-col gap-2 rounded-lg border border-border-strong bg-surface p-3 text-xs text-text-muted shadow-lg">
          <p>
            Opcional. Um JSON com os nomes e tipos dos ambientes e os clientes que você atende, para listar também quem não registrou log
            e juntar nomes diferentes do mesmo ambiente. Fica só nesta máquina.
          </p>
          <pre className="selectable overflow-x-auto rounded bg-black/25 p-2 font-mono text-[11px] text-text-secondary">{`{
  "ambientes": [
    { "id": "ACM", "nome": "Acme", "tipo": "Privada",
      "nomes": ["ACM", "acme-prd"] }
  ],
  "clientes": [
    { "ambiente": "ACM", "tenant": 1, "nome": "Acme S.A.", "alias": "acme" }
  ]
}`}</pre>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => { setAjuda(false); input.current?.click(); }}>
              <FileUp />Escolher arquivo
            </Button>
            {view.catalogoEm && (
              <Button size="sm" variant="ghost" onClick={async () => { await window.agentops.clearCatalog(); setAjuda(false); setMsg(undefined); }}>
                <Trash2 />Remover cadastro
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
