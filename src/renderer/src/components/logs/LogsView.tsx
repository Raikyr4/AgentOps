import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Popover as P } from 'radix-ui';
import {
  Activity, BellOff, Bot, Check, ChevronDown, CircleAlert, Clock, Copy, Database, FileCode2, Layers, Loader2, Radar, RefreshCw, Send, Server,
  Search, Settings2, Shield, Sparkles, Square, Users, Workflow as WorkflowIcon, X,
} from 'lucide-react';
import type {
  ChatTarget, Config, DetectorId, Distribution, FindingStatus, LogPeriod, LogsFilter, LogsFilterOptions, LogsHomeData, Project, RadarStatus, SignatureDetail, SignaturePage, SignatureSummary, StoredFinding,
} from '../../../../shared/api';
import { SEVERIDADES, SEVERITY_LABEL, type Severity } from '../../../../shared/severity';
import { CATEGORY_INFO, categoryOf, type Category } from '../../../../shared/category';
import { BarList, Heatmap, Kpi, Pager, PeriodPicker, SEVERITY_COLOR, SeverityBars, SeverityDot } from './Panel';
import { CategoryIcon, ErrorIcon, ErrorIconPicker } from '../icons/IconPicker';
import { DETECTOR_HINT, DETECTOR_LABEL, FINDING_STATUS_LABEL } from '../../../../shared/logs';
import { cn, errMsg } from '@/lib/utils';
import { ViewHeader, HeaderTab } from '../ViewHeader';
import { Dialog } from '../ui/dialog';
import { Field, Textarea } from '../ui/input';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from '../ui/menu';
import { Section } from '../ui/settings';
import { TargetMenu } from '../Pickers';
import { TargetBadge } from '../ScheduleForm';
import { PillButton } from '../EmptyState';
import { DistributionList, fmtNum, HourlyBars } from './charts';
import { ago, DETECTOR_AVATAR, DetectorBadge, DetectorIcon, shortType, STATUS_TOM, whereLabel, WindowPicker } from './common';

// ---------- painel ----------

