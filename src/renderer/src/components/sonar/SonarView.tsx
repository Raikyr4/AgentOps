import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Bug, ChevronDown, CircleCheck, CircleDashed, CircleX, ExternalLink, FileWarning, Flame, Gauge, KeyRound, Layers, Loader2, RefreshCw, Search, Send,
  Settings2, ShieldAlert, Square, TestTubes, TriangleAlert, Wrench, X,
} from 'lucide-react';
import type {
  ChatTarget, Config, Project, QualityGate, SonarHotspot, SonarIssue, SonarIssueFilter, SonarOverview, SonarProjectSummary, SonarProjectView, SonarRiskFile,
  SonarSeverity, SonarType,
} from '../../../../shared/api';
import { GATE_LABEL, SONAR_SEVERITIES, SONAR_SEVERITY_LABEL, SONAR_TYPE_LABEL, SONAR_TYPES } from '../../../../shared/sonar';
import { cn, errMsg } from '@/lib/utils';
import { samePath } from '@/lib/folders';
import { ViewHeader, HeaderTab } from '../ViewHeader';
import { Dialog } from '../ui/dialog';
import { Field, Textarea } from '../ui/input';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from '../ui/menu';
import { TargetMenu } from '../Pickers';
import { TargetBadge } from '../ScheduleForm';
import { PillButton } from '../EmptyState';
import { Alert, Stat } from '../logs/LogsView';
import { fmtNum } from '../logs/charts';
import { ago } from '../logs/common';

// ---------- peças ----------

const NOTA = ['', 'A', 'B', 'C', 'D', 'E'];
const letra = (n?: number) => (n ? NOTA[Math.min(5, Math.max(1, Math.round(n)))] ?? '' : '');
/** Nota A-E com cor de situação (sempre com a letra junto). */
const TOM_NOTA: Record<string, string> = {
  A: 'bg-success/15 text-success ring-success/30', B: 'bg-success/10 text-success ring-success/20',
  C: 'bg-warning/12 text-warning ring-warning/25', D: 'bg-warning/18 text-warning ring-warning/35', E: 'bg-danger/15 text-danger-text ring-danger/35',
};
const pct = (n?: number) => (n === undefined ? '—' : `${n.toFixed(1).replace('.', ',')}%`);
// Nome das métricas mais comuns nas condições do quality gate (as outras aparecem com a chave do Sonar).
const METRICA: Record<string, string> = {
  coverage: 'Cobertura', new_coverage: 'Cobertura do código novo',
  duplicated_lines_density: 'Duplicação', new_duplicated_lines_density: 'Duplicação do código novo',
  reliability_rating: 'Confiabilidade', new_reliability_rating: 'Confiabilidade do código novo',
  security_rating: 'Segurança', new_security_rating: 'Segurança do código novo',
  sqale_rating: 'Manutenibilidade', new_maintainability_rating: 'Manutenibilidade do código novo',
  security_hotspots_reviewed: 'Hotspots revisados', new_security_hotspots_reviewed: 'Hotspots revisados no código novo',
  violations: 'Apontamentos', new_violations: 'Apontamentos novos', bugs: 'Bugs', new_bugs: 'Bugs novos',
  vulnerabilities: 'Vulnerabilidades', new_vulnerabilities: 'Vulnerabilidades novas',
};
/** Valor de uma condição como a tela mostra: nota em letra, porcentagem com vírgula. */
function valorCondicao(metrica: string, v?: string) {
  if (v === undefined || v === '') return '?';
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  if (metrica.endsWith('rating')) return letra(n) || v;
  if (/coverage|density|reviewed/.test(metrica)) return pct(n);
  return v;
}
const tomCobertura = (n?: number) => (n === undefined ? 'bg-text-dim' : n >= 80 ? 'bg-success' : n >= 50 ? 'bg-warning' : 'bg-danger');

export function RatingBadge({ nota, size = 'md' }: { nota?: number; size?: 'sm' | 'md' | 'lg' }) {
  const l = letra(nota);
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-md font-semibold ring-1 ring-inset',
      size === 'lg' ? 'size-9 text-lg' : size === 'sm' ? 'size-5 text-[11px]' : 'size-6 text-xs',
      l ? TOM_NOTA[l] : 'bg-surface text-text-dim ring-border')}>{l || '–'}</span>
  );
}

const GATE_TOM: Record<QualityGate, { icon: ReactNode; cls: string }> = {
  OK: { icon: <CircleCheck />, cls: 'bg-success/12 text-success' },
  WARN: { icon: <TriangleAlert />, cls: 'bg-warning/12 text-warning' },
  ERROR: { icon: <CircleX />, cls: 'bg-danger/12 text-danger-text' },
  NONE: { icon: <CircleDashed />, cls: 'bg-surface text-text-muted' },
};

