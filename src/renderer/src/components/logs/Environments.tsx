import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowLeft, CircleAlert, FlaskConical, GitCompareArrows, Info, Layers, Loader2, RefreshCw, Server, Users } from 'lucide-react';
import type { ClientsView, EnvironmentView, InventoryState, SignatureSummary } from '../../../../shared/api';
import { cn, errMsg } from '@/lib/utils';
import { ViewHeader, HeaderTab } from '../ViewHeader';
import { Section } from '../ui/settings';
import { DistributionList, fmtNum, Sparkline } from './charts';
import { ago, WindowPicker } from './common';
import { SignatureTable } from './LogsView';
import { ClientsPanel } from './Clients';

const cmpVersao = (a: string, b: string) => {
  const pa = a.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

const Nota = ({ inventario }: { inventario?: InventoryState | null }) => (
  <p className="flex items-start gap-1.5 text-xs text-text-dim">
    <Info className="mt-px size-3.5 shrink-0" />
    {inventario?.em
      ? `Ambientes, servidores e versões lidos direto do Kibana às ${hora(inventario.em)} (qualquer log das últimas ${inventario.horas ?? 24} h). Os números de erro vêm da coleta e completam conforme ela avança.`
      : 'Ambientes, servidores e versões são lidos direto do Kibana, sem esperar a coleta. Os números de erro vêm da coleta.'}
  </p>
);

/** Botão de reler do Kibana, com a hora da última leitura. */
function InventoryButton({ inventario, onAtualizar }: { inventario?: InventoryState | null; onAtualizar?: () => void }) {
  if (!onAtualizar) return null;
  const rodando = !!inventario?.atualizando;
  return (
    <button onClick={onAtualizar} disabled={rodando} title={inventario?.em ? `Lido às ${hora(inventario.em)}` : 'Ler ambientes e servidores do Kibana'}
      className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-strong bg-surface px-2.5 text-[13px] text-text-secondary hover:bg-surface-hover hover:text-text disabled:opacity-70">
      {rodando ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
      {rodando ? 'Lendo do Kibana...' : inventario?.em ? `Atualizado às ${hora(inventario.em)}` : 'Ler do Kibana'}
    </button>
  );
}

export function EnvironmentsHome({ envs, horas, onHoras, onOpen, carregando, inventario, onAtualizar, clientes, clientesErro, ambiente, onAmbiente }: {
  envs: EnvironmentView[];
  /** Visão de clientes (inventário + cadastro + erros), carregada pelo App. */
  clientes: ClientsView | null;
  clientesErro?: string;
  /** Ambiente escolhido na barra lateral (filtra a tabela de clientes). */
  ambiente?: string;
  onAmbiente: (id?: string) => void;
  horas: number;
  onHoras: (h: number) => void;
  onOpen: (ambiente: string) => void;
  carregando?: boolean;
  /** Ambientes lidos direto do Kibana (independe da coleta). */
  inventario?: InventoryState | null;
  onAtualizar?: () => void;
}) {
  const [filtro, setFiltro] = useState<'todos' | 'producao' | 'homologacao' | 'divergentes'>('todos');
  const [modoSalvo, setModo] = useState<'clientes' | 'ambientes'>(() => (localStorage.getItem('agentops.ambientes.modo') === 'ambientes' ? 'ambientes' : 'clientes'));
  // com um ambiente escolhido na barra lateral, a tela é sempre a tabela de clientes dele
  const modo = ambiente ? 'clientes' : modoSalvo;
  const trocarModo = (m: 'clientes' | 'ambientes') => { setModo(m); localStorage.setItem('agentops.ambientes.modo', m); };
  const prod = envs.filter((e) => !e.homologacao);
  const divergentes = envs.filter((e) => e.divergente);

  // Onde está cada versão: ambientes agrupados pela versão predominante (rollout de relance).
  const mapa = useMemo(() => {
    const m = new Map<string, EnvironmentView[]>();
    for (const e of envs) if (e.versao && e.ambiente !== 'N/A') m.set(e.versao, [...(m.get(e.versao) ?? []), e]);
    return [...m].sort((a, b) => cmpVersao(b[0], a[0]));
  }, [envs]);

  const lista = envs.filter((e) => filtro === 'todos' || (filtro === 'producao' ? !e.homologacao : filtro === 'homologacao' ? e.homologacao : e.divergente));
  const maxErros = Math.max(1, ...envs.map((e) => e.erros));

  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        <HeaderTab icon={<Server className="size-3.5 text-text-muted" />} title="Ambientes" sub="clientes, versões e servidores" />
        <div className="no-drag ml-auto flex shrink-0 items-center gap-1.5">
          <div className="flex h-8 items-center gap-0.5 rounded-lg border border-border-strong bg-surface p-0.5">
            {([['clientes', 'Clientes'], ['ambientes', 'Ambientes']] as const).map(([id, rotulo]) => (
              <button key={id} onClick={() => { trocarModo(id); if (id === 'ambientes') onAmbiente(undefined); }} aria-pressed={modo === id}
                className={cn('h-full whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium transition-colors', modo === id ? 'bg-light text-light-fg' : 'text-text-secondary hover:bg-surface-hover hover:text-text')}>
                {rotulo}
              </button>
            ))}
          </div>
          <InventoryButton inventario={inventario} onAtualizar={onAtualizar} />
          <WindowPicker horas={horas} onChange={onHoras} />
        </div>
      </ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn('mx-auto flex flex-col gap-6 px-6 pb-16 pt-4', modo === 'clientes' ? 'max-w-[1180px]' : 'max-w-[980px]')}>
          {inventario?.erro && (
            <p className="selectable flex items-start gap-1.5 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger-text">
              <CircleAlert className="mt-px size-3.5 shrink-0" />Não deu para ler os ambientes do Kibana: {inventario.erro}
            </p>
          )}
          {inventario?.avisos.map((a) => <p key={a} className="text-xs text-warning">{a}</p>)}
          {modo === 'clientes' ? (
            <ClientsPanel view={clientes} falha={clientesErro} horas={horas} ambiente={ambiente} onAmbiente={onAmbiente} onOpenAmbiente={onOpen} />
          ) : (carregando || inventario?.atualizando) && !envs.length ? (
            <div className="flex flex-col items-center gap-2 py-20 text-sm text-text-muted">
              <Loader2 className="size-5 animate-spin" />
              {inventario?.atualizando ? 'Lendo ambientes, servidores e versões do Kibana...' : null}
            </div>
          ) : !envs.length ? (
            <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">
              Nenhum ambiente ainda. Confira o campo de ambiente na conexão do Kibana e clique em "Ler do Kibana".
            </div>
          ) : (
            <>
              <div className="grid grid-cols-4 gap-3">
                <Tile icon={<Server />} rotulo="Ambientes" valor={envs.length} sub={`${prod.length} produção · ${envs.length - prod.length} homologação`} />
                <Tile icon={<Layers />} rotulo="Versões em uso" valor={mapa.length} sub={mapa[0] ? `mais nova: ${mapa[0][0]}` : undefined} />
                <Tile icon={<Activity />} rotulo="Servidores" valor={envs.reduce((s, e) => s + e.servidores.length, 0)} />
                <Tile icon={<GitCompareArrows />} rotulo="Deploy dividido" valor={divergentes.length} sub="servidores em versões diferentes" alerta={divergentes.length > 0} onClick={divergentes.length ? () => setFiltro('divergentes') : undefined} />
              </div>

              {mapa.length > 0 && (
                <Section title="Onde está cada versão">
                  <div className="overflow-hidden rounded-lg border border-border">
                    {mapa.map(([versao, lista], i) => (
                      <div key={versao} className="flex items-start gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
                        <span className="w-[120px] shrink-0">
                          <span className="block truncate font-mono text-sm font-medium">{versao}</span>
                          <span className="text-[11px] text-text-dim">{i === 0 ? 'mais nova' : `${lista.length} ambiente(s)`}</span>
                        </span>
                        <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                          {lista.map((e) => (
                            <button key={e.ambiente} onClick={() => onOpen(e.ambiente)} title={`${fmtNum(e.erros)} erros`}
                              className={cn('flex h-6 items-center gap-1 rounded-full border px-2 text-xs hover:bg-surface-hover',
                                e.homologacao ? 'border-dashed border-border-strong text-text-muted' : 'border-border-strong text-text')}>
                              {e.homologacao && <FlaskConical className="size-3" />}{e.ambiente}
                              {e.divergente && <GitCompareArrows className="size-3 text-warning" />}
                            </button>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              <Section title="Ambientes" action={
                <div className="flex gap-1">
                  {([['todos', 'Todos'], ['producao', 'Produção'], ['homologacao', 'Homologação'], ['divergentes', 'Deploy dividido']] as const).map(([id, rotulo]) => (
                    <button key={id} onClick={() => setFiltro(id)} className={cn('rounded-full px-2 py-0.5 text-xs', filtro === id ? 'bg-surface-hover text-text' : 'text-text-muted hover:text-text')}>{rotulo}</button>
                  ))}
                </div>
              }>
                <div className="grid grid-cols-3 gap-2">
                  {lista.map((e) => (
                    <button key={e.ambiente} onClick={() => onOpen(e.ambiente)} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3 text-left transition-colors hover:bg-surface-hover">
                      <span className="flex items-center gap-1.5">
                        {e.homologacao && <FlaskConical className="size-3.5 shrink-0 text-text-muted" />}
                        <strong className="min-w-0 truncate text-sm font-medium">{e.ambiente}</strong>
                        {e.versao && <span className="ml-auto shrink-0 rounded-full bg-black/20 px-1.5 font-mono text-[11px] text-text-secondary">{e.versao}</span>}
                      </span>
                      <span className="flex items-end gap-2">
                        <span className="flex min-w-0 flex-1 flex-col text-xs text-text-muted">
                          <span>{e.servidores.length} servidor(es){e.tenants.length ? ` · ${e.tenants.length} cliente(s)` : ''}</span>
                          <span className="tabular-nums"><b className="text-text">{fmtNum(e.erros)}</b> erros · {e.assinaturas} tipos · {ago(e.ultima)}</span>
                        </span>
                        <Sparkline valores={e.serie} width={72} height={22} />
                      </span>
                      <span aria-hidden className="h-1 overflow-hidden rounded-full bg-black/20"><span className="block h-full rounded-full bg-accent/70" style={{ width: `${(e.erros / maxErros) * 100}%` }} /></span>
                      {e.divergente && <span className="flex items-center gap-1 text-[11px] text-warning"><GitCompareArrows className="size-3" />Servidores em versões diferentes</span>}
                    </button>
                  ))}
                </div>
              </Section>
            </>
          )}
          {modo === 'ambientes' && <Nota inventario={inventario} />}
        </div>
      </div>
    </div>
  );
}

function Tile({ icon, rotulo, valor, sub, alerta, onClick }: { icon: React.ReactNode; rotulo: string; valor: number; sub?: string; alerta?: boolean; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag onClick={onClick} className={cn('flex flex-col gap-1 rounded-lg border bg-surface px-3.5 py-3 text-left', alerta ? 'border-warning/40' : 'border-border', onClick && 'hover:bg-surface-hover')}>
      <span className={cn('flex items-center gap-1.5 text-xs [&_svg]:size-3.5', alerta ? 'text-warning' : 'text-text-muted')}>{icon}{rotulo}</span>
      <span className="text-2xl font-semibold tabular-nums">{fmtNum(valor)}</span>
      {sub && <span className="truncate text-[11px] text-text-dim">{sub}</span>}
    </Tag>
  );
}

export function EnvironmentDetail({ env, horas, onHoras, onOpenSignature, onBack }: {
  env: EnvironmentView;
  /** Volta para a tabela de clientes. */
  onBack?: () => void;
  horas: number;
  onHoras: (h: number) => void;
  onOpenSignature: (id: string) => void;
}) {
  const [erros, setErros] = useState<SignatureSummary[] | null>(null);
  const [falha, setFalha] = useState<string>();
  useEffect(() => {
    setErros(null);
    window.agentops.environmentSignatures(env.ambiente, horas).then(setErros).catch((e) => setFalha(errMsg(e)));
  }, [env.ambiente, horas]);

  const versoesServidores = [...new Set(env.servidores.map((s) => s.versao).filter(Boolean))] as string[];
  const maisNova = versoesServidores.sort(cmpVersao).at(-1);

  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        {onBack && (
          <button onClick={onBack} title="Voltar para os clientes" className="no-drag flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[13px] text-text-secondary hover:bg-surface-hover hover:text-text">
            <ArrowLeft className="size-3.5" />Clientes
          </button>
        )}
        <HeaderTab icon={env.homologacao ? <FlaskConical className="size-3.5 text-text-muted" /> : <Server className="size-3.5 text-text-muted" />} title={env.ambiente} sub={env.versao ? `versão ${env.versao}` : undefined} />
        <div className="no-drag ml-auto flex shrink-0 items-center gap-1.5"><WindowPicker horas={horas} onChange={onHoras} /></div>
      </ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[920px] flex-col gap-6 px-6 pb-16 pt-4">
          {falha && <p className="flex items-center gap-1.5 text-sm text-danger-text"><CircleAlert className="size-4" />{falha}</p>}
          {env.divergente && (
            <div className="flex items-start gap-2 rounded-lg bg-warning/12 px-3 py-2 text-sm text-warning">
              <GitCompareArrows className="mt-px size-4 shrink-0" />
              <span>Os servidores deste ambiente estão em versões diferentes ({versoesServidores.join(' / ')}). Pode ser um deploy pela metade: confira os que não estão na {maisNova}.</span>
            </div>
          )}
          <div className="grid grid-cols-4 gap-3">
            <Tile icon={<Activity />} rotulo="Erros" valor={env.erros} sub={`${env.assinaturas} tipos · último há ${ago(env.ultima)}`} />
            <Tile icon={<Server />} rotulo="Servidores" valor={env.servidores.length} />
            <Tile icon={<Users />} rotulo="Clientes (tenants)" valor={env.tenants.length} />
            <Tile icon={<Layers />} rotulo="Versões vistas" valor={env.versoes.length} sub={env.fontes.join(', ')} />
          </div>

          <div className="grid grid-cols-2 gap-6">
            <Section title="Servidores">
              {env.servidores.length ? (
                <div className="overflow-hidden rounded-lg border border-border">
                  {env.servidores.map((s) => (
                    <div key={s.host} className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm last:border-b-0">
                      <Server className="size-3.5 shrink-0 text-text-dim" />
                      <span className="selectable min-w-0 flex-1 truncate">{s.host}</span>
                      {s.versao && (
                        <span className={cn('shrink-0 rounded-full px-1.5 font-mono text-[11px]', env.divergente && s.versao !== maisNova ? 'bg-warning/15 text-warning' : 'bg-black/20 text-text-secondary')}
                          title={env.divergente && s.versao !== maisNova ? 'Atrás da versão mais nova do ambiente' : undefined}>
                          {s.versao}
                        </span>
                      )}
                      <span className="w-14 shrink-0 text-right tabular-nums text-text-muted">{fmtNum(s.n)}</span>
                    </div>
                  ))}
                </div>
              ) : <p className="px-1 text-sm text-text-muted">Os logs não trazem servidor.</p>}
            </Section>
            <Section title="Versões (da mais nova)">
              {env.versoes.length ? (
                <div className="overflow-hidden rounded-lg border border-border">
                  {env.versoes.map((v, i) => (
                    <div key={v.versao} className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm last:border-b-0">
                      <span className={cn('size-2 shrink-0 rounded-full', i === 0 ? 'bg-accent' : 'bg-border-strong')} />
                      <span className="selectable min-w-0 flex-1 truncate font-mono">{v.versao}</span>
                      <span className="shrink-0 text-xs text-text-muted">{fmtHoraCurta(v.primeira)} → {fmtHoraCurta(v.ultima)}</span>
                      <span className="w-14 shrink-0 text-right tabular-nums text-text-muted">{fmtNum(v.n)}</span>
                    </div>
                  ))}
                </div>
              ) : <p className="px-1 text-sm text-text-muted">Os logs não trazem versão.</p>}
            </Section>
          </div>

          {env.tenants.length > 0 && (
            <Section title="Clientes com erro">
              <DistributionList itens={env.tenants.map((t) => ({ chave: t.tenant, rotulo: t.nome ? `${t.nome} · tenant ${t.tenant}` : `Tenant ${t.tenant}`, n: t.n, sub: ago(t.ultima) }))} max={10} />
            </Section>
          )}

          <Section title="Erros deste ambiente">
            {erros ? <SignatureTable itens={erros} onOpen={onOpenSignature} /> : <Loader2 className="size-4 animate-spin text-text-muted" />}
          </Section>
          <Nota />
        </div>
      </div>
    </div>
  );
}

const fmtHoraCurta = (h: string) => `${h.slice(8, 10)}/${h.slice(5, 7)} ${h.slice(11, 13)}h`;
