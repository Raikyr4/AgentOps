import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, CircleAlert, CircleCheck, CircleDashed, Clock, Loader2, MessageSquare, Play, Plus, SkipForward, Trash2, X } from 'lucide-react';
import type { ChatTarget, Config, Project, Schedule, ScheduleRule, ScheduleRun, ScheduleTarget, Weekday } from '../../../shared/api';
import { describeRule, nextRun, normalizeRule } from '../../../shared/schedule-rule';
import { cn, errMsg } from '@/lib/utils';
import { Field, Input, Textarea } from './ui/input';
import { Group, Row, Section, Switch } from './ui/settings';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from './ui/menu';
import { Avatar } from './ui/avatar';
import { agentTitle } from './ui/face';
import { TargetMenu } from './Pickers';
import { EngineIcon, ENGINE_LABEL } from './EngineDot';
import { FormShell } from './FormShell';

const DIAS: { d: Weekday; curto: string; nome: string }[] = [
  { d: 1, curto: 'S', nome: 'segunda' }, { d: 2, curto: 'T', nome: 'terça' }, { d: 3, curto: 'Q', nome: 'quarta' },
  { d: 4, curto: 'Q', nome: 'quinta' }, { d: 5, curto: 'S', nome: 'sexta' }, { d: 6, curto: 'S', nome: 'sábado' }, { d: 0, curto: 'D', nome: 'domingo' },
];

/** Pedidos prontos: um clique preenche o pedido (dá para editar depois). */
const SUGESTOES: { titulo: string; texto: string }[] = [
  { titulo: 'Caçar bugs nos logs', texto: 'Analise os erros de produção mais relevantes desde a última execução. Para cada um, ache a causa raiz no código e proponha a correção com um teste que reproduz o erro. Não faça commit nem push.' },
  { titulo: 'Prevenção num fluxo', texto: 'Revise o fluxo indicado atrás de bugs latentes antes que o usuário encontre: nulos, datas e fuso, cálculos, transações, concorrência e consultas sem filtro. Liste os riscos com arquivo e linha, do mais grave ao menos grave, e sugira a correção.' },
  { titulo: 'Resumo do dia', texto: 'Resuma o que mudou no projeto desde ontem (commits, arquivos tocados) e aponte o que merece revisão.' },
];

export const when = (ts?: number) => {
  if (!ts) return '';
  const d = new Date(ts);
  const hoje = new Date();
  const amanha = new Date(); amanha.setDate(hoje.getDate() + 1);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === hoje.toDateString()) return `hoje ${hora}`;
  if (d.toDateString() === amanha.toDateString()) return `amanhã ${hora}`;
  return `${d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} ${hora}`;
};

/** Quem responde, em texto e rosto. */
export function TargetBadge({ alvo, size = 18 }: { alvo: ChatTarget; size?: number }) {
  if (alvo.tipo === 'agente') return <span className="flex min-w-0 items-center gap-1.5"><Avatar name={alvo.nome} size={size} /><span className="truncate">{agentTitle(alvo.nome)}</span></span>;
  if (alvo.tipo === 'workflow') return <span className="flex min-w-0 items-center gap-1.5"><Avatar name={alvo.nome} size={size} /><span className="truncate">Workflow {alvo.nome}</span></span>;
  return <span className="flex items-center gap-1.5"><EngineIcon motor={alvo.motor} className="size-4" />{ENGINE_LABEL[alvo.motor]} {alvo.tipo === 'direto' ? 'direto' : 'planejar'}</span>;
}