export function GateBadge({ gate, compact }: { gate: QualityGate; compact?: boolean }) {
  const t = GATE_TOM[gate];
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium [&_svg]:size-3.5', t.cls)}>
      {t.icon}{compact ? null : GATE_LABEL[gate]}
    </span>
  );
}

const TIPO_ICON: Record<SonarType, ReactNode> = { BUG: <Bug />, VULNERABILITY: <ShieldAlert />, CODE_SMELL: <Wrench /> };
const SEV_TOM: Record<SonarSeverity, string> = {
  BLOCKER: 'text-danger-text', CRITICAL: 'text-danger-text', MAJOR: 'text-warning', MINOR: 'text-text-muted', INFO: 'text-text-dim',
};
const PROB_LABEL = { HIGH: 'Alta', MEDIUM: 'Média', LOW: 'Baixa' } as const;
const PROB_TOM = { HIGH: 'bg-danger/15 text-danger-text', MEDIUM: 'bg-warning/12 text-warning', LOW: 'bg-surface text-text-muted' } as const;

function FilePath({ caminho, linha }: { caminho?: string; linha?: number }) {
  if (!caminho) return <span className="text-xs text-text-dim">sem arquivo</span>;
  const i = caminho.lastIndexOf('/');
  return (
    <span className="flex min-w-0 items-baseline font-mono text-xs" title={caminho}>
      {i > 0 && <span className="truncate text-text-dim">{caminho.slice(0, i + 1)}</span>}
      <span className="shrink-0 text-text">{caminho.slice(i + 1)}</span>
      {linha ? <span className="shrink-0 text-text-dim">:{linha}</span> : null}
    </span>
  );
}

function CoverageBar({ valor, className }: { valor?: number; className?: string }) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-white/8">
        {valor !== undefined && <span className={cn('block h-full rounded-full', tomCobertura(valor))} style={{ width: `${Math.max(3, Math.min(100, valor))}%` }} />}
      </span>
      <span className="tabular-nums text-xs text-text-secondary">{pct(valor)}</span>
    </span>
  );
}

function useSonarSync() {
  const [falha, setFalha] = useState<string>();
  const [pedindo, setPedindo] = useState(false);
  const sincronizar = async (forcar = false) => {
    setPedindo(true);
    setFalha(undefined);
    try { await window.agentops.syncSonar(forcar); } catch (e) { setFalha(errMsg(e)); } finally { setPedindo(false); }
  };
  return { falha, pedindo, sincronizar };
}

function SyncButton({ ocupado, onSync }: { ocupado: boolean; onSync: () => void }) {
  return ocupado ? (
    <button onClick={() => void window.agentops.stopSyncSonar()} title="Parar" className="flex h-7 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover">
      <Loader2 className="size-3.5 animate-spin" /> Sincronizando <Square className="size-2.5 fill-current" />
    </button>
  ) : (
    <button onClick={onSync} title="Busca a última análise de cada projeto no SonarQube" className="flex h-7 items-center gap-1.5 rounded-full bg-light px-3 text-xs font-semibold text-light-fg hover:bg-white">
      <RefreshCw className="size-3.5" /> Sincronizar
    </button>
  );
}

// ---------- painel geral ----------