export function LogsHome({ data, periodo, onPeriodo, filtro, onFiltro, onOpen, onConfig, onOpenEnvironment, onTeam, erro, onRetry }: {
  data: LogsHomeData | null;
  periodo: LogPeriod;
  onPeriodo: (p: LogPeriod) => void;
  filtro: LogsFilter;
  onFiltro: (f: LogsFilter) => void;
  onOpen: (key: string) => void;
  onConfig: () => void;
  onOpenEnvironment: (ambiente?: string) => void;
  onTeam: () => void;
  erro?: string;
  onRetry?: () => void;
}) {
  const [coletando, setColetando] = useState(false);
  const [falha, setFalha] = useState<string>();
  const estado = data?.estado;
  const ocupado = coletando || !!estado?.coletando;

  const coletar = async () => {
    setColetando(true);
    setFalha(undefined);
    try {
      await window.agentops.collectLogs();
    } catch (e) {
      setFalha(errMsg(e));
    } finally {
      setColetando(false);
    }
  };

  if (data && !estado?.configurado) return <LogsWelcome onConfig={onConfig} />;

  const filtrando = Object.keys(filtro).length > 0;
  const idsFiltrados = new Set(data?.assinaturas.map((a) => a.id));
  const abertos = (data?.achados.filter((a) => a.status === 'novo' || a.status === 'visto' || a.status === 'triado') ?? [])
    .filter((a) => !filtrando || (a.assinatura ? idsFiltrados.has(a.assinatura) : !!filtro.ambiente && a.ambiente === filtro.ambiente));
  const mudar = (parte: Partial<LogsFilter>) => onFiltro(limparFiltro({ ...filtro, ...parte }));
  const k = data?.kpis;
  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        <HeaderTab icon={<Activity className="size-3.5 text-text-muted" />} title="Logs" sub={estado?.historico ? `coletado até ${new Date(estado.historico.fim).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : undefined} />
        <div className="no-drag ml-auto flex items-center gap-2">
          {ocupado ? (
            <button onClick={() => void window.agentops.stopCollectLogs()} title="Parar a coleta" className="flex h-8 items-center gap-2 rounded-lg border border-border-strong bg-surface px-3.5 text-[13px] font-medium text-text hover:bg-surface-hover">
              <Loader2 className="size-4 animate-spin" /> Coletando <Square className="size-3 fill-current" />
            </button>
          ) : (
            <button onClick={() => void coletar()} title="Busca os erros novos no Kibana agora" className="flex h-8 items-center gap-2 rounded-lg bg-light px-3.5 text-[13px] font-semibold text-light-fg hover:bg-white">
              <RefreshCw className="size-4" /> Coletar
            </button>
          )}
          <button onClick={onConfig} title="Configurar Kibana e retenção" aria-label="Configurar Kibana e retenção"
            className="flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-[13px] text-text-secondary hover:bg-surface-hover hover:text-text">
            <Settings2 className="size-4" /> Ajustes
          </button>
        </div>
      </ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[1040px] flex-col gap-5 px-6 pb-16">
          {/* Período: faixa fixa no topo, visível mesmo rolando a lista */}
          <div className="sticky top-0 z-20 -mx-6 -mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 bg-canvas px-6 pb-3 pt-4">
            <PeriodPicker periodo={periodo} onChange={onPeriodo} maxDias={data?.retencaoDias ?? 45} dias={data ? [data.periodo.diaIni, data.periodo.diaFim] : undefined} />
            {data && <span className="ml-auto text-xs text-text-muted">horário de Brasília</span>}
          </div>
          {falha && <Alert>{falha}</Alert>}
          {erro && (
            <Alert>
              <span className="flex-1">Não deu para ler o painel: {erro}</span>
              {onRetry && <button onClick={onRetry} className="shrink-0 underline hover:no-underline">Tentar de novo</button>}
            </Alert>
          )}
          {estado?.progresso && <p className="flex items-center gap-2 text-sm text-text-muted"><Loader2 className="size-3.5 animate-spin" />{estado.progresso}</p>}
          {!ocupado && estado?.ultima?.erro && <Alert tom="aviso">Última coleta: {estado.ultima.erro}</Alert>}
          {/* coleta parada e histórico curto aparecem no cartão do radar */}
          {data?.avisos.filter((a) => !data.radar || !/^(A coleta parou|Histórico curto|Pico desligado)/.test(a)).map((a) => <Alert key={a} tom="info">{a}</Alert>)}
          {data && !data.rollupCompleto && <Alert tom="info">Preparando o histórico antigo para consultas rápidas (uma vez, depois da atualização). Os números já estão certos; só podem demorar um pouco mais.</Alert>}

          {!data ? (
            erro ? null : <PanelSkeleton />
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <FilterBar filtro={filtro} onFiltro={onFiltro} opcoes={data.opcoes} />
                <p className="px-1 text-xs text-text-dim">
                  {data.periodo.rotulo} · comparado com {data.periodo.anteriorRotulo}{data.periodo.emCurso ? ' até a mesma hora' : ''}
                </p>
              </div>

              <div className="grid grid-cols-5 gap-3">
                <Kpi icon={<Activity />} tom="bg-accent/15 text-accent-text" rotulo="Ocorrências" valor={fmtNum(k!.ocorrencias)} atual={k!.ocorrencias} anterior={k!.ocorrenciasAnterior} />
                <Kpi icon={<Layers />} tom="bg-chat/15 text-chat" rotulo="Tipos de erro" valor={fmtNum(k!.assinaturas)} atual={k!.assinaturas} anterior={k!.assinaturasAnterior} />
                <Kpi icon={<Sparkles />} tom="bg-danger/12 text-danger-text" rotulo="Erros novos" valor={fmtNum(k!.novas)} atual={k!.novas} anterior={k!.novasAnterior}
                  onClick={() => mudar({ novos: !filtro.novos })} title="Tipos de erro vistos pela primeira vez no período (clique para filtrar)" />
                <Kpi icon={<Server />} tom="bg-success/12 text-success" rotulo="Ambientes afetados" valor={fmtNum(k!.ambientes)} sub={`${fmtNum(k!.clientes)} cliente(s) (tenants)`} onClick={() => onOpenEnvironment()} />
                <Kpi icon={<Clock />} tom="bg-surface-hover text-text-muted" rotulo="Média por hora" valor={fmtNum(k!.porHora)}
                  sub={k!.suprimidos ? `${fmtNum(k!.suprimidos)} filtrados como ruído` : 'nenhum ruído filtrado'}
                  title={'Os logs coletados são só de erro, então não há taxa de erro (falta o total de requisições). A média por hora mostra a intensidade.' + (data.ruido.length ? `\n${data.ruido.map((r) => `${r.motivo}: ${r.n}`).join('\n')}` : '')} />
              </div>

              {!k!.ocorrencias ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-center">
                  <Check className="size-5 text-success" />
                  <p className="text-sm font-medium">{filtrando ? 'Nenhum erro com esse filtro no período.' : 'Nenhum erro coletado no período.'}</p>
                  <p className="max-w-md text-xs text-text-muted">{filtrando ? 'Tire algum filtro ou aumente o período.' : estado?.historico ? 'Escolha um período maior, ou confira se a coleta está rodando.' : 'A primeira coleta ainda não terminou.'}</p>
                  <div className="mt-1 flex gap-2">
                    {filtrando && <PillButton onClick={() => onFiltro({})}><X /> Limpar filtros</PillButton>}
                    {periodo.tipo !== '30d' && <PillButton onClick={() => onPeriodo({ tipo: '30d' })}>Ver 30 dias</PillButton>}
                  </div>
                </div>
              ) : (
                <>
                  <section className="rounded-lg border border-border bg-surface px-4 pb-3 pt-3">
                    <SeverityBars data={data} severidade={filtro.severidade} onSeveridade={(s) => mudar({ severidade: s })}
                      onDia={(dia) => onPeriodo({ tipo: 'intervalo', de: dia, ate: dia })} />
                  </section>

                  <div className="grid grid-cols-[1fr_1.3fr] items-start gap-3">
                    <div className="flex min-w-0 flex-col gap-3">
                      <Section title="Por severidade">
                        <div className="rounded-lg border border-border bg-surface p-1.5">
                          <BarList ativo={filtro.severidade} cor={(c) => SEVERITY_COLOR[c as Severity]}
                            itens={data.porSeveridade.map((x) => ({ chave: x.severidade, rotulo: SEVERITY_LABEL[x.severidade], n: x.n, sub: `${x.assinaturas} tipo(s)`, icone: <SeverityDot severidade={x.severidade} /> }))}
                            onClick={(c) => mudar({ severidade: filtro.severidade === c ? undefined : c as Severity })} />
                        </div>
                      </Section>
                      <Section title="Por categoria">
                        <div className="rounded-lg border border-border bg-surface p-1.5">
                          <BarList ativo={filtro.categoria} cor={() => 'var(--text-muted)'}
                            itens={data.porCategoria.map((x) => ({ chave: x.categoria, rotulo: CATEGORY_INFO[x.categoria].rotulo, n: x.n, sub: `${x.assinaturas} tipo(s)`,
                              icone: <CategoryIcon categoria={x.categoria} className="size-3.5" />, titulo: CATEGORY_INFO[x.categoria].descricao }))}
                            onClick={(c) => mudar({ categoria: filtro.categoria === c ? undefined : c as Category })} />
                        </div>
                      </Section>
                    </div>
                    <Section title="Por ambiente (cliente)" action={<button onClick={() => onOpenEnvironment()} className="text-xs text-text-muted hover:text-text">Ver ambientes</button>}>
                      <div className="rounded-lg border border-border bg-surface p-1.5">
                        <BarList ativo={filtro.ambiente}
                          itens={data.porAmbiente.map((x) => ({ chave: x.chave, rotulo: x.rotulo ?? x.chave, n: x.n, sub: `${x.assinaturas} tipo(s)` }))}
                          onClick={(c) => mudar({ ambiente: filtro.ambiente === c ? undefined : c })} />
                      </div>
                    </Section>
                  </div>

                  <Section title="Quando acontece (dia da semana x hora, horário de Brasília)">
                    <div className="rounded-lg border border-border bg-surface p-3">
                      <Heatmap grade={data.heatmap} celula={filtro.celula} onCelula={(c) => mudar({ celula: c })} />
                    </div>
                  </Section>
                </>
              )}

              <Section title={`Radar · ${abertos.length} achado(s) aberto(s)${filtrando ? ' com o filtro' : ''}`} action={estado?.proximaEm && <span className="text-xs text-text-dim">próxima coleta às {new Date(estado.proximaEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}>
                {!filtrando && data.radar && <RadarStatusCard radar={data.radar} vazio={!abertos.length} ocupado={ocupado} onColetar={() => void coletar()} />}
                {abertos.length ? (
                  <div className="grid grid-cols-2 gap-2">
                    {abertos.slice(0, 12).map((a) => <FindingCard key={a.chave} f={a} onClick={() => (a.assinatura ? onOpen(`s:${a.assinatura}`) : onOpenEnvironment(a.ambiente))} />)}
                  </div>
                ) : (filtrando || !data.radar) && (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">
                    {filtrando ? 'Nenhum achado aberto com esse filtro.' : 'Nada fora do normal: nenhum erro novo, regressão, pico ou espalhamento aberto.'}
                  </p>
                )}
              </Section>

              {!filtrando && <TeamCard onTeam={onTeam} />}

              <SignatureList periodo={periodo} filtro={filtro} versao={data} achados={data.achados} onOpen={(id) => onOpen(`s:${id}`)} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Tira do filtro o que está vazio (o objeto vai para o estado e para o processo principal). */
function limparFiltro(f: LogsFilter): LogsFilter {
  const novo: LogsFilter = { ...f };
  for (const k of Object.keys(novo) as (keyof LogsFilter)[]) if (novo[k] === undefined || novo[k] === '' || novo[k] === false) delete novo[k];
  return novo;
}

function PanelSkeleton() {
  return (
    <div className="flex animate-pulse flex-col gap-5" aria-busy="true" aria-label="Carregando o painel">
      <div className="h-8 rounded-md bg-surface" />
      <div className="grid grid-cols-5 gap-3">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-[92px] rounded-lg bg-surface" />)}</div>
      <div className="h-[190px] rounded-lg bg-surface" />
      <div className="grid grid-cols-2 gap-3"><div className="h-40 rounded-lg bg-surface" /><div className="h-40 rounded-lg bg-surface" /></div>
    </div>
  );
}

/** Lista de erros do período, paginada no processo principal, por frequência ou por impacto. */
function SignatureList({ periodo, filtro, versao, achados, onOpen }: { periodo: LogPeriod; filtro: LogsFilter; versao: unknown; achados: StoredFinding[]; onOpen: (id: string) => void }) {
  const [ordem, setOrdem] = useState<'frequencia' | 'impacto'>('frequencia');
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(25);
  const [page, setPage] = useState<SignaturePage | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [falha, setFalha] = useState<string>();
  const chave = JSON.stringify([periodo, filtro, ordem, porPagina]);
  useEffect(() => setPagina(1), [chave]);
  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    window.agentops.logsSignaturePage(periodo, filtro, ordem, pagina, porPagina)
      .then((p) => { if (vivo) { setPage(p); setFalha(undefined); } })
      .catch((e) => { if (vivo) setFalha(errMsg(e)); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [chave, pagina, versao]);
  return (
    <Section title={`Erros do período${page ? ` · ${fmtNum(page.total)} tipo(s)` : ''}`}
      action={
        <div className="flex h-7 items-center rounded-full border border-border-strong p-0.5" role="group" aria-label="Ordenar por">
          {(['frequencia', 'impacto'] as const).map((o) => (
            <button key={o} onClick={() => setOrdem(o)} aria-pressed={ordem === o}
              title={o === 'impacto' ? 'Peso da severidade x (ambientes + clientes afetados)' : 'Mais ocorrências primeiro'}
              className={cn('h-full rounded-full px-2.5 text-xs transition-colors', ordem === o ? 'bg-surface-hover text-text' : 'text-text-muted hover:text-text')}>
              {o === 'frequencia' ? 'Frequência' : 'Impacto'}
            </button>
          ))}
        </div>
      }>
      {falha && <Alert>Não deu para ler a lista: {falha}</Alert>}
      <div className={cn('transition-opacity', carregando && page && 'opacity-50')}>
        {page ? <SignatureTable itens={page.itens} achados={achados} onOpen={onOpen} vazio="Nenhum erro no período com esses filtros." />
          : !falha && <div className="flex justify-center py-8"><Loader2 className="size-4 animate-spin text-text-muted" /></div>}
      </div>
      {page && page.total > page.porPagina && <Pager pagina={page.pagina} porPagina={page.porPagina} total={page.total} onPagina={setPagina} onPorPagina={setPorPagina} />}
    </Section>
  );
}

/** Filtros do painel: busca livre, ambiente, versão, fonte, tipo de agrupamento e só os novos. */
function FilterBar({ filtro, onFiltro, opcoes }: { filtro: LogsFilter; onFiltro: (f: LogsFilter) => void; opcoes: LogsFilterOptions }) {
  const [texto, setTexto] = useState(filtro.texto ?? '');
  useEffect(() => setTexto(filtro.texto ?? ''), [filtro.texto]);
  // a busca vai para o banco depois de uma pausa na digitação
  useEffect(() => {
    if ((filtro.texto ?? '') === texto.trim()) return;
    const t = setTimeout(() => mudar({ texto: texto.trim() || undefined }), 300);
    return () => clearTimeout(t);
  }, [texto, filtro]);
  function mudar(parte: Partial<LogsFilter>) {
    onFiltro(limparFiltro({ ...filtro, ...parte }));
  }
  const ativos = Object.keys(filtro).length;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border-strong bg-black/10 px-2.5 focus-within:border-text-muted/60">
          <Search className="size-3.5 shrink-0 text-text-dim" />
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar por exceção, mensagem, método ou arquivo"
            className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-dim" />
          {texto && <button onClick={() => { setTexto(''); mudar({ texto: undefined }); }} aria-label="Limpar busca" className="text-text-dim hover:text-text"><X className="size-3.5" /></button>}
        </label>
        <FilterMenu rotulo="Ambiente" valor={filtro.ambiente} opcoes={opcoes.ambientes.map((o) => ({ id: o.chave, nome: o.rotulo ?? o.chave, n: o.n }))} onChange={(v) => mudar({ ambiente: v })} />
        <FilterMenu rotulo="Severidade" valor={filtro.severidade}
          opcoes={[...SEVERIDADES].reverse().map((s) => ({ id: s, nome: SEVERITY_LABEL[s] }))} onChange={(v) => mudar({ severidade: v as Severity | undefined })} />
        <FilterMenu rotulo="Categoria" valor={filtro.categoria}
          opcoes={opcoes.categorias.map((o) => ({ id: o.chave, nome: CATEGORY_INFO[o.chave].rotulo, n: o.n }))} onChange={(v) => mudar({ categoria: v as Category | undefined })} />
        <FilterMenu rotulo="Versão" valor={filtro.versao} mono opcoes={opcoes.versoes.map((o) => ({ id: o.chave, nome: o.chave, n: o.n }))} onChange={(v) => mudar({ versao: v })} />
        {opcoes.fontes.length > 1 && (
          <FilterMenu rotulo="Fonte" valor={filtro.fonte} opcoes={opcoes.fontes.map((o) => ({ id: o.chave, nome: o.nome, n: o.n }))} onChange={(v) => mudar({ fonte: v })} />
        )}
        <FilterMenu rotulo="Agrupado por" valor={filtro.base}
          opcoes={[{ id: 'stack', nome: 'Stack trace' }, { id: 'mensagem', nome: 'Só mensagem (sem stack)' }]} onChange={(v) => mudar({ base: v as LogsFilter['base'] })} />
        <button onClick={() => mudar({ novos: !filtro.novos })} aria-pressed={!!filtro.novos} title="Só erros vistos pela primeira vez dentro da janela"
          className={cn('flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors',
            filtro.novos ? 'border-text-muted/60 bg-surface-hover text-text' : 'border-border-strong text-text-muted hover:text-text')}>
          <Sparkles className="size-3.5" />Novos
        </button>
      </div>
      {ativos > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {filtro.celula && (
            <span className="flex h-6 items-center gap-1 rounded-full border border-border-strong pl-2 pr-0.5 text-text-secondary">
              {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][filtro.celula.semana]} às {String(filtro.celula.hora).padStart(2, '0')}h
              <button onClick={() => mudar({ celula: undefined })} aria-label="Tirar filtro de horário" className="flex size-5 items-center justify-center rounded-full hover:bg-surface-hover"><X className="size-3" /></button>
            </span>
          )}
          {filtro.novos && (
            <span className="flex h-6 items-center gap-1 rounded-full border border-border-strong pl-2 pr-0.5 text-text-secondary">
              Só erros novos
              <button onClick={() => mudar({ novos: undefined })} aria-label="Tirar filtro de novos" className="flex size-5 items-center justify-center rounded-full hover:bg-surface-hover"><X className="size-3" /></button>
            </span>
          )}
          <button onClick={() => { setTexto(''); onFiltro({}); }} className="text-text-muted hover:text-text hover:underline">Limpar {ativos > 1 ? `os ${ativos} filtros` : 'o filtro'}</button>
        </div>
      )}
    </div>
  );
}

function FilterMenu({ rotulo, valor, opcoes, onChange, mono }: {
  rotulo: string; valor?: string; opcoes: { id: string; nome: string; n?: number }[]; onChange: (v: string | undefined) => void; mono?: boolean;
}) {
  const [busca, setBusca] = useState('');
  const atual = opcoes.find((o) => o.id === valor);
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (t ? opcoes.filter((o) => o.nome.toLowerCase().includes(t)) : opcoes).slice(0, 80);
  }, [opcoes, busca]);
  if (!opcoes.length && !valor) return null;
  return (
    <MenuRoot onOpenChange={(aberto) => !aberto && setBusca('')}>
      <MenuTrigger asChild>
        <button className={cn('flex h-8 max-w-[220px] shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs transition-colors',
          valor ? 'border-text-muted/60 bg-surface-hover text-text' : 'border-border-strong text-text-muted hover:text-text')}>
          <span className="truncate">{valor ? <>{rotulo}: <span className={cn(mono && 'font-mono')}>{atual?.nome ?? valor}</span></> : rotulo}</span>
          <ChevronDown className="size-3.5 shrink-0" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[340px]">
        {opcoes.length > 8 && (
          <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder={`Buscar ${rotulo.toLowerCase()}`}
            className="mb-1 h-8 w-full rounded-md border border-border-strong bg-black/10 px-2 text-sm text-text outline-none placeholder:text-text-dim" />
        )}
        {valor && <MenuItem onSelect={() => onChange(undefined)}>Todos</MenuItem>}
        {lista.map((o) => (
          <MenuItem key={o.id} checked={o.id === valor} hint={o.n != null ? fmtNum(o.n) : undefined} onSelect={() => onChange(o.id)}>
            <span className={cn(mono && 'font-mono')}>{o.nome}</span>
          </MenuItem>
        ))}
        {!lista.length && <p className="px-2 py-2 text-xs text-text-muted">Nada encontrado.</p>}
      </MenuContent>
    </MenuRoot>
  );
}

function LogsWelcome({ onConfig }: { onConfig: () => void }) {
  const passos = [
    { icon: <Database />, titulo: 'Conecte o Kibana', texto: 'Endereço, usuário e os índices de log. A senha vai para o cofre do sistema.' },
    { icon: <Layers />, titulo: 'O AgentOps agrupa e analisa', texto: 'Cada bug vira uma assinatura (exceção + seu código no stack). Seis detectores apontam o que é novo, regressão, pico ou só homologação.' },
    { icon: <Bot />, titulo: 'Os agentes caçam', texto: 'Um clique manda o erro para um agente no projeto. Agentes com logs ligados recebem os erros e os pontos quentes do código sozinhos.' },
  ];
  return (
    <div className="flex h-full flex-col">
      <ViewHeader>{null}</ViewHeader>
      <div className="flex flex-1 items-center justify-center p-8 pb-24">
        <div className="fade-up flex max-w-[640px] flex-col items-center text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-[18px] bg-surface text-text-muted [&_svg]:size-6"><Activity /></div>
          <h2 className="text-xl font-semibold">Logs de produção</h2>
          <p className="mt-1.5 max-w-md text-sm text-text-muted">Traga os erros do Kibana para perto do código e deixe os agentes acharem a causa antes que o cliente ligue.</p>
          <div className="mt-6 grid grid-cols-3 gap-3 text-left">
            {passos.map((p, i) => (
              <div key={p.titulo} className="rounded-lg border border-border bg-surface p-3">
                <div className="mb-2 flex items-center gap-2 text-text-muted [&_svg]:size-4">{p.icon}<span className="text-xs text-text-dim">{i + 1}</span></div>
                <p className="text-sm font-medium">{p.titulo}</p>
                <p className="mt-1 text-xs text-text-muted">{p.texto}</p>
              </div>
            ))}
          </div>
          <div className="mt-6"><PillButton onClick={onConfig}><Database /> Conectar o Kibana</PillButton></div>
        </div>
      </div>
    </div>
  );
}

function TeamCard({ onTeam }: { onTeam: () => void }) {
  return (
    <section className="flex items-center gap-4 rounded-lg border border-border bg-gradient-to-r from-accent/10 to-transparent p-4">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent-text"><Sparkles className="size-5" /></div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Time de caça a bugs</p>
        <p className="text-xs text-text-muted">Cria na pasta que você escolher o Caçador de bugs (lê os erros e propõe correções), o Revisor preventivo (procura bugs nos fluxos antes do usuário) e o workflow caca-bugs ligando os dois. Bom para agendar toda manhã.</p>
      </div>
      <button onClick={onTeam} className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover"><WorkflowIcon className="size-3.5" />Montar o time</button>
    </section>
  );
}

export function Stat({ icon, tom, rotulo, valor, onClick, title }: { icon: ReactNode; tom: string; rotulo: string; valor: string; onClick?: () => void; title?: string }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag onClick={onClick} title={title} className={cn('flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 text-left', onClick && 'hover:bg-surface-hover')}>
      <span className="flex items-center gap-2 text-xs text-text-muted">
        <span className={cn('flex size-6 items-center justify-center rounded-md [&_svg]:size-3.5', tom)}>{icon}</span>
        {rotulo}
      </span>
      <span className="text-2xl font-semibold tabular-nums">{valor}</span>
    </Tag>
  );
}

const fmtVisto = (iso: string) => new Date(iso.length === 13 ? `${iso}:00:00Z` : iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * Card de número da tela de um erro que abre, numa lista suspensa, o que ele conta (servidores, ambientes,
 * clientes, versões), com ocorrências e quando apareceu. Busca quando a lista é longa; `onItem` torna as linhas clicáveis.
 */
function StatList({ icon, tom, rotulo, valor, titulo, itens, total, vazio, onItem, itemDica, mono }: {
  icon: ReactNode; tom: string; rotulo: string; valor: string; titulo: string; itens: (Distribution & { sub?: string })[];
  /** Quantos existem na janela; maior que a lista quando ela veio cortada. */
  total?: number; vazio: string;
  onItem?: (chave: string) => void; itemDica?: string; mono?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const soma = itens.reduce((s, i) => s + i.n, 0);
  const max = Math.max(1, ...itens.map((i) => i.n));
  const t = busca.trim().toLowerCase();
  const lista = t ? itens.filter((i) => [i.chave, i.rotulo, i.sub].some((x) => x?.toLowerCase().includes(t))) : itens;
  return (
    <P.Root open={aberto} onOpenChange={(o) => { setAberto(o); if (!o) setBusca(''); }}>
      <P.Trigger asChild>
        <button title={`Ver ${titulo.toLowerCase()}`}
          className="group flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3 text-left outline-none transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-accent/50 data-[state=open]:border-border-strong data-[state=open]:bg-surface-hover">
          <span className="flex items-center gap-2 text-xs text-text-muted">
            <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md [&_svg]:size-3.5', tom)}>{icon}</span>
            <span className="min-w-0 flex-1 truncate">{rotulo}</span>
            <ChevronDown className="size-3.5 shrink-0 text-text-dim transition-transform group-hover:text-text-muted group-data-[state=open]:rotate-180" />
          </span>
          <span className="text-2xl font-semibold tabular-nums">{valor}</span>
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content align="start" sideOffset={6} collisionPadding={10}
          className="pop z-50 flex max-h-[min(440px,var(--radix-popover-content-available-height))] w-[360px] flex-col overflow-hidden rounded-card border border-border-strong bg-surface-raised shadow-2xl shadow-black/60 outline-none">
          <div className="flex items-baseline justify-between gap-2 border-b border-border px-3.5 pb-2 pt-3">
            <p className="truncate text-sm font-semibold">{titulo}</p>
            {itens.length > 0 && (
              <span className="shrink-0 text-xs tabular-nums text-text-muted">
                {total && total > itens.length ? `${fmtNum(itens.length)} de ${fmtNum(total)}` : fmtNum(itens.length)} · {fmtNum(soma)} ocorr.
              </span>
            )}
          </div>
          {itens.length > 8 && (
            <label className="mx-2.5 mt-2 flex h-8 shrink-0 items-center gap-2 rounded-md border border-border-strong bg-black/10 px-2.5 focus-within:border-text-muted/60">
              <Search className="size-3.5 shrink-0 text-text-dim" />
              <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar"
                className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-dim" />
            </label>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {!itens.length ? <p className="px-2 py-5 text-center text-sm text-text-muted">{vazio}</p>
              : !lista.length ? <p className="px-2 py-4 text-center text-sm text-text-muted">Nada encontrado.</p>
                : lista.map((i) => {
                  const Tag = onItem ? 'button' : 'div';
                  return (
                    <Tag key={i.chave} onClick={onItem ? () => { setAberto(false); onItem(i.chave); } : undefined}
                      title={`Primeira vez: ${fmtVisto(i.primeira)}\nÚltima: ${fmtVisto(i.ultima)}`}
                      className={cn('relative flex w-full items-center gap-2 overflow-hidden rounded-md px-2.5 py-1.5 text-left', onItem && 'hover:bg-surface-hover')}>
                      <span aria-hidden className="absolute inset-y-1 left-0 rounded-r-[4px] bg-accent/15" style={{ width: `${Math.max(2, (i.n / max) * 100)}%` }} />
                      <span className="relative flex min-w-0 flex-1 flex-col">
                        <span className={cn('selectable truncate text-sm text-text', mono && 'font-mono')}>{i.rotulo ?? i.chave}</span>
                        <span className="truncate text-[11px] text-text-dim">{i.sub ? `${i.sub} · ` : ''}última {fmtVisto(i.ultima)}</span>
                      </span>
                      <span className="relative shrink-0 text-right text-sm tabular-nums text-text-secondary">
                        {fmtNum(i.n)}<span className="ml-1.5 text-[11px] text-text-dim">{Math.round((i.n / Math.max(1, soma)) * 100)}%</span>
                      </span>
                    </Tag>
                  );
                })}
          </div>
          {total !== undefined && total > itens.length && <p className="border-t border-border px-3.5 py-2 text-[11px] text-text-dim">Mostrando os {fmtNum(itens.length)} com mais ocorrências.</p>}
          {onItem && itens.length > 0 && itemDica && <p className="border-t border-border px-3.5 py-2 text-[11px] text-text-dim">{itemDica}</p>}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

const ORDEM_DETECTORES: DetectorId[] = ['nova', 'regressao', 'pico', 'espalhamento', 'canario', 'divergencia'];
const fmtDiaHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * O que o radar conseguiu olhar: coleta parada, histórico ainda curto e quais detectores já rodam.
 * Com o radar vazio, é isto que diz se é "nada errado" ou "ainda não dá para saber".
 */
function RadarStatusCard({ radar, vazio, ocupado, onColetar }: { radar: RadarStatus; vazio: boolean; ocupado: boolean; onColetar: () => void }) {
  const aquecendo = radar.esperando.length > 0;
  if (!vazio && !aquecendo && !radar.atrasada) return null;
  // contínuas: as últimas horasRecentes comparadas com horasMinimo antes delas
  const precisa = radar.horasMinimo + radar.horasRecentes;
  const pct = Math.min(100, Math.round((radar.horasColetadas / precisa) * 100));
  const faltam = Math.max(0, precisa - radar.horasColetadas);
  const ligaEm = new Date(Date.parse(radar.ate) + faltam * 3600e3);
  return (
    <div className="mb-2 overflow-hidden rounded-lg border border-border bg-surface">
      {radar.atrasada && (
        <div className="flex items-center gap-3 border-b border-border bg-warning/10 px-4 py-2.5 text-sm">
          <Clock className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1 text-text-secondary">
            <strong className="font-medium text-warning">Coleta parada desde {fmtDiaHora(radar.ate)}.</strong> O radar analisou até lá. Se o Kibana precisa de VPN, ligue e colete de novo.
          </span>
          {!ocupado && <button onClick={onColetar} className="flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-light px-3 text-xs font-semibold text-light-fg hover:bg-white"><RefreshCw className="size-3.5" />Coletar agora</button>}
        </div>
      )}
      <div className="flex flex-col gap-3 px-4 py-3.5">
        {aquecendo ? (
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent-text"><Radar className="size-4.5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-text">
                Aquecendo o radar: <strong className="tabular-nums">{radar.horasColetadas} h</strong> de {precisa} h de coleta contínua
              </p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-hover" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Histórico do radar">
                <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-text" style={{ width: `${Math.max(pct, 3)}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-text-muted">
                Os detectores que comparam com o passado precisam de {radar.horasMinimo} h antes das últimas {radar.horasRecentes} h (o pico, de {3 * radar.horasRecentes} h).
                {faltam > 0 && <> Com a coleta seguindo, os primeiros ligam por volta de <strong className="font-medium text-text-secondary">{fmtDiaHora(ligaEm.toISOString())}</strong>.</>}
              </p>
            </div>
          </div>
        ) : vazio ? (
          <p className="flex items-center gap-2 text-sm text-text-secondary"><Check className="size-4 text-success" />Nada fora do normal: nenhum erro novo, regressão, pico ou espalhamento aberto.</p>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {ORDEM_DETECTORES.map((d) => {
            const ligado = radar.ligados.includes(d);
            return (
              <span key={d} title={DETECTOR_HINT[d]}
                className={cn('inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium', ligado ? DETECTOR_AVATAR[d] : 'bg-surface-hover text-text-dim')}>
                {ligado ? <DetectorIcon detector={d} className="size-3" /> : <Clock className="size-3" />}
                {DETECTOR_LABEL[d]}
                <span className={ligado ? 'opacity-70' : ''}>{ligado ? 'ligado' : 'aguardando'}</span>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function Alert({ children, tom = 'erro' }: { children: ReactNode; tom?: 'erro' | 'aviso' | 'info' }) {
  return (
    <div className={cn('flex items-start gap-2 rounded-lg px-3 py-2 text-sm', tom === 'erro' ? 'bg-danger/12 text-danger-text' : tom === 'aviso' ? 'bg-warning/12 text-warning' : 'bg-surface text-text-muted')}>
      <CircleAlert className="mt-px size-4 shrink-0" />
      <span className="selectable">{children}</span>
    </div>
  );
}

function FindingCard({ f, onClick }: { f: StoredFinding; onClick: () => void }) {
  const d = f.detalhe as Record<string, any>;
  const ambientes = Array.isArray(d.ambientes) ? d.ambientes.length : d.ambiente ? 1 : 0;
  return (
    <button onClick={onClick} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-surface p-3 text-left transition-colors hover:bg-surface-hover">
      <span className="flex items-center gap-2">
        <DetectorBadge detector={f.detector} />
        <span className={cn('text-[11px]', STATUS_TOM[f.status])}>{FINDING_STATUS_LABEL[f.status]}</span>
        <span className="ml-auto text-[11px] tabular-nums text-text-dim" title="Pontuação: detector x volume x clientes x ambientes">{f.pontuacao}</span>
      </span>
      <span className="line-clamp-2 text-sm font-medium leading-5 [overflow-wrap:anywhere]">{f.titulo.replace(/^[^:]+:\s*/, '')}</span>
      <span className="flex gap-3 text-xs text-text-muted">
        {d.ocorrencias != null && <span>{fmtNum(d.ocorrencias)} ocorrências</span>}
        {ambientes > 0 && <span>{ambientes} ambiente(s)</span>}
        {d.tenants ? <span>{d.tenants} cliente(s)</span> : null}
      </span>
    </button>
  );
}

export function SignatureTable({ itens, achados, onOpen, vazio }: { itens: SignatureSummary[]; achados?: StoredFinding[]; onOpen: (id: string) => void; vazio?: string }) {
  if (!itens.length) return <p className="px-1 text-sm text-text-muted">{vazio ?? 'Nenhum erro nessa janela.'}</p>;
  const max = Math.max(...itens.map((i) => i.n));
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      {itens.map((s) => {
        const dets = [...new Set((achados ?? []).filter((a) => a.assinatura === s.id && a.status !== 'ignorado' && a.status !== 'corrigido').map((a) => a.detector))];
        return (
          <button key={s.id} onClick={() => onOpen(s.id)} className="relative flex w-full items-center gap-3 border-b border-border px-3 py-2 text-left last:border-b-0 hover:bg-surface-hover">
            <span aria-hidden className="absolute inset-y-0 left-0 bg-gradient-to-r from-accent/[0.04] to-accent/[0.14]" style={{ width: `${(s.n / max) * 100}%` }} />
            <span className="relative min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <ErrorIcon assinatura={s.id} tipo={s.tipo} categoria={s.categoria} severidade={s.severidade ?? 'media'} className="size-3.5" />
                <strong className="truncate text-sm font-medium">{shortType(s.tipo)}</strong>
                {dets.map((d) => <DetectorBadge key={d} detector={d} compact />)}
              </span>
              <span className="block truncate font-mono text-xs text-text-muted">{whereLabel(s.frames, s.mensagem)}</span>
            </span>
            <span className="relative flex shrink-0 gap-4 text-xs tabular-nums text-text-muted">
              <span title="Ambientes">{s.ambientes} amb.</span>
              <span title="Clientes (tenants)" className="w-12 text-right">{s.tenants ? `${s.tenants} cli.` : ''}</span>
              <span title="Última ocorrência" className="w-10 text-right">{ago(s.ultimaHora)}</span>
              <strong className="w-14 text-right text-sm text-text">{fmtNum(s.n)}</strong>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- um erro ----------

export function SignatureView({ id, horas, onHoras, config, projects, onOpenChat, onOpenEnvironment }: {
  id: string;
  horas: number;
  onHoras: (h: number) => void;
  config: Config | null;
  projects: Project[];
  onOpenChat: (chatId: string, projetoId: string) => void;
  onOpenEnvironment: (ambiente: string) => void;
}) {
  const [det, setDet] = useState<SignatureDetail | null | undefined>();
  const [erro, setErro] = useState<string>();
  const [enviar, setEnviar] = useState(false);
  const [copiado, setCopiado] = useState(false);

  const load = () => window.agentops.logSignature(id, horas).then((d) => setDet(d ?? null)).catch((e) => setErro(errMsg(e)));
  useEffect(() => { setDet(undefined); void load(); }, [id, horas]);
  useEffect(() => window.agentops.onLogsChanged(() => void load()), [id, horas]);

  if (det === undefined) return <div className="flex h-full items-center justify-center"><Loader2 className="size-5 animate-spin text-text-muted" /></div>;
  if (det === null) return <div className="flex h-full items-center justify-center text-sm text-text-muted">Este erro saiu da janela guardada.</div>;

  const a = det.assinatura;
  const total = det.serie.reduce((s, x) => s + x.n, 0);
  // "N/A" = o log não trouxe o campo: não conta nos cards nem nas listas
  const valido = (d: Distribution) => d.chave !== 'N/A';
  const ambientes = det.ambientes.filter(valido);
  // cliente = ambiente + tenant (o mesmo número em outro ambiente é outro cliente), com o nome quando se sabe
  const tenants = det.tenants.filter(valido).map((t) => ({
    ...t,
    chave: `${t.ambiente ?? ''}|${t.chave}`,
    rotulo: t.rotulo ?? `Tenant ${t.chave}`,
    sub: t.ambiente ? `${t.ambiente} · tenant ${t.chave}` : `tenant ${t.chave}`,
  }));
  const versoes = det.versoes.filter(valido);
  const hosts = det.hosts.filter(valido);
  const janela = horas >= 48 ? `${horas / 24} d` : `${horas} h`;
  // as listas podem vir cortadas (as maiores primeiro): os cards mostram quantos existem de fato
  const alcance = {
    ambientes: Math.max(ambientes.length, det.alcance?.ambientes ?? 0),
    tenants: Math.max(tenants.length, det.alcance?.tenants ?? 0),
    versoes: Math.max(versoes.length, det.alcance?.versoes ?? 0),
    hosts: Math.max(hosts.length, det.alcance?.hosts ?? 0),
  };
  const categoria = CATEGORY_INFO[categoryOf(a.categoria)];
  const abertos = det.achados.filter((f) => f.status !== 'ignorado');
  const status = det.achados[0]?.status;

  const setStatus = async (s: FindingStatus) => {
    try {
      for (const f of det.achados) await window.agentops.setFindingStatus(f.chave, s);
      await load();
    } catch (e) {
      setErro(errMsg(e));
    }
  };
  const silenciar = async () => {
    const motivo = prompt('Por que silenciar este erro? Ele sai da análise e só conta como ruído.', `Conhecido: ${shortType(a.tipoRaiz)}`);
    if (motivo === null) return;
    try {
      await window.agentops.silenceSignature(a.id, motivo);
      await load();
    } catch (e) {
      setErro(errMsg(e));
    }
  };
  const copiar = async () => {
    const amostra = det.amostras[0]?.mensagem ?? a.mensagemNormalizada;
    await navigator.clipboard.writeText(`${a.tipoRaiz}\n${a.frames.map((f) => `  at ${f.metodo}${f.arquivo ? ` (${f.arquivo}${f.linha ? `:${f.linha}` : ''})` : ''}`).join('\n')}\n\n${amostra}`);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  };

  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        <HeaderTab icon={<ErrorIcon assinatura={a.id} tipo={a.tipo} categoria={a.categoria} severidade={a.severidade ?? 'media'} className="size-3.5" />} title={shortType(a.tipoRaiz)} sub={a.frames[0] ? whereLabel(a.frames, '') : 'sem stack'} />
        <div className="no-drag ml-auto flex shrink-0 items-center gap-1.5">
          <ErrorIconPicker assinatura={a.id} tipo={a.tipo} categoria={a.categoria} severidade={a.severidade ?? 'media'} align="end">
            <button title="Escolher o ícone deste erro, do tipo ou da categoria" className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-strong bg-surface px-2.5 text-[13px] text-text-secondary hover:bg-surface-hover hover:text-text">
              <ErrorIcon assinatura={a.id} tipo={a.tipo} categoria={a.categoria} severidade={a.severidade ?? 'media'} className="size-4" />Ícone
            </button>
          </ErrorIconPicker>
          <WindowPicker horas={horas} onChange={onHoras} />
          {det.achados.length > 0 && (
            <MenuRoot>
              <MenuTrigger asChild>
                <button className="flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-border-strong bg-surface px-2.5 text-[13px] text-text hover:bg-surface-hover">
                  <span className={status ? STATUS_TOM[status] : ''}>{status ? FINDING_STATUS_LABEL[status] : 'Status'}</span><ChevronDown className="size-3.5 text-text-muted" />
                </button>
              </MenuTrigger>
              <MenuContent align="end">
                {(Object.keys(FINDING_STATUS_LABEL) as FindingStatus[]).map((s) => <MenuItem key={s} checked={s === status} onSelect={() => void setStatus(s)}>{FINDING_STATUS_LABEL[s]}</MenuItem>)}
              </MenuContent>
            </MenuRoot>
          )}
          <button onClick={() => void silenciar()} title="Silenciar: vira regra de ruído" aria-label="Silenciar" className="flex size-8 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-hover hover:text-text"><BellOff className="size-4" /></button>
          <button onClick={() => void copiar()} title="Copiar o erro" aria-label="Copiar o erro" className="flex size-8 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-hover hover:text-text">{copiado ? <Check className="size-4" /> : <Copy className="size-4" />}</button>
          <button onClick={() => setEnviar(true)} className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-light px-3 text-[13px] font-semibold text-light-fg hover:bg-white"><Send className="size-4" />Mandar para agente</button>
        </div>
      </ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[920px] flex-col gap-6 px-6 pb-16 pt-4">
          {erro && <Alert>{erro}</Alert>}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span title={categoria.descricao} className="flex h-6 items-center gap-1.5 rounded-full border border-border-strong px-2 text-xs text-text-secondary">
                <CategoryIcon categoria={a.categoria} className="size-3.5" />{categoria.rotulo}
              </span>
              {a.severidade && (
                <span title="Severidade derivada do nível do log, do tipo e da mensagem" className="flex h-6 items-center gap-1.5 rounded-full border border-border-strong px-2 text-xs text-text-secondary">
                  <SeverityDot severidade={a.severidade} />Severidade {SEVERITY_LABEL[a.severidade].toLowerCase()}
                </span>
              )}
              {[...new Set(abertos.map((f) => f.detector))].map((d) => <DetectorBadge key={d} detector={d} />)}
              <span className="text-xs text-text-dim">assinatura {a.id} · fonte {a.fonte} · desde {new Date(a.primeiraVez).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <h1 className="selectable font-mono text-lg font-semibold leading-6 [overflow-wrap:anywhere]">{a.tipoRaiz}</h1>
            {a.tipo !== a.tipoRaiz && <p className="selectable font-mono text-xs text-text-muted">dentro de {a.tipo}</p>}
            <p className="selectable text-sm text-text-secondary [overflow-wrap:anywhere]">{a.mensagemNormalizada}</p>
          </div>

          {abertos.map((f) => (
            <div key={f.chave} className="rounded-lg border border-border bg-surface px-3.5 py-2.5 text-sm">
              <p className="font-medium">{f.titulo}</p>
              <p className="text-xs text-text-muted">{DETECTOR_HINT[f.detector]}</p>
              <FindingFacts f={f} onOpenEnvironment={onOpenEnvironment} />
            </div>
          ))}

          <div className="grid grid-cols-4 gap-3">
            <StatList icon={<Activity />} tom="bg-accent/15 text-accent-text" rotulo={`Ocorrências (${janela})`} valor={fmtNum(total)}
              titulo={`Ocorrências por servidor (${janela})`} itens={hosts} total={alcance.hosts} vazio="Os logs não trazem o servidor." />
            <StatList icon={<Server />} tom="bg-success/12 text-success" rotulo="Ambientes" valor={fmtNum(alcance.ambientes)}
              titulo={`Ambientes (${janela})`} itens={ambientes} total={alcance.ambientes} vazio="Os logs não trazem o ambiente."
              onItem={onOpenEnvironment} itemDica="Clique num ambiente para ver os erros dele." />
            <StatList icon={<Users />} tom="bg-chat/15 text-chat" rotulo="Clientes" valor={fmtNum(alcance.tenants)}
              titulo={`Clientes (tenants) (${janela})`} itens={tenants} total={alcance.tenants} vazio="Os logs não trazem tenant." />
            <StatList icon={<Layers />} tom="bg-surface-hover text-text-muted" rotulo="Versões" valor={fmtNum(alcance.versoes)}
              titulo={`Versões (${janela})`} itens={versoes} total={alcance.versoes} vazio="Os logs não trazem versão." mono />
          </div>

          <section className="rounded-lg border border-border bg-surface px-4 pb-3 pt-7"><HourlyBars serie={det.serie} height={90} /></section>

          {a.frames.length > 0 && (
            <Section title="Seu código no stack (do erro para fora)">
              <div className="overflow-hidden rounded-lg border border-border">
                {a.frames.map((f, i) => (
                  <div key={i} className="flex items-center gap-2.5 border-b border-border px-3 py-2 last:border-b-0">
                    <FileCode2 className={cn('size-4 shrink-0', i === 0 ? 'text-warning' : 'text-text-dim')} />
                    <span className="selectable min-w-0 flex-1 truncate font-mono text-sm">{f.metodo}</span>
                    {f.arquivo && <span className="selectable shrink-0 truncate font-mono text-xs text-text-muted">{f.arquivo.split(/[\\/]/).slice(-2).join('/')}{f.linha ? `:${f.linha}` : ''}</span>}
                  </div>
                ))}
              </div>
            </Section>
          )}

          <div className="grid grid-cols-2 gap-6">
            <Section title="Ambientes"><DistributionList itens={ambientes} onClick={onOpenEnvironment} vazio="Os logs não trazem o ambiente." /></Section>
            <Section title="Versões"><DistributionList itens={versoes} vazio="Os logs não trazem versão." /></Section>
            <Section title="Servidores"><DistributionList itens={hosts} vazio="Os logs não trazem o servidor." /></Section>
            <Section title="Clientes (tenants)"><DistributionList itens={tenants} vazio="Os logs não trazem tenant." /></Section>
          </div>

          <Section title="Amostras (dados pessoais mascarados)">
            {det.amostras.length ? det.amostras.map((s) => (
              <details key={s.docId} className="group rounded-lg border border-border bg-surface" open={s === det.amostras[0]}>
                <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-xs text-text-muted">
                  <span>{new Date(s.ts).toLocaleString('pt-BR')}</span><span>·</span><span>{s.ambiente}</span><span>·</span><span>{s.host}</span>
                  {s.versao !== 'N/A' && <><span>·</span><span>v{s.versao}</span></>}
                  {s.tenant !== 'N/A' && <><span>·</span><span>{s.tenant}</span></>}
                </summary>
                <pre className="selectable max-h-80 overflow-auto border-t border-border px-3 py-2 font-mono text-xs leading-5 text-text-secondary">{s.mensagem}</pre>
              </details>
            )) : <p className="px-1 text-sm text-text-muted">Sem amostras guardadas.</p>}
          </Section>
        </div>
      </div>
      <InvestigateDialog open={enviar} onOpenChange={setEnviar} assinatura={a.id} titulo={`${shortType(a.tipoRaiz)}${a.frames[0] ? ` em ${whereLabel(a.frames, '')}` : ''}`}
        config={config} projects={projects} onOpenChat={onOpenChat} />
    </div>
  );
}

function FindingFacts({ f, onOpenEnvironment }: { f: StoredFinding; onOpenEnvironment: (a: string) => void }) {
  const d = f.detalhe as Record<string, any>;
  const itens: ReactNode[] = [];
  if (Array.isArray(d.regressoes)) {
    for (const r of d.regressoes) {
      itens.push(<span key={`r${r.ambiente}`}><Amb nome={r.ambiente} onClick={onOpenEnvironment} /> passou de <b>{r.versaoAnterior ?? '?'}</b> para <b>{r.versao}</b> em {new Date(r.desde).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}{r.versaoAnterior && <> · <code className="selectable font-mono">git log {r.versaoAnterior}..{r.versao}</code></>}</span>);
    }
  }
  if (d.medianaBase != null) itens.push(<span key="p">{fmtNum(d.recente)} nas últimas horas contra mediana {fmtNum(d.medianaBase)} em <Amb nome={d.ambiente} onClick={onOpenEnvironment} /></span>);
  if (Array.isArray(d.ambientesNovos)) itens.push(<span key="e">Novos ambientes: {d.ambientesNovos.map((a: string, i: number) => <span key={a}>{i > 0 && ', '}<Amb nome={a} onClick={onOpenEnvironment} /></span>)}</span>);
  if (Array.isArray(d.servidores) && f.detector === 'divergencia') {
    itens.push(<span key="d">{d.servidores.map((s: { host: string; versao: string }) => `${s.host}: ${s.versao}`).join(' · ')}</span>);
  }
  if (!itens.length) return null;
  return <div className="mt-1.5 flex flex-col gap-0.5 text-xs text-text-secondary">{itens}</div>;
}

const Amb = ({ nome, onClick }: { nome: string; onClick: (a: string) => void }) => (
  <button onClick={() => onClick(nome)} className="font-medium text-accent-text hover:underline">{nome}</button>
);

// ---------- mandar para agente ----------

const PEDIDOS = [
  { id: 'corrigir' as const, titulo: 'Achar a causa e corrigir', texto: 'Investigue este erro de produção no código deste projeto: explique a causa provável, proponha a correção e diga como testar. Não faça commit.' },
  { id: 'prevenir' as const, titulo: 'Corrigir e prevenir os vizinhos', texto: 'Este erro está acontecendo em produção. Ache a causa, proponha a correção e revise os fluxos vizinhos que podem quebrar do mesmo jeito, com a correção sugerida para cada um.' },
  { id: 'explicar' as const, titulo: 'Só explicar o impacto', texto: 'Explique em linguagem simples o que este erro significa para o usuário, quais telas ou fluxos são afetados e quão urgente é. Não altere arquivos.' },
];

export function InvestigateDialog({ open, onOpenChange, assinatura, titulo, config, projects, onOpenChat }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  assinatura: string;
  titulo: string;
  config: Config | null;
  projects: Project[];
  onOpenChat: (chatId: string, projetoId: string) => void;
}) {
  const cacador = config?.agents.find((a) => a.logs?.modo === 'erros') ?? config?.agents[0];
  const [alvo, setAlvo] = useState<ChatTarget>(cacador ? { tipo: 'agente', nome: cacador.nome } : { tipo: 'direto', motor: 'claude' });
  const [projetoId, setProjetoId] = useState(projects[0]?.id ?? '');
  const [pedido, setPedido] = useState(PEDIDOS[0]!.texto);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string>();
  const projeto = projects.find((p) => p.id === projetoId);

  const enviar = async () => {
    setEnviando(true);
    setErro(undefined);
    try {
      const chat = await window.agentops.investigateLog({ assinatura, projetoId, alvo, pedido });
      onOpenChange(false);
      onOpenChat(chat.id, projetoId);
    } catch (e) {
      setErro(errMsg(e));
    } finally {
      setEnviando(false);
    }
  };

  const botao = 'flex h-[38px] min-w-0 items-center gap-2 rounded-md border border-border-strong bg-black/10 px-[11px] text-left text-md hover:border-text-muted/60';
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Mandar para agente" description={<>Abre uma conversa no projeto com <b className="text-text">{titulo}</b>: stack, ambientes, versões e amostras mascaradas.</>}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quem investiga">
            <TargetMenu config={config} value={alvo} plan={false} onChange={setAlvo}>
              <button type="button" className={botao}><span className="min-w-0 flex-1"><TargetBadge alvo={alvo} /></span><ChevronDown className="size-4 shrink-0 text-text-muted" /></button>
            </TargetMenu>
          </Field>
          <Field label="Projeto (código do sistema)">
            <MenuRoot>
              <MenuTrigger asChild>
                <button type="button" className={botao}><span className={cn('min-w-0 flex-1 truncate', !projeto && 'text-text-dim')}>{projeto?.nome ?? 'Escolher projeto'}</span><ChevronDown className="size-4 shrink-0 text-text-muted" /></button>
              </MenuTrigger>
              <MenuContent className="w-[280px]">
                {projects.map((p) => <MenuItem key={p.id} checked={p.id === projetoId} hint={p.pasta} onSelect={() => setProjetoId(p.id)}>{p.nome}</MenuItem>)}
                {!projects.length && <p className="px-2 py-1.5 text-xs text-text-muted">Adicione um projeto na aba Projetos.</p>}
              </MenuContent>
            </MenuRoot>
          </Field>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PEDIDOS.map((p) => (
            <button key={p.id} onClick={() => setPedido(p.texto)}
              className={cn('rounded-full border px-2.5 py-1 text-xs', pedido === p.texto ? 'border-accent/60 bg-accent/10 text-text' : 'border-border-strong text-text-muted hover:bg-surface-hover hover:text-text')}>
              {p.titulo}
            </button>
          ))}
        </div>
        <Field label="Pedido"><Textarea rows={4} value={pedido} onChange={(e) => setPedido(e.target.value)} /></Field>
        {erro && <p className="flex items-center gap-1.5 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{erro}</p>}
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-xs text-text-dim"><Shield className="size-3.5" />CPF, e-mail, usuários e tokens vão mascarados.</span>
          <button onClick={() => void enviar()} disabled={!projeto || !pedido.trim() || enviando}
            className="flex h-8 items-center gap-1.5 rounded-full bg-light px-3.5 text-xs font-semibold text-light-fg hover:bg-white disabled:opacity-40">
            {enviando ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} Abrir conversa
          </button>
        </div>
      </div>
    </Dialog>
  );
}