export function ScheduleForm({ schedule, config, projects, onSaved, onDeleted, onOpenChat }: {
  schedule?: Schedule;
  config: Config | null;
  projects: Project[];
  onSaved: (s: Schedule) => void | Promise<void>;
  onDeleted: () => void;
  onOpenChat: (chatId: string, projetoId: string) => void;
}) {
  const primeiroAgente = config?.agents[0]?.nome;
  const [nome, setNome] = useState(schedule?.nome ?? '');
  const [alvo, setAlvo] = useState<ScheduleTarget>(schedule?.alvo ?? (primeiroAgente ? { tipo: 'agente', nome: primeiroAgente } : { tipo: 'direto', motor: 'claude' }));
  const [projetoId, setProjetoId] = useState(schedule?.projetoId ?? projects[0]?.id ?? '');
  const [mensagem, setMensagem] = useState(schedule?.mensagem ?? '');
  const [regra, setRegra] = useState<ScheduleRule>(schedule?.regra ?? { tipo: 'horarios', horarios: ['09:00'], dias: [1, 2, 3, 4, 5] });
  const [ativo, setAtivo] = useState(schedule?.ativo ?? true);
  const [recuperar, setRecuperar] = useState(schedule?.recuperar ?? true);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [running, setRunning] = useState(false);
  const [runs, setRuns] = useState<ScheduleRun[]>([]);

  useEffect(() => {
    if (!schedule) return;
    const load = () => void window.agentops.scheduleRuns(schedule.id).then(setRuns).catch(() => {});
    load();
    return window.agentops.onSchedulesChanged(load);
  }, [schedule]);

  const input = { nome, alvo, projetoId, mensagem, regra, ativo, recuperar, modelo: schedule?.modelo };
  const dirty = !schedule || JSON.stringify(input) !== JSON.stringify({
    nome: schedule.nome, alvo: schedule.alvo, projetoId: schedule.projetoId, mensagem: schedule.mensagem, regra: schedule.regra,
    ativo: schedule.ativo, recuperar: schedule.recuperar, modelo: schedule.modelo,
  });

  // Regra inválida enquanto digita: mostra o motivo em vez das próximas datas.
  const previa = useMemo(() => {
    try {
      const r = normalizeRule(regra);
      const out: number[] = [];
      let t = Date.now();
      for (let i = 0; i < 3; i++) {
        const n = nextRun(r, t);
        if (!n) break;
        out.push(n);
        t = n;
      }
      return { texto: describeRule(r), proximas: out };
    } catch (err) {
      return { erro: errMsg(err) };
    }
  }, [regra]);

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      const s = await window.agentops.saveSchedule(input, schedule?.id);
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
      await onSaved(s);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    if (!schedule) return;
    setRunning(true);
    setError(undefined);
    try {
      const r = await window.agentops.runSchedule(schedule.id);
      if (r.status === 'erro' || r.status === 'pulada') setError(r.detalhe ?? 'Não rodou.');
      else if (r.chatId) onOpenChat(r.chatId, schedule.projetoId);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setRunning(false);
    }
  };

  const remove = async () => {
    if (!schedule || !confirm(`Apagar o agendamento "${schedule.nome}"? As conversas que ele abriu continuam no projeto.`)) return;
    try {
      await window.agentops.deleteSchedule(schedule.id);
      onDeleted();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const projeto = projects.find((p) => p.id === projetoId);
  const canSave = !!nome.trim() && !!mensagem.trim() && !!projeto && !previa.erro;

  return (
    <FormShell
      icon={<CalendarClock className="size-3.5 text-text-muted" />}
      title={schedule ? schedule.nome : 'Novo agendamento'}
      sub={schedule ? (schedule.ativo ? `próxima: ${when(schedule.proximaEm) || '—'}` : 'desligado') : undefined}
      error={error}
      dirty={dirty}
      saving={saving}
      saved={saved}
      canSave={canSave}
      onSave={() => void save()}
      extra={schedule && (
        <>
          <button onClick={() => void runNow()} disabled={running || dirty} title={dirty ? 'Salve antes de rodar' : 'Roda agora, fora do horário'}
            className="flex h-7 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover disabled:opacity-40">
            {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Rodar agora
          </button>
          <button onClick={() => void remove()} title="Apagar agendamento" className="flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-danger-text">
            <Trash2 className="size-3.5" />
          </button>
        </>
      )}
    >
      <Field label="Nome">
        <Input autoFocus={!schedule} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Caça diária de bugs" />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Quem responde">
          <TargetMenu config={config} value={alvo} plan={false} onChange={(t) => setAlvo(t as ScheduleTarget)}>
            <button type="button" className="flex h-[38px] min-w-0 items-center gap-2 rounded-md border border-border-strong bg-black/10 px-[11px] text-left text-md hover:border-text-muted/60">
              <span className="min-w-0 flex-1"><TargetBadge alvo={alvo} /></span>
              <ChevronDown className="size-4 shrink-0 text-text-muted" />
            </button>
          </TargetMenu>
        </Field>
        <Field label="Projeto (pasta onde roda)">
          <MenuRoot>
            <MenuTrigger asChild>
              <button type="button" className="flex h-[38px] min-w-0 items-center gap-2 rounded-md border border-border-strong bg-black/10 px-[11px] text-left text-md hover:border-text-muted/60">
                <span className={cn('min-w-0 flex-1 truncate', !projeto && 'text-text-dim')}>{projeto?.nome ?? 'Escolher projeto'}</span>
                <ChevronDown className="size-4 shrink-0 text-text-muted" />
              </button>
            </MenuTrigger>
            <MenuContent className="w-[280px]">
              {projects.map((p) => <MenuItem key={p.id} checked={p.id === projetoId} hint={p.pasta} onSelect={() => setProjetoId(p.id)}>{p.nome}</MenuItem>)}
              {!projects.length && <p className="px-2 py-1.5 text-xs text-text-muted">Adicione um projeto na aba Projetos.</p>}
            </MenuContent>
          </MenuRoot>
        </Field>
      </div>

      <Field label="Pedido" hint="Vai na conversa como se você tivesse digitado. Agentes com logs do Kibana ligados recebem os erros junto.">
        <Textarea rows={5} value={mensagem} onChange={(e) => setMensagem(e.target.value)} placeholder="O que o agente deve fazer a cada execução" />
      </Field>
      {!mensagem.trim() && (
        <div className="-mt-3 flex flex-wrap gap-1.5">
          {SUGESTOES.map((s) => (
            <button key={s.titulo} onClick={() => setMensagem(s.texto)} className="rounded-full border border-border-strong px-2.5 py-1 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
              {s.titulo}
            </button>
          ))}
        </div>
      )}

      <Section title="Quando">
        <RuleEditor regra={regra} onChange={setRegra} />
        <p className={cn('px-1 text-xs', previa.erro ? 'text-danger-text' : 'text-text-muted')}>
          {previa.erro ?? <>{previa.texto[0]!.toUpperCase() + previa.texto.slice(1)}. Próximas: {previa.proximas!.map(when).join(' · ')}</>}
        </p>
      </Section>

      <Section>
        <Group>
          <Row label="Ligado" sub="Desligado, o agendamento fica guardado e não roda." chevron={false}>
            <Switch checked={ativo} onChange={setAtivo} label="Ligado" />
          </Row>
          <Row label="Recuperar horário perdido" sub="Com o AgentOps fechado na hora, roda uma vez ao abrir (nunca a fila toda)." chevron={false}>
            <Switch checked={recuperar} onChange={setRecuperar} label="Recuperar horário perdido" />
          </Row>
        </Group>
        <p className="px-1 text-xs text-text-dim">
          Roda só com o AgentOps aberto, na permissão desta máquina. Comando que pede aprovação espera 2 minutos e, sem ninguém para aprovar, é negado.
        </p>
      </Section>

      {schedule && (
        <Section title="Execuções">
          {runs.length ? (
            <Group>
              {runs.map((r) => (
                <Row key={r.id} icon={<RunIcon status={r.status} />}
                  label={`${when(r.inicio)}${r.origem === 'manual' ? ' · manual' : r.origem === 'recuperada' ? ' · recuperada' : ''}`}
                  sub={r.detalhe ?? (r.status === 'rodando' ? 'rodando…' : r.fim ? `durou ${Math.max(1, Math.round((r.fim - r.inicio) / 60_000))} min` : undefined)}
                  onClick={r.chatId ? () => onOpenChat(r.chatId!, schedule.projetoId) : undefined}
                  value={r.chatId ? <span className="flex items-center gap-1 text-xs"><MessageSquare className="size-3.5" />abrir</span> : undefined} />
              ))}
            </Group>
          ) : <p className="px-1 text-sm text-text-muted">Ainda não rodou.</p>}
        </Section>
      )}
    </FormShell>
  );
}

export function RunIcon({ status }: { status: ScheduleRun['status'] }) {
  if (status === 'rodando') return <Loader2 className="animate-spin text-accent-text" />;
  if (status === 'ok') return <CircleCheck className="text-success" />;
  if (status === 'erro') return <CircleAlert className="text-danger-text" />;
  if (status === 'pulada') return <SkipForward className="text-text-dim" />;
  return <CircleDashed />;
}

function RuleEditor({ regra, onChange }: { regra: ScheduleRule; onChange: (r: ScheduleRule) => void }) {
  const [hora, setHora] = useState('');
  const dias = regra.dias;
  const toggleDia = (d: Weekday) => onChange({ ...regra, dias: dias.includes(d) ? dias.filter((x) => x !== d) : [...dias, d] });
  const preset = (ds: Weekday[]) => onChange({ ...regra, dias: ds });
  const uteis: Weekday[] = [1, 2, 3, 4, 5];
  const addHora = () => {
    if (regra.tipo !== 'horarios' || !/^\d{1,2}:\d{2}$/.test(hora)) return;
    onChange({ ...regra, horarios: [...regra.horarios, hora] });
    setHora('');
  };
  const unidade = regra.tipo === 'intervalo' && regra.minutos % 60 === 0 ? 'h' : 'min';

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-3">
      <div className="flex rounded-full bg-canvas p-0.5 text-xs">
        {([['horarios', 'Em horários fixos'], ['intervalo', 'A cada intervalo']] as const).map(([t, rot]) => (
          <button key={t} onClick={() => t !== regra.tipo && onChange(t === 'horarios'
            ? { tipo: 'horarios', horarios: ['09:00'], dias }
            : { tipo: 'intervalo', minutos: 60, dias, de: '08:00', ate: '18:00' })}
            className={cn('flex-1 rounded-full py-1.5 font-medium', regra.tipo === t ? 'bg-surface-hover text-text' : 'text-text-muted hover:text-text')}>
            {rot}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1.5">
        {DIAS.map(({ d, curto, nome }) => (
          <button key={d} onClick={() => toggleDia(d)} title={nome} aria-pressed={dias.includes(d)}
            className={cn('flex size-8 items-center justify-center rounded-full text-xs font-semibold transition-colors',
              dias.includes(d) ? 'bg-accent text-accent-fg' : !dias.length ? 'bg-accent/25 text-text' : 'bg-canvas text-text-muted hover:text-text')}>
            {curto}
          </button>
        ))}
        <span className="ml-auto flex gap-1 text-xs">
          <button onClick={() => preset([])} className={cn('rounded-full px-2 py-1', !dias.length ? 'text-text' : 'text-text-muted hover:text-text')}>todo dia</button>
          <button onClick={() => preset(uteis)} className={cn('rounded-full px-2 py-1', dias.join() === uteis.join() ? 'text-text' : 'text-text-muted hover:text-text')}>dias úteis</button>
        </span>
      </div>

      {regra.tipo === 'horarios' ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {regra.horarios.map((h, i) => (
            <span key={`${h}-${i}`} className="flex h-7 items-center gap-1 rounded-full bg-canvas pl-2.5 pr-1 font-mono text-xs">
              <Clock className="size-3 text-text-muted" />{h}
              <button onClick={() => onChange({ ...regra, horarios: regra.horarios.filter((_, j) => j !== i) })} title="Tirar horário"
                className="flex size-5 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text"><X className="size-3" /></button>
            </span>
          ))}
          <form onSubmit={(e) => { e.preventDefault(); addHora(); }} className="flex items-center gap-1">
            <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} aria-label="Novo horário"
              className="h-7 rounded-full border border-border-strong bg-canvas px-2 font-mono text-xs text-text outline-none [color-scheme:dark]" />
            <button type="submit" disabled={!hora} title="Adicionar horário" className="flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text disabled:opacity-40">
              <Plus className="size-4" />
            </button>
          </form>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
          a cada
          <input type="number" min={1} value={unidade === 'h' ? regra.minutos / 60 : regra.minutos}
            onChange={(e) => onChange({ ...regra, minutos: Math.max(0, Number(e.target.value)) * (unidade === 'h' ? 60 : 1) })}
            className="h-7 w-16 rounded-md border border-border-strong bg-canvas px-2 text-right text-text outline-none" aria-label="Intervalo" />
          <select value={unidade} onChange={(e) => onChange({ ...regra, minutos: e.target.value === 'h' ? Math.max(1, Math.round(regra.minutos / 60)) * 60 : regra.minutos })}
            className="h-7 rounded-md border border-border-strong bg-canvas px-1.5 text-text outline-none [color-scheme:dark]" aria-label="Unidade">
            <option value="min">minutos</option>
            <option value="h">horas</option>
          </select>
          das
          <input type="time" value={regra.de ?? ''} onChange={(e) => onChange({ ...regra, de: e.target.value || undefined })} aria-label="Começo da faixa"
            className="h-7 rounded-md border border-border-strong bg-canvas px-2 font-mono text-xs text-text outline-none [color-scheme:dark]" />
          às
          <input type="time" value={regra.ate ?? ''} onChange={(e) => onChange({ ...regra, ate: e.target.value || undefined })} aria-label="Fim da faixa"
            className="h-7 rounded-md border border-border-strong bg-canvas px-2 font-mono text-xs text-text outline-none [color-scheme:dark]" />
        </div>
      )}
    </div>
  );
}