export function SonarHome({ data, erro, onOpen, onConfig }: {
  data: SonarOverview | null;
  erro?: string;
  onOpen: (chave: string) => void;
  onConfig: () => void;
}) {
  const { falha, pedindo, sincronizar } = useSonarSync();
  if (data && !data.configurado) return <SonarWelcome onConfig={onConfig} />;
  const estado = data?.estado;
  const ocupado = pedindo || !!estado?.sincronizando;
  const projetos = data?.projetos ?? [];
  const reprovados = projetos.filter((p) => p.gate === 'ERROR').length;
  const bugs = projetos.reduce((s, p) => s + (p.medidas.bugs ?? 0) + (p.medidas.vulnerabilities ?? 0), 0);
  const risco = projetos.reduce((s, p) => s + p.risco, 0);
  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        <HeaderTab icon={<Gauge className="size-3.5 text-text-muted" />} title="Qualidade" sub={estado?.ultima ? `SonarQube · sincronizado ${ago(estado.ultima.em)}` : 'SonarQube'} />
        <div className="ml-auto flex items-center gap-1.5">
          <SyncButton ocupado={ocupado} onSync={() => void sincronizar()} />
          <button onClick={onConfig} title="Configurar o SonarQube" className="flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text"><Settings2 className="size-4" /></button>
        </div>
      </ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[920px] flex-col gap-6 px-6 pb-16 pt-4">
          {(falha || erro) && <Alert>{falha ?? erro}</Alert>}
          {estado?.progresso && ocupado && <p className="flex items-center gap-2 text-sm text-text-muted"><Loader2 className="size-3.5 animate-spin" />{estado.progresso}</p>}
          {!ocupado && estado?.ultima?.erro && <Alert tom="aviso">Última sincronização: {estado.ultima.erro}</Alert>}
          {!ocupado && !!estado?.ultima?.avisos.length && <Alert tom="info">{estado.ultima.avisos.slice(0, 3).join(' · ')}</Alert>}
          {!data ? <div className="flex justify-center py-16"><Loader2 className="size-5 animate-spin text-text-muted" /></div> : !projetos.length ? (
            <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">
              Nenhum projeto escolhido. Em <button onClick={onConfig} className="text-accent-text hover:underline">Configurar</button>, busque os projetos do SonarQube e ligue cada um à pasta do código.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-4 gap-3">
                <Stat icon={<Layers />} tom="bg-accent/15 text-accent-text" rotulo="Projetos" valor={fmtNum(projetos.length)} />
                <Stat icon={<CircleX />} tom="bg-danger/15 text-danger-text" rotulo="Quality gate reprovado" valor={fmtNum(reprovados)} />
                <Stat icon={<Bug />} tom="bg-warning/15 text-warning" rotulo="Bugs e vulnerabilidades" valor={fmtNum(bugs)} />
                <Stat icon={<Flame />} tom="bg-danger/15 text-danger-text" rotulo="Risco combinado" valor={fmtNum(risco)} title="Arquivos que falham em produção e têm apontamento no Sonar" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                {projetos.map((p) => <ProjectCard key={p.chave} p={p} onClick={() => onOpen(p.chave)} />)}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ProjectCard({ p, onClick }: { p: SonarProjectSummary; onClick: () => void }) {
  const m = p.medidas;
  return (
    <button onClick={onClick} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 text-left transition-colors hover:bg-surface-hover">
      <span className="flex items-start gap-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-md font-medium">{p.nome}</span>
          <span className="block truncate font-mono text-[11px] text-text-dim">{p.chave}{p.versao ? ` · v${p.versao}` : ''}</span>
        </span>
        <GateBadge gate={p.gate} />
      </span>
      {p.erro ? (
        <span className="flex items-start gap-1.5 text-xs text-danger-text"><TriangleAlert className="mt-px size-3.5 shrink-0" /><span className="line-clamp-2">{p.erro}</span></span>
      ) : !p.analise ? (
        <span className="text-xs text-text-muted">{p.sincronizado ? 'Sem análise no SonarQube.' : 'Ainda não sincronizado.'}</span>
      ) : (
        <>
          <span className="flex items-center gap-3 text-xs text-text-muted">
            <span className="flex items-center gap-1.5" title="Confiabilidade"><RatingBadge nota={m.reliability_rating} size="sm" />{fmtNum(m.bugs ?? 0)} bugs</span>
            <span className="flex items-center gap-1.5" title="Segurança"><RatingBadge nota={m.security_rating} size="sm" />{fmtNum(m.vulnerabilities ?? 0)} vuln.</span>
            <span className="flex items-center gap-1.5" title="Manutenibilidade"><RatingBadge nota={m.sqale_rating} size="sm" />{fmtNum(m.code_smells ?? 0)} smells</span>
          </span>
          <span className="flex items-center justify-between gap-2">
            <CoverageBar valor={m.coverage} />
            {p.risco > 0 ? (
              <span className="flex items-center gap-1 rounded-full bg-danger/12 px-2 py-0.5 text-xs font-medium text-danger-text"><Flame className="size-3.5" />{p.risco} em risco</span>
            ) : <span className="text-xs text-text-dim">análise {ago(p.analise)}</span>}
          </span>
        </>
      )}
    </button>
  );
}

function SonarWelcome({ onConfig }: { onConfig: () => void }) {
  const passos = [
    { icon: <KeyRound />, titulo: 'Conecte o SonarQube', texto: 'Endereço e um token de usuário. O token vai para o cofre do sistema; o AgentOps só lê.' },
    { icon: <Layers />, titulo: 'Ligue projeto e pasta', texto: 'Cada projeto do Sonar fica ligado à pasta do código. O AgentOps sugere pelo sonar-project.properties.' },
    { icon: <Flame />, titulo: 'Risco combinado', texto: 'Cruza o que quebra em produção (Kibana) com bugs e falta de teste do Sonar, e entrega isso aos agentes.' },
  ];
  return (
    <div className="flex h-full flex-col">
      <ViewHeader>{null}</ViewHeader>
      <div className="flex flex-1 items-center justify-center p-8 pb-24">
        <div className="fade-up flex max-w-[640px] flex-col items-center text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-[18px] bg-surface text-text-muted [&_svg]:size-6"><Gauge /></div>
          <h2 className="text-xl font-semibold">Qualidade do código</h2>
          <p className="mt-1.5 max-w-md text-sm text-text-muted">Traga a análise do SonarQube para perto dos agentes: eles corrigem os apontamentos e previnem bugs onde a produção já reclama.</p>
          <div className="mt-6 grid grid-cols-3 gap-3 text-left">
            {passos.map((p, i) => (
              <div key={p.titulo} className="rounded-lg border border-border bg-surface p-3">
                <div className="mb-2 flex items-center gap-2 text-text-muted [&_svg]:size-4">{p.icon}<span className="text-xs text-text-dim">{i + 1}</span></div>
                <p className="text-sm font-medium">{p.titulo}</p>
                <p className="mt-1 text-xs text-text-muted">{p.texto}</p>
              </div>
            ))}
          </div>
          <div className="mt-6"><PillButton onClick={onConfig}><Gauge /> Conectar o SonarQube</PillButton></div>
        </div>
      </div>
    </div>
  );
}

// ---------- um projeto ----------

type Aba = 'risco' | 'apontamentos' | 'hotspots' | 'arquivos';

export function SonarProjectScreen({ chave, ocupado: ocupadoFora, config, projects, onOpenChat, onConfig }: {
  chave: string;
  ocupado: boolean;
  config: Config | null;
  projects: Project[];
  onOpenChat: (chatId: string, projetoId: string) => void;
  onConfig: () => void;
}) {
  const [view, setView] = useState<SonarProjectView | null | undefined>(null);
  const [erro, setErro] = useState<string>();
  const [filtro, setFiltro] = useState<SonarIssueFilter>({});
  const [busca, setBusca] = useState('');
  const [limite, setLimite] = useState(100);
  const [aba, setAba] = useState<Aba | undefined>();
  const [mandar, setMandar] = useState<{ arquivo?: string } | undefined>();
  const { falha, pedindo, sincronizar } = useSonarSync();

  useEffect(() => {
    const t = setTimeout(() => setFiltro((f) => ({ ...f, texto: busca.trim() || undefined })), 250);
    return () => clearTimeout(t);
  }, [busca]);
  useEffect(() => setLimite(100), [filtro]);

  useEffect(() => {
    let vivo = true;
    const ler = () => window.agentops.sonarProject(chave, { ...filtro, limite }).then((v) => { if (vivo) { setView(v); setErro(undefined); } }).catch((e) => vivo && setErro(errMsg(e)));
    void ler();
    const off = window.agentops.onSonarChanged(() => void ler());
    return () => { vivo = false; off(); };
  }, [chave, filtro, limite]);

  // Aba inicial: risco combinado se houver, senão os apontamentos.
  const abaAtual: Aba = aba ?? (view && view.risco.length ? 'risco' : 'apontamentos');
  const base = view?.url?.replace(/\/dashboard\?id=.*$/, '');

  if (view === undefined) return <div className="flex h-full items-center justify-center text-sm text-text-muted">Projeto fora da lista do SonarQube.</div>;
  if (!view) return <div className="flex h-full items-center justify-center">{erro ? <Alert>{erro}</Alert> : <Loader2 className="size-5 animate-spin text-text-muted" />}</div>;
  const r = view.resumo;
  const m = r.medidas;
  const ocupado = ocupadoFora || pedindo;
  const falhas = view.condicoes.filter((c) => c.status === 'ERROR' || c.status === 'WARN');
  const divida = m.sqale_index ? (m.sqale_index >= 480 ? `${Math.round(m.sqale_index / 480)} d` : `${Math.max(1, Math.round(m.sqale_index / 60))} h`) : undefined;
  const totalTipos = SONAR_TYPES.reduce((s, t) => s + view.porTipo[t], 0);

  return (
    <div className="flex h-full flex-col">
      <ViewHeader>
        <HeaderTab icon={<Gauge className="size-3.5 text-text-muted" />} title={r.nome} sub={r.analise ? `análise ${ago(r.analise)}${r.versao ? ` · v${r.versao}` : ''}` : 'sem análise'} />
        <div className="ml-auto flex items-center gap-1.5">
          {view.url && (
            <a href={view.url} target="_blank" rel="noreferrer" title="Abrir no SonarQube" className="flex h-7 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover">
              <ExternalLink className="size-3.5" /> SonarQube
            </a>
          )}
          <button onClick={() => setMandar({})} className="flex h-7 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover"><Send className="size-3.5" />Mandar para agente</button>
          <SyncButton ocupado={ocupado} onSync={() => void sincronizar(true)} />
          <button onClick={onConfig} title="Configurar o SonarQube" className="flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text"><Settings2 className="size-4" /></button>
        </div>
      </ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[960px] flex-col gap-5 px-6 pb-16 pt-4">
          {(falha || erro || r.erro) && <Alert>{falha ?? erro ?? r.erro}</Alert>}

          <section className={cn('flex items-start gap-3 rounded-lg px-4 py-3', r.gate === 'ERROR' ? 'bg-danger/10' : r.gate === 'OK' ? 'bg-success/8' : 'bg-surface')}>
            <GateBadge gate={r.gate} />
            <div className="min-w-0 flex-1 text-sm">
              {falhas.length ? (
                <ul className="flex flex-col gap-0.5">
                  {falhas.map((c) => (
                    <li key={c.metrica} className="text-text-secondary">
                      <span className="text-text" title={c.metrica}>{METRICA[c.metrica] ?? c.metrica}</span> está em <b className="text-text">{valorCondicao(c.metrica, c.valor)}</b>{c.limite ? <> (limite {c.operador === 'LT' ? 'mínimo' : 'máximo'} {valorCondicao(c.metrica, c.limite)})</> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-text-muted">{r.gate === 'OK' ? 'Todas as condições do quality gate passaram na última análise.' : 'O projeto não tem quality gate avaliado.'}</span>
              )}
            </div>
            <span className="shrink-0 font-mono text-[11px] text-text-dim">{r.chave}</span>
          </section>

          <div className="grid grid-cols-6 gap-2.5">
            <Measure rotulo="Confiabilidade" nota={m.reliability_rating} valor={`${fmtNum(m.bugs ?? 0)} bugs`} />
            <Measure rotulo="Segurança" nota={m.security_rating} valor={`${fmtNum(m.vulnerabilities ?? 0)} vulnerab.`} />
            <Measure rotulo="Manutenibilidade" nota={m.sqale_rating} valor={`${fmtNum(m.code_smells ?? 0)} smells${divida ? ` · ${divida}` : ''}`} />
            <Measure rotulo="Cobertura" destaque={pct(m.coverage)} valor={<CoverageBar valor={m.coverage} className="[&>span:last-child]:hidden" />} />
            <Measure rotulo="Duplicação" destaque={pct(m.duplicated_lines_density)} valor={m.ncloc ? `${fmtNum(m.ncloc)} linhas` : ''} />
            <Measure rotulo="Hotspots" destaque={fmtNum(r.hotspots)} valor="para revisar" />
          </div>

          <div className="flex items-center gap-1 border-b border-border">
            <TabButton ativo={abaAtual === 'risco'} onClick={() => setAba('risco')} icon={<Flame />} rotulo="Risco combinado" n={view.risco.length} quente />
            <TabButton ativo={abaAtual === 'apontamentos'} onClick={() => setAba('apontamentos')} icon={<Bug />} rotulo="Apontamentos" n={totalTipos} />
            <TabButton ativo={abaAtual === 'hotspots'} onClick={() => setAba('hotspots')} icon={<ShieldAlert />} rotulo="Hotspots" n={view.hotspots.length} />
            <TabButton ativo={abaAtual === 'arquivos'} onClick={() => setAba('arquivos')} icon={<TestTubes />} rotulo="Arquivos sem teste" n={view.arquivos.length} />
          </div>

          {abaAtual === 'risco' && <RiskList view={view} onSend={(arquivo) => setMandar({ arquivo })} />}
          {abaAtual === 'apontamentos' && (
            <IssuesPanel view={view} filtro={filtro} onFiltro={setFiltro} busca={busca} onBusca={setBusca} base={base}
              onMore={() => setLimite((n) => n + 200)} />
          )}
          {abaAtual === 'hotspots' && <HotspotList itens={view.hotspots} />}
          {abaAtual === 'arquivos' && <FilesTable view={view} />}
        </div>
      </div>
      {mandar && (
        <SonarInvestigateDialog open onOpenChange={(v) => !v && setMandar(undefined)} chave={chave} nome={r.nome} pasta={r.pasta} arquivo={mandar.arquivo}
          config={config} projects={projects} onOpenChat={onOpenChat} />
      )}
    </div>
  );
}

function Measure({ rotulo, nota, destaque, valor }: { rotulo: string; nota?: number; destaque?: string; valor: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3 py-2.5">
      <span className="text-[11px] text-text-muted">{rotulo}</span>
      <span className="flex items-center gap-2">
        {destaque !== undefined ? <span className="text-xl font-semibold tabular-nums">{destaque}</span> : <RatingBadge nota={nota} size="lg" />}
      </span>
      <span className="truncate text-xs text-text-secondary">{valor}</span>
    </div>
  );
}

function TabButton({ ativo, onClick, icon, rotulo, n, quente }: { ativo: boolean; onClick: () => void; icon: ReactNode; rotulo: string; n: number; quente?: boolean }) {
  return (
    <button onClick={onClick} className={cn('-mb-px flex h-9 items-center gap-1.5 border-b-2 px-3 text-sm transition-colors [&_svg]:size-4',
      ativo ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text')}>
      {icon}{rotulo}
      <span className={cn('rounded-full px-1.5 text-xs tabular-nums', quente && n ? 'bg-danger/15 text-danger-text' : 'bg-white/6 text-text-muted')}>{fmtNum(n)}</span>
    </button>
  );
}

function RiskList({ view, onSend }: { view: SonarProjectView; onSend: (arquivo: string) => void }) {
  if (!view.temLogs) {
    return (
      <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
        O risco combinado cruza os erros de produção com o Sonar. Conecte o Kibana na aba Logs e colete: os arquivos do stack que tiverem bug,
        vulnerabilidade ou pouco teste aqui aparecem nesta lista.
      </div>
    );
  }
  if (!view.risco.length) {
    return (
      <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
        Nenhum arquivo que falha em produção nos últimos 7 dias tem apontamento ou pouca cobertura neste projeto. Bom sinal.
      </div>
    );
  }
  const max = Math.max(...view.risco.map((r) => r.pontuacao), 1);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-text-muted">Arquivos que aparecem no stack dos erros de produção (últimos 7 dias) e têm bug, vulnerabilidade, hotspot ou pouca cobertura no Sonar. Os do topo são onde um agente de prevenção rende mais.</p>
      <div className="overflow-hidden rounded-lg border border-border">
        {view.risco.map((r) => <RiskRow key={r.arquivo} r={r} max={max} onSend={() => onSend(r.arquivo)} />)}
      </div>
    </div>
  );
}

function RiskRow({ r, max, onSend }: { r: SonarRiskFile; max: number; onSend: () => void }) {
  const s = r.sonar;
  const chip = (n: number, rotulo: string, cls: string) => (n ? <span className={cn('rounded-full px-1.5 py-px text-[11px] font-medium', cls)}>{n} {rotulo}</span> : null);
  return (
    <div className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 hover:bg-surface-hover">
      <div className="flex min-w-0 flex-col gap-1.5">
        <FilePath caminho={r.arquivo} />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 text-[11px] text-text-dim"><Flame className="size-3 text-danger-text" />produção</span>
          <span className="text-xs text-text-secondary"><b className="font-semibold text-text">{fmtNum(r.producao.erros)}</b> erros · {r.producao.tipos} tipo(s) · {r.producao.ambientes} ambiente(s)</span>
          <span className="mx-1 h-3 w-px bg-border-strong" />
          <span className="flex items-center gap-1 text-[11px] text-text-dim"><Gauge className="size-3" />sonar</span>
          {chip(s.bugs, s.bugs > 1 ? 'bugs' : 'bug', 'bg-danger/12 text-danger-text')}
          {chip(s.vulnerabilidades, 'vulnerab.', 'bg-danger/12 text-danger-text')}
          {chip(s.hotspots, 'hotspot', 'bg-warning/12 text-warning')}
          {chip(s.smells, 'smells', 'bg-white/6 text-text-muted')}
          {s.cobertura !== undefined && <CoverageBar valor={s.cobertura} />}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className="flex w-24 flex-col items-end gap-1" title="Pontuação: erros em produção + tipos + ambientes + apontamentos graves + falta de teste">
          <span className="text-xs tabular-nums text-text-secondary">{r.pontuacao}</span>
          <span className="h-1 w-full overflow-hidden rounded-full bg-white/8"><span className="block h-full rounded-full bg-gradient-to-r from-warning to-danger" style={{ width: `${(r.pontuacao / max) * 100}%` }} /></span>
        </span>
        <button onClick={onSend} title="Abrir uma conversa com um agente sobre este arquivo"
          className="flex h-7 items-center gap-1 rounded-full border border-border-strong px-2.5 text-xs text-text-muted hover:bg-surface hover:text-text"><Send className="size-3.5" />Agente</button>
      </div>
    </div>
  );
}

function IssuesPanel({ view, filtro, onFiltro, busca, onBusca, base, onMore }: {
  view: SonarProjectView; filtro: SonarIssueFilter; onFiltro: (f: SonarIssueFilter) => void; busca: string; onBusca: (s: string) => void; base?: string; onMore: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-8 min-w-[220px] flex-1 items-center gap-2 rounded-md border border-border-strong bg-black/10 px-2.5 focus-within:border-text-muted/60">
          <Search className="size-4 shrink-0 text-text-dim" />
          <input value={busca} onChange={(e) => onBusca(e.target.value)} placeholder="Buscar na mensagem, regra ou arquivo" className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-dim" />
          {busca && <button onClick={() => onBusca('')} aria-label="Limpar busca" className="text-text-dim hover:text-text"><X className="size-3.5" /></button>}
        </label>
        <div className="flex items-center gap-1">
          {SONAR_TYPES.map((t) => (
            <button key={t} onClick={() => onFiltro({ ...filtro, tipo: filtro.tipo === t ? undefined : t })} aria-pressed={filtro.tipo === t}
              className={cn('flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors [&_svg]:size-3.5',
                filtro.tipo === t ? 'border-text-muted/60 bg-surface-hover text-text' : 'border-border text-text-muted hover:text-text')}>
              <span className={t === 'CODE_SMELL' ? 'text-text-muted' : t === 'BUG' ? 'text-danger-text' : 'text-warning'}>{TIPO_ICON[t]}</span>
              {SONAR_TYPE_LABEL[t]}<span className="tabular-nums text-text-dim">{fmtNum(view.porTipo[t])}</span>
            </button>
          ))}
        </div>
        <MenuRoot>
          <MenuTrigger asChild>
            <button className={cn('flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs', filtro.severidade ? 'border-text-muted/60 bg-surface-hover text-text' : 'border-border-strong text-text-muted hover:text-text')}>
              {filtro.severidade ? `${SONAR_SEVERITY_LABEL[filtro.severidade]} ou maior` : 'Gravidade'}<ChevronDown className="size-3.5" />
            </button>
          </MenuTrigger>
          <MenuContent align="end" className="w-[220px]">
            {filtro.severidade && <MenuItem onSelect={() => onFiltro({ ...filtro, severidade: undefined })}>Todas</MenuItem>}
            {SONAR_SEVERITIES.map((s) => (
              <MenuItem key={s} checked={filtro.severidade === s} hint={fmtNum(view.porSeveridade[s])} onSelect={() => onFiltro({ ...filtro, severidade: s })}>
                <span className={SEV_TOM[s]}>{SONAR_SEVERITY_LABEL[s]}</span>{s !== 'INFO' ? ' ou maior' : ''}
              </MenuItem>
            ))}
          </MenuContent>
        </MenuRoot>
      </div>
      {!view.issues.length ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">Nenhum apontamento aberto com esses filtros.</div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          {view.issues.map((i) => <IssueRow key={i.chave} i={i} chave={view.resumo.chave} base={base} />)}
          {view.totalIssues > view.issues.length && (
            <button onClick={onMore} className="w-full px-3 py-2 text-xs text-text-muted hover:bg-surface-hover hover:text-text">Mostrar mais ({fmtNum(view.totalIssues - view.issues.length)} restantes)</button>
          )}
        </div>
      )}
      {view.regras.length > 0 && (
        <p className="text-xs text-text-dim">Regras mais frequentes: {view.regras.slice(0, 5).map((r) => `${r.regra} (${r.n})`).join(' · ')}</p>
      )}
    </div>
  );
}

function IssueRow({ i, chave, base }: { i: SonarIssue; chave: string; base?: string }) {
  const href = base ? `${base}/project/issues?id=${encodeURIComponent(chave)}&open=${encodeURIComponent(i.chave)}` : undefined;
  return (
    <div className="group grid grid-cols-[112px_minmax(0,1fr)_auto] items-start gap-3 border-b border-border px-3 py-2 last:border-b-0 hover:bg-surface-hover">
      <span className={cn('flex items-center gap-1.5 pt-px text-xs font-medium [&_svg]:size-3.5', SEV_TOM[i.severidade])}>
        {TIPO_ICON[i.tipo]}{SONAR_SEVERITY_LABEL[i.severidade]}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm text-text">{i.mensagem}</span>
        <span className="flex min-w-0 items-center gap-2">
          <FilePath caminho={i.arquivo} linha={i.linha} />
          <span className="shrink-0 font-mono text-[11px] text-text-dim">{i.regra}</span>
        </span>
      </span>
      <span className="flex items-center gap-2 pt-px">
        {i.esforco && <span className="text-[11px] text-text-dim">{i.esforco}</span>}
        {i.criado && <span className="text-[11px] text-text-dim">{ago(i.criado)}</span>}
        {href && <a href={href} target="_blank" rel="noreferrer" title="Abrir no SonarQube" className="text-text-dim opacity-0 hover:text-text group-hover:opacity-100"><ExternalLink className="size-3.5" /></a>}
      </span>
    </div>
  );
}

function HotspotList({ itens }: { itens: SonarHotspot[] }) {
  if (!itens.length) return <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">Nenhum hotspot de segurança esperando revisão.</div>;
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      {itens.map((h) => (
        <div key={h.chave} className="grid grid-cols-[72px_minmax(0,1fr)_auto] items-start gap-3 border-b border-border px-3 py-2 last:border-b-0">
          <span className={cn('mt-px w-fit rounded-full px-2 py-px text-[11px] font-medium', PROB_TOM[h.probabilidade])}>{PROB_LABEL[h.probabilidade]}</span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm">{h.mensagem}</span>
            <FilePath caminho={h.arquivo} linha={h.linha} />
          </span>
          <span className="pt-px font-mono text-[11px] text-text-dim">{h.categoria}</span>
        </div>
      ))}
    </div>
  );
}

function FilesTable({ view }: { view: SonarProjectView }) {
  if (!view.arquivos.length) return <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">O Sonar não mandou cobertura por arquivo (o projeto pode não publicar relatório de testes).</div>;
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="grid grid-cols-[minmax(0,1fr)_150px_90px_56px_56px_56px] gap-3 border-b border-border bg-surface px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-text-dim">
        <span>Arquivo</span><span>Cobertura</span><span className="text-right">Sem teste</span><span className="text-right">Bugs</span><span className="text-right">Vuln.</span><span className="text-right">Smells</span>
      </div>
      {view.arquivos.map((f) => (
        <div key={f.arquivo} className="grid grid-cols-[minmax(0,1fr)_150px_90px_56px_56px_56px] items-center gap-3 border-b border-border px-3 py-1.5 text-xs last:border-b-0">
          <FilePath caminho={f.arquivo} />
          <CoverageBar valor={f.cobertura} />
          <span className="text-right tabular-nums text-text-secondary">{f.linhasDescobertas !== undefined ? fmtNum(f.linhasDescobertas) : '—'}</span>
          <span className={cn('text-right tabular-nums', f.bugs ? 'text-danger-text' : 'text-text-dim')}>{f.bugs ?? 0}</span>
          <span className={cn('text-right tabular-nums', f.vulnerabilidades ? 'text-danger-text' : 'text-text-dim')}>{f.vulnerabilidades ?? 0}</span>
          <span className="text-right tabular-nums text-text-dim">{f.smells ?? 0}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- mandar para agente ----------

const PEDIDOS = [
  { id: 'corrigir', titulo: 'Corrigir os apontamentos', texto: 'Corrija os apontamentos do SonarQube abaixo no código deste projeto, dos mais graves para os menos. Para cada um: a causa, a correção e um teste. Falso positivo: diga por quê. Não faça commit.' },
  { id: 'testes', titulo: 'Escrever os testes que faltam', texto: 'Escreva os testes que faltam para os fluxos deste código que aparecem nos erros de produção e têm pouca cobertura no SonarQube. Rode os testes e diga o que cobriu. Não faça commit.' },
  { id: 'prevenir', titulo: 'Revisar antes que quebre', texto: 'Este código já falha em produção e tem apontamentos no SonarQube. Revise os fluxos ao redor atrás de bugs que ainda não aconteceram e liste cada risco com a correção sugerida. Não altere arquivos.' },
];

function SonarInvestigateDialog({ open, onOpenChange, chave, nome, pasta, arquivo, config, projects, onOpenChat }: {
  open: boolean; onOpenChange: (v: boolean) => void; chave: string; nome: string; pasta?: string; arquivo?: string;
  config: Config | null; projects: Project[]; onOpenChat: (chatId: string, projetoId: string) => void;
}) {
  const sugerido = config?.agents.find((a) => a.sonar) ?? config?.agents.find((a) => a.logs?.modo === 'prevencao') ?? config?.agents[0];
  const [alvo, setAlvo] = useState<ChatTarget>(sugerido ? { tipo: 'agente', nome: sugerido.nome } : { tipo: 'direto', motor: 'claude' });
  const doProjeto = useMemo(() => projects.find((p) => pasta && samePath(p.pasta, pasta)), [projects, pasta]);
  const [projetoId, setProjetoId] = useState(doProjeto?.id ?? projects[0]?.id ?? '');
  const [pedido, setPedido] = useState(PEDIDOS[arquivo ? 2 : 0]!.texto);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string>();
  const projeto = projects.find((p) => p.id === projetoId);
  const enviar = async () => {
    setEnviando(true);
    setErro(undefined);
    try {
      const chat = await window.agentops.investigateSonar({ chave, ...(arquivo ? { arquivo } : {}), projetoId, alvo, pedido });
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
    <Dialog open={open} onOpenChange={onOpenChange} title="Mandar para agente"
      description={<>Abre uma conversa no projeto com {arquivo ? <b className="text-text">{arquivo.split('/').pop()}</b> : <b className="text-text">{nome}</b>}: apontamentos do Sonar{arquivo ? ', cobertura e erros de produção do arquivo' : ', quality gate e risco combinado'}.</>}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quem trabalha">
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
        {erro && <Alert>{erro}</Alert>}
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-xs text-text-dim"><FileWarning className="size-3.5" />Só o que o Sonar já analisou; nada é enviado ao Sonar.</span>
          <button onClick={() => void enviar()} disabled={!projeto || !pedido.trim() || enviando}
            className="flex h-8 items-center gap-1.5 rounded-full bg-light px-3.5 text-xs font-semibold text-light-fg hover:bg-white disabled:opacity-40">
            {enviando ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} Abrir conversa
          </button>
        </div>
      </div>
    </Dialog>
  );
}
