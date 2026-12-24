import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  ArrowDown, ArrowUp, Check, ChevronDown, Flag, GitBranch, GripVertical, ListChecks, MessageSquareText, Plus, Trash2, X, Zap,
} from 'lucide-react';
import type { AnswerField, Condition, Config, FieldType, Operator, Recebe, Rule, Workflow, WorkflowStep } from '../../../shared/api';
import {
  conditionAvailability, describeCondition, FIELD_RE, FIELD_TYPES, formatValue, freeFieldName, priorFields, RECEBE, RECEBE_PADRAO,
  RESERVED_FIELDS, ruleProblem, type ConditionAvailability, type PriorField,
} from '../../../core/workflow';
import { cn, errMsg } from '@/lib/utils';
import { Avatar, Tag } from './ui/avatar';
import { agentTitle } from './ui/face';
import { Field, Input, Textarea } from './ui/input';
import { Section } from './ui/settings';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from './ui/menu';
import { ENGINE_LABEL } from './EngineDot';
import { ModelPicker } from './Pickers';
import { FormShell } from './FormShell';
import { FolderSelect } from './FolderSelect';
import { defaultFolder, displayPath, scoped, useFolders } from '@/lib/folders';

// Editor de workflow em fila: um nó de início (o pedido do chat), os
// passos (cada um um agente) e o fim. Cada passo escolhe o que recebe, pode ter instrução própria,
// pedir respostas estruturadas e só rodar se as regras sobre as respostas anteriores mandarem.
// Nada de variáveis nem expressões digitadas: campos e valores saem de listas.

interface StepRow extends WorkflowStep {
  key: number;
}

let nextKey = 1;
const withKey = (p: WorkflowStep): StepRow => ({ ...p, key: nextKey++ });

const TYPE_LABEL: Record<FieldType, string> = { texto: 'texto', 'sim/nao': 'sim/não', numero: 'número', opcoes: 'opções' };
const TYPE_HINT: Record<FieldType, string> = {
  'sim/nao': 'O agente responde sim ou não',
  numero: 'O agente responde um número',
  opcoes: 'O agente escolhe uma das opções da lista',
  texto: 'Texto livre: vai para os próximos passos, mas não entra em condições',
};
const RECEBE_LABEL: Record<Recebe, string> = { pedido: 'Pedido do chat', anterior: 'Saída do passo anterior', respostas: 'Respostas anteriores' };
const OP_LABEL: Record<Operator, string> = { '=': 'é', '!=': 'não é', '>': 'maior que', '>=': 'pelo menos', '<': 'menor que', '<=': 'no máximo' };

/** Mesma forma que o core grava: o que está vazio ou no padrão não vai para o arquivo. */
function plainStep({ agente, motor, modelo, esforco, instrucao, recebe, respostas, se }: StepRow): WorkflowStep {
  const out: WorkflowStep = { agente };
  if (motor) out.motor = motor;
  if (modelo?.trim()) out.modelo = modelo.trim();
  if (esforco?.trim()) out.esforco = esforco.trim();
  if (instrucao?.trim()) out.instrucao = instrucao.trim();
  if (recebe) {
    const r = RECEBE.filter((x) => recebe.includes(x));
    if (r.join() !== RECEBE_PADRAO.join()) out.recebe = r;
  }
  const campos = (respostas ?? []).filter((f) => f.nome.trim()).map((f) => (
    f.tipo === 'opcoes' ? { nome: f.nome.trim(), tipo: f.tipo, opcoes: [...(f.opcoes ?? [])] } : { nome: f.nome.trim(), tipo: f.tipo }
  ));
  if (campos.length) out.respostas = campos;
  if (se?.expressao?.trim()) out.se = { modo: 'todas', regras: [], expressao: se.expressao.trim() };
  else if (se?.regras.length) out.se = { modo: se.modo, regras: se.regras.map((r) => ({ campo: r.campo, op: r.op, valor: r.valor })) };
  return out;
}

/** Regra nova para um campo: o valor mais comum para o tipo dele. */
function defaultRule(f: AnswerField): Rule {
  if (f.tipo === 'numero') return { campo: f.nome, op: '>', valor: 0 };
  if (f.tipo === 'opcoes') return { campo: f.nome, op: '=', valor: f.opcoes?.[0] ?? '' };
  if (f.tipo === 'texto') return { campo: f.nome, op: '!=', valor: '' };
  return { campo: f.nome, op: '=', valor: true };
}

/** Quem virou o primeiro passo (ao mover ou tirar o de cima) perde a condição: o primeiro sempre roda. */
function firstAlwaysRuns(antes: StepRow[], depois: StepRow[]): StepRow[] {
  const [p, ...resto] = depois;
  return p && p.key !== antes[0]?.key && p.se ? [{ ...p, se: undefined }, ...resto] : depois;
}

export function WorkflowEditor({ workflow, config, pastaInicial, onSaved, onDeleted }: {
  workflow?: Workflow;
  config: Config | null;
  pastaInicial?: string;
  onSaved: (arquivo: string) => void;
  onDeleted: () => void;
}) {
  const { folders, projects } = useFolders();
  const [pasta, setPasta] = useState(() => workflow?.origem ?? defaultFolder(folders, projects, pastaInicial));
  // Os passos usam os agentes da mesma pasta primeiro (é assim que o workflow roda).
  const agents = scoped(config?.agents ?? [], pasta);
  const [nome, setNome] = useState(workflow?.nome ?? '');
  const [descricao, setDescricao] = useState(workflow?.descricao ?? '');
  const [passos, setPassos] = useState<StepRow[]>(() => (workflow?.passos ?? (agents[0] ? [{ agente: agents[0].nome }] : [])).map(withKey));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const dragFrom = useRef<number | null>(null);

  const plain = passos.map(plainStep);
  const dirty = !workflow || nome !== workflow.nome || descricao.trim() !== (workflow.descricao ?? '') || JSON.stringify(plain) !== JSON.stringify(workflow.passos);

  // Problemas que impedem salvar: campo com nome inválido ou repetido, condição que não dá para ler.
  const problems = passos.map((p, i) => stepProblem(p, i, priorFields(passos, i)));
  const firstProblem = problems.findIndex(Boolean);

  const setStep = (i: number, patch: Partial<WorkflowStep>) => setPassos((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  // Renomear um campo leva junto as regras dos passos de baixo que usam o nome antigo.
  const renameField = (i: number, antigo: string, novo: string) => setPassos((ps) => ps.map((p, j) => {
    if (j <= i || !p.se || p.se.expressao || !antigo) return p;
    // Outro passo entre os dois responde o mesmo nome: as regras daqui em diante são dele.
    if (ps.slice(i + 1, j).some((q) => q.respostas?.some((f) => f.nome === antigo))) return p;
    return { ...p, se: { ...p.se, regras: p.se.regras.map((r) => (r.campo === antigo ? { ...r, campo: novo } : r)) } };
  }));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= passos.length || from === to) return;
    setPassos((ps) => {
      const n = [...ps];
      const [x] = n.splice(from, 1);
      n.splice(to, 0, x!);
      return firstAlwaysRuns(ps, n);
    });
  };
  const removeStep = (i: number) => setPassos((ps) => firstAlwaysRuns(ps, ps.filter((_, j) => j !== i)));
  // Atalho da condição: o passo de cima passa a responder um campo sim/não novo e a condição deste já usa ele.
  const askAnswer = (i: number) => setPassos((ps) => {
    const f: AnswerField = { nome: freeFieldName(ps, 'seguir'), tipo: 'sim/nao' };
    return ps.map((p, j) => {
      if (j === i - 1) return { ...p, respostas: [...(p.respostas ?? []), f] };
      if (j === i) return { ...p, se: { modo: p.se?.modo ?? 'todas', regras: [...(p.se?.regras ?? []), defaultRule(f)] } };
      return p;
    });
  });

  const save = async () => {
    if (firstProblem >= 0) {
      setError(`Passo ${firstProblem + 1}: ${problems[firstProblem]}`);
      return;
    }
    if (!pasta) return setError('Escolha a pasta onde o workflow vai ficar.');
    setSaving(true);
    setError(undefined);
    try {
      const arquivo = await window.agentops.saveWorkflow(pasta, { nome: nome.trim(), descricao: descricao.trim() || undefined, passos: plain }, workflow?.arquivo);
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
      onSaved(arquivo);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!workflow || !confirm(`Apagar o workflow "${workflow.nome}" (${workflow.local ?? workflow.arquivo})?`)) return;
    try {
      await window.agentops.deleteConfigFile(workflow.arquivo);
      onDeleted();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <FormShell
      wide
      icon={<Avatar name={nome || 'workflow'} size={20} kind="workflow" />}
      title={workflow ? workflow.nome : 'Novo workflow'}
      sub={displayPath(folders, projects, pasta, workflow?.local ?? `workflows/${nome.trim() || '<nome>'}.yaml`)}
      error={error}
      dirty={dirty}
      saving={saving}
      saved={saved}
      canSave={!!nome.trim() && passos.length > 0 && !!pasta}
      onSave={save}
      extra={workflow && (
        <button onClick={remove} title="Apagar workflow" className="flex size-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-danger-text">
          <Trash2 className="size-4" />
        </button>
      )}
    >
      <FolderSelect what="o workflow" value={pasta} onChange={setPasta} fixed={!!workflow} onError={setError} />
      <div className="grid grid-cols-[220px_1fr] gap-3">
        <Field label="Nome">
          <Input value={nome} autoFocus={!workflow} placeholder="corrigir-tarefa" onChange={(e) => setNome(e.target.value.toLowerCase().replace(/\s+/g, '-'))} />
        </Field>
        <Field label="Descrição">
          <Input value={descricao} placeholder="Do plano ao QA, para uma tarefa do board" onChange={(e) => setDescricao(e.target.value)} />
        </Field>
      </div>

      <Section title="Fluxo" action={<span className="text-xs text-text-dim">arraste para reordenar</span>}>
        {!agents.length && <p className="rounded-lg bg-warning/12 px-3 py-2 text-sm text-warning">Crie um agente antes de montar um workflow.</p>}

        <div className="flex flex-col">
          <Node icon={<Zap />} tone="accent" title="Pedido" sub="A mensagem enviada no chat. Cada passo escolhe se recebe o pedido, a saída anterior e as respostas." />

          {passos.map((p, i) => {
            const agent = agents.find((a) => a.nome === p.agente);
            // Campos que os passos de cima respondem: dá para usar na condição deste.
            const fields = priorFields(passos, i);
            return (
              <div key={p.key} className="flex flex-col">
                <Connector condition={p.se && (p.se.expressao || p.se.regras.length) ? describeCondition(p.se) : undefined} />
                <div
                  onDragOver={(e) => { e.preventDefault(); if (over !== i) setOver(i); }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragFrom.current !== null) move(dragFrom.current, i);
                    dragFrom.current = null;
                    setDrag(null);
                    setOver(null);
                  }}
                  className={cn(
                    'group rounded-card border bg-surface transition-colors',
                    drag === i && 'opacity-40',
                    over === i && drag !== null && drag !== i ? 'border-accent' : problems[i] ? 'border-danger/50' : 'border-border-strong',
                  )}
                >
                  <div className="flex items-center gap-2 px-2 py-2">
                    <span
                      draggable
                      onDragStart={(e) => { dragFrom.current = i; setDrag(i); e.dataTransfer.effectAllowed = 'move'; }}
                      onDragEnd={() => { setDrag(null); setOver(null); }}
                      className="flex h-9 cursor-grab items-center active:cursor-grabbing"
                    >
                      <GripVertical className="size-4 shrink-0 text-text-dim" />
                    </span>
                    <span className="relative">
                      <Avatar name={p.agente || '?'} size={38} />
                      <span className="absolute -bottom-1 -right-1 flex size-[18px] items-center justify-center rounded-full border-2 border-surface bg-light text-[10px] font-bold text-light-fg">{i + 1}</span>
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col items-start">
                      <MenuRoot>
                        <MenuTrigger asChild>
                          <button className="flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-md font-medium hover:bg-surface-hover data-[state=open]:bg-surface-hover">
                            <span className="truncate">{p.agente ? agentTitle(p.agente) : 'escolher agente'}</span>
                            {!agent && p.agente && <Tag className="text-warning">não existe</Tag>}
                            <ChevronDown className="size-3.5 shrink-0 text-text-muted" />
                          </button>
                        </MenuTrigger>
                        <MenuContent>
                          {agents.map((a) => (
                            <MenuItem key={a.nome} icon={<Avatar name={a.nome} size={22} />} hint={ENGINE_LABEL[a.motor]} checked={a.nome === p.agente}
                              onSelect={() => setStep(i, { agente: a.nome, motor: undefined, modelo: undefined, esforco: undefined })}>{a.titulo ?? a.nome}</MenuItem>
                          ))}
                        </MenuContent>
                      </MenuRoot>
                      {agent && (
                        // O motor do passo pode ser outro que o do agente; o modelo do agente só vale no motor dele.
                        <ModelPicker motor={p.motor ?? agent.motor} value={{ modelo: p.modelo, esforco: p.esforco }}
                          fallback={{ modelo: agent.modelo, esforco: agent.esforco }} fallbackMotor={agent.motor} align="start"
                          onChange={(v) => setStep(i, { modelo: v.modelo, esforco: v.esforco })}
                          onMotorChange={(m, v) => setStep(i, { motor: m === agent.motor ? undefined : m, modelo: v.modelo, esforco: v.esforco })}
                          className="-ml-1 h-6 text-text-muted" />
                      )}
                    </div>
                    <div className="flex items-center opacity-0 transition-opacity group-hover:opacity-100">
                      <IconBtn title="Subir" disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp /></IconBtn>
                      <IconBtn title="Descer" disabled={i === passos.length - 1} onClick={() => move(i, i + 1)}><ArrowDown /></IconBtn>
                      <IconBtn title="Tirar passo" onClick={() => removeStep(i)}><X /></IconBtn>
                    </div>
                  </div>

                  <StepDetails step={p} index={i} fields={fields} avail={conditionAvailability(passos, i)} problem={problems[i]}
                    onChange={(patch) => setStep(i, patch)} onRename={(antigo, novo) => renameField(i, antigo, novo)} onAskAnswer={() => askAnswer(i)} />
                </div>
              </div>
            );
          })}

          <Connector />
          <button
            disabled={!agents.length}
            onClick={() => setPassos((ps) => [...ps, withKey({ agente: ps.at(-1)?.agente ?? agents[0]!.nome })])}
            className="flex h-11 items-center justify-center gap-2 rounded-card border border-dashed border-border-grouped text-sm text-text-muted transition-colors hover:border-text-dim hover:text-text disabled:opacity-40"
          >
            <Plus className="size-4" /> Adicionar passo
          </button>
          <Connector />
          <Node icon={<Flag />} title="Fim" sub="A resposta de cada passo fica no chat. Passos com condição falsa aparecem como pulados." />
        </div>
      </Section>
    </FormShell>
  );
}

/** Erro de um passo, ou undefined. */
function stepProblem(p: WorkflowStep, i: number, fields: PriorField[]): string | undefined {
  const nomes = (p.respostas ?? []).map((f) => f.nome.trim()).filter(Boolean);
  const bad = nomes.find((n) => !FIELD_RE.test(n));
  if (bad) return `o campo "${bad}" só pode ter letras minúsculas, números e _.`;
  const reservado = nomes.find((n) => RESERVED_FIELDS.includes(n));
  if (reservado) return `"${reservado}" é um nome reservado, escolha outro.`;
  if (new Set(nomes).size !== nomes.length) return 'há campos de resposta repetidos.';
  const semOpcao = (p.respostas ?? []).find((f) => f.nome.trim() && f.tipo === 'opcoes' && !f.opcoes?.length);
  if (semOpcao) return `o campo "${semOpcao.nome}" precisa de pelo menos uma opção.`;
  const recebe = p.recebe ?? RECEBE_PADRAO;
  const recebeAlgo = recebe.includes('pedido') || (i > 0 && recebe.includes('anterior')) || (fields.length > 0 && recebe.includes('respostas'));
  if (!p.instrucao?.trim() && !recebeAlgo) return 'o passo não recebe nada: escreva uma instrução ou marque o que ele recebe.';
  if (i === 0 && (p.se?.expressao?.trim() || p.se?.regras.length)) return 'o primeiro passo sempre roda: tire a condição dele.';
  if (p.se && !p.se.expressao) {
    for (const r of p.se.regras) {
      const prob = ruleProblem(r, fields.find((f) => f.nome === r.campo));
      if (prob) return `condição: ${prob}.`;
    }
  }
  return undefined;
}

/** Instrução, o que recebe, respostas e condição de um passo. As partes opcionais aparecem quando o usuário liga. */
function StepDetails({ step, index, fields, avail, problem, onChange, onRename, onAskAnswer }: {
  step: StepRow;
  index: number;
  fields: PriorField[];
  avail: ConditionAvailability;
  problem?: string;
  onChange: (patch: Partial<WorkflowStep>) => void;
  onRename: (antigo: string, novo: string) => void;
  onAskAnswer: () => void;
}) {
  const [open, setOpen] = useState<{ se: boolean; instrucao: boolean; respostas: boolean }>(() => ({
    se: !!step.se, instrucao: !!step.instrucao, respostas: !!step.respostas?.length,
  }));
  // "+ Condição" clicado quando ainda não havia campo para usar: a regra padrão entra assim que houver.
  const [wantsRule, setWantsRule] = useState(false);
  const condFields = fields.filter((f) => f.tipo !== 'texto');
  const recebe = step.recebe ?? RECEBE_PADRAO;
  const toggleRecebe = (r: Recebe) => onChange({ recebe: recebe.includes(r) ? recebe.filter((x) => x !== r) : RECEBE.filter((x) => x === r || recebe.includes(x)) });

  const campos = step.respostas ?? [];
  const setCampo = (j: number, patch: Partial<AnswerField>) => {
    const antes = campos[j]!;
    onChange({ respostas: campos.map((c, k) => (k === j ? { ...c, ...patch } : c)) });
    if (patch.nome !== undefined && antes.nome && patch.nome && patch.nome !== antes.nome) onRename(antes.nome, patch.nome);
  };

  const se: Condition = step.se ?? { modo: 'todas', regras: [] };
  const setRegras = (regras: Rule[]) => onChange({ se: { modo: se.modo, regras } });
  const addRule = () => {
    const f = condFields.find((x) => !se.regras.some((r) => r.campo === x.nome)) ?? condFields[0];
    if (f) setRegras([...se.regras, defaultRule(f)]);
  };

  const temSe = !!(se.expressao?.trim() || se.regras.length);
  const closeSe = () => { onChange({ se: undefined }); setOpen((o) => ({ ...o, se: false })); setWantsRule(false); };
  // O que está à mostra. Respostas com campos e condição gravada aparecem sempre: nada que impede salvar fica escondido.
  const shown = { instrucao: open.instrucao, respostas: open.respostas || campos.length > 0, se: open.se || !!step.se };

  useEffect(() => {
    if (!wantsRule || !avail.ok) return;
    setWantsRule(false);
    if (!step.se) onChange({ se: { modo: 'todas', regras: [defaultRule(avail.campos.at(-1)!)] } });
  }, [wantsRule, avail.ok]);
  // Virou o primeiro passo: o editor já tirou a condição, então a parte dela fecha junto.
  useEffect(() => {
    if (index !== 0) return;
    setOpen((o) => (o.se ? { ...o, se: false } : o));
    setWantsRule(false);
  }, [index]);

  const toggles: { id: keyof typeof open; icon: ReactNode; label: string; title?: string }[] = [
    { id: 'instrucao', icon: <MessageSquareText />, label: 'Instrução', title: 'O que este agente deve fazer neste passo' },
    { id: 'respostas', icon: <ListChecks />, label: 'Respostas', title: 'Campos que o agente devolve para os próximos passos' },
    { id: 'se', icon: <GitBranch />, label: 'Condição', title: 'Rodar só se as respostas anteriores mandarem' },
  ];

  return (
    <div className="flex flex-col gap-3 border-t border-border px-3 pb-3 pt-2.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-[11px] text-text-dim">Recebe</span>
        {RECEBE.map((r) => {
          const disabled = (r === 'anterior' && index === 0) || (r === 'respostas' && !fields.length);
          const on = recebe.includes(r) && !disabled;
          return (
            <button key={r} disabled={disabled} onClick={() => toggleRecebe(r)}
              title={disabled ? (r === 'anterior' ? 'O primeiro passo não tem passo anterior.' : 'Nenhum passo acima pede respostas.') : undefined}
              className={cn(
                'flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] transition-colors disabled:pointer-events-none disabled:opacity-35',
                on ? 'border-accent/40 bg-accent/12 text-accent-text' : 'border-border-strong text-text-muted hover:border-text-dim hover:text-text',
              )}>
              <span className={cn('flex size-3 items-center justify-center rounded-[4px] border', on ? 'border-accent bg-accent text-light-fg' : 'border-text-dim')}>
                {on && <Check className="size-2.5" strokeWidth={3} />}
              </span>
              {RECEBE_LABEL[r]}
            </button>
          );
        })}
      </div>

      {open.instrucao && (
        <Part icon={<MessageSquareText />} label="Instrução" onClose={() => { onChange({ instrucao: undefined }); setOpen((o) => ({ ...o, instrucao: false })); }}>
          <Textarea value={step.instrucao ?? ''} onChange={(e) => onChange({ instrucao: e.target.value })} rows={3}
            placeholder="Ex.: Revise o plano e aponte riscos antes de começar." className="min-h-[72px] text-sm" />
          <p className="text-[11px] text-text-dim">O que o passo recebe vai logo abaixo da instrução, cada parte com um título.</p>
        </Part>
      )}

      {shown.respostas && (
        <Part icon={<ListChecks />} label="Respostas" onClose={() => { onChange({ respostas: undefined }); setOpen((o) => ({ ...o, respostas: false })); }}>
          <p className="text-[11px] text-text-dim">O agente termina a resposta com estes campos. Os passos de baixo usam nas condições.</p>
          <div className="flex flex-col gap-2">
            {campos.map((c, j) => (
              <div key={j} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5">
                  <Input value={c.nome} placeholder="nome_do_campo" spellCheck={false}
                    onChange={(e) => setCampo(j, { nome: e.target.value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '') })}
                    className="h-8 flex-1 font-mono text-xs" />
                  <div className="flex h-8 shrink-0 items-center rounded-full border border-border-strong p-0.5">
                    {FIELD_TYPES.map((t) => (
                      <button key={t} title={TYPE_HINT[t]} onClick={() => setCampo(j, { tipo: t, opcoes: t === 'opcoes' ? (c.opcoes ?? []) : undefined })}
                        className={cn('h-full rounded-full px-2.5 text-[11px] transition-colors', c.tipo === t ? 'bg-light font-semibold text-light-fg' : 'text-text-muted hover:text-text')}>
                        {TYPE_LABEL[t]}
                      </button>
                    ))}
                  </div>
                  <IconBtn title="Tirar campo" onClick={() => onChange({ respostas: campos.filter((_, k) => k !== j) })}><X /></IconBtn>
                </div>
                {c.tipo === 'opcoes' && <OptionsInput value={c.opcoes ?? []} onChange={(opcoes) => setCampo(j, { opcoes })} />}
              </div>
            ))}
          </div>
          <button onClick={() => onChange({ respostas: [...campos, { nome: '', tipo: 'sim/nao' }] })}
            className="flex h-7 w-fit items-center gap-1 rounded-md px-1.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
            <Plus className="size-3.5" /> Campo
          </button>
        </Part>
      )}

      {shown.se && (
        <Part icon={<GitBranch />} label="Só roda se" onClose={closeSe}>
          {!avail.ok && avail.motivo === 'primeiro-passo' ? (
            <div className="flex flex-col gap-1.5">
              {temSe && <code className="rounded-md bg-white/[0.04] px-2 py-1.5 font-mono text-xs text-text-secondary">{describeCondition(se)}</code>}
              <p className="text-xs text-text-muted">
                {temSe
                  ? 'O primeiro passo sempre roda, então esta condição não vale aqui. Tire com o X para poder salvar.'
                  : 'O primeiro passo sempre roda. A condição vale do passo 2 em diante e usa as respostas dos passos de cima.'}
              </p>
            </div>
          ) : se.expressao ? (
            <div className="flex flex-col gap-1.5">
              <code className="rounded-md bg-white/[0.04] px-2 py-1.5 font-mono text-xs text-text-secondary">{se.expressao}</code>
              <p className="text-[11px] text-text-dim">Condição do formato antigo, que mistura “e” com “ou” e não cabe nas regras. Ela continua valendo até você refazer.</p>
              <button onClick={() => onChange({ se: { modo: 'todas', regras: [] } })}
                className="flex h-7 w-fit items-center gap-1 rounded-md px-1.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
                Refazer com regras
              </button>
            </div>
          ) : (
            <>
              {!avail.ok && <ConditionHint avail={avail} index={index} onAskAnswer={onAskAnswer} />}
              {se.regras.length > 1 && (
                <div className="flex items-center gap-1.5 text-[11px] text-text-dim">
                  Rodar se
                  <div className="flex h-6 items-center rounded-full border border-border-strong p-0.5">
                    {(['todas', 'alguma'] as const).map((m) => (
                      <button key={m} onClick={() => onChange({ se: { ...se, modo: m } })}
                        className={cn('h-full rounded-full px-2 text-[11px] transition-colors', se.modo === m ? 'bg-light font-semibold text-light-fg' : 'text-text-muted hover:text-text')}>
                        {m}
                      </button>
                    ))}
                  </div>
                  {se.modo === 'todas' ? 'as regras derem certo' : 'das regras der certo'}
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                {se.regras.map((r, k) => (
                  <RuleRow key={k} rule={r} fields={condFields} field={fields.find((f) => f.nome === r.campo)}
                    onChange={(nr) => setRegras(se.regras.map((x, z) => (z === k ? nr : x)))}
                    onRemove={() => setRegras(se.regras.filter((_, z) => z !== k))} />
                ))}
              </div>
              {avail.ok && (
                <button onClick={addRule}
                  className="flex h-7 w-fit items-center gap-1 rounded-md px-1.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
                  <Plus className="size-3.5" /> Regra
                </button>
              )}
              {(avail.ok || se.regras.length > 0) && <p className="text-[11px] text-text-dim">Se a condição der falso, o passo é pulado e o fluxo segue.</p>}
            </>
          )}
        </Part>
      )}

      {problem && <p className="text-xs text-danger-text">{problem}</p>}

      <div className="flex flex-wrap gap-1">
        {toggles.filter((t) => !shown[t.id]).map((t) => (
          <button key={t.id} title={t.title}
            onClick={() => {
              setOpen((o) => ({ ...o, [t.id]: true }));
              if (t.id === 'respostas' && !campos.length) onChange({ respostas: [{ nome: '', tipo: 'sim/nao' }] });
              // Sem campo para usar, a parte abre com o motivo e o atalho; a regra padrão entra quando o campo aparecer.
              if (t.id === 'se' && !step.se) {
                if (avail.ok) onChange({ se: { modo: 'todas', regras: [defaultRule(avail.campos.at(-1)!)] } });
                else if (index > 0) setWantsRule(true);
              }
            }}
            className="flex h-7 items-center gap-1.5 rounded-full border border-border-strong px-2.5 text-xs text-text-muted transition-colors hover:border-text-dim hover:text-text [&_svg]:size-3.5">
            <Plus className="!size-3" />{t.icon}{t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Por que a condição ainda não tem campo para usar, e o atalho que resolve: pedir uma resposta sim/não ao passo de cima. */
function ConditionHint({ avail, index, onAskAnswer }: {
  avail: Extract<ConditionAvailability, { passo: number }>;
  index: number;
  onAskAnswer: () => void;
}) {
  const texto = avail.motivo === 'campo-sem-nome'
    ? `O passo ${avail.passo} tem um campo de resposta sem nome. Dê um nome a ele em Respostas, lá em cima, e a regra aparece aqui.`
    : avail.motivo === 'so-texto'
      ? `Os passos de cima só pedem respostas de texto, que não entram em condições. Troque o tipo de um campo do passo ${avail.passo} para sim/não, número ou opções, ou peça uma resposta nova.`
      : 'A condição usa as respostas sim/não, número ou opções dos passos de cima, e nenhum deles pede respostas ainda.';
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs text-text-muted">{texto}</p>
      {avail.motivo !== 'campo-sem-nome' && (
        <button onClick={onAskAnswer}
          className="flex h-7 w-fit items-center gap-1 rounded-md px-1.5 text-xs text-accent-text hover:bg-surface-hover">
          <Plus className="size-3.5" /> Pedir uma resposta sim/não ao passo {index}
        </button>
      )}
    </div>
  );
}

/** Uma regra: campo, operador e valor, cada um escolhido conforme o tipo do campo. */
function RuleRow({ rule, field, fields, onChange, onRemove }: {
  rule: Rule;
  field?: PriorField;
  fields: PriorField[];
  onChange: (r: Rule) => void;
  onRemove: () => void;
}) {
  const problem = ruleProblem(rule, field);
  const tipo = field?.tipo;
  const ops: Operator[] = tipo === 'numero' ? ['=', '!=', '>', '>=', '<', '<='] : ['=', '!='];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Pick label={<span className="font-mono">{rule.campo || 'campo'}</span>} warn={!field}>
          {fields.map((f) => (
            <MenuItem key={f.nome} checked={f.nome === rule.campo} hint={`passo ${f.passo} · ${TYPE_LABEL[f.tipo]}`}
              onSelect={() => f.nome !== rule.campo && onChange(defaultRule(f))}>
              <span className="font-mono">{f.nome}</span>
            </MenuItem>
          ))}
        </Pick>

        {tipo === 'sim/nao' ? (
          <>
            <span className="text-xs text-text-muted">é</span>
            <Segmented value={rule.valor === false ? 'não' : 'sim'} options={['sim', 'não']}
              onChange={(v) => onChange({ campo: rule.campo, op: '=', valor: v === 'sim' })} />
          </>
        ) : (
          <>
            <Pick label={OP_LABEL[rule.op]}>
              {ops.map((o) => <MenuItem key={o} checked={o === rule.op} onSelect={() => onChange({ ...rule, op: o })}>{OP_LABEL[o]}</MenuItem>)}
            </Pick>
            {tipo === 'numero' && (
              <Input type="number" value={typeof rule.valor === 'number' ? rule.valor : ''} className="h-7 w-20 text-xs"
                onChange={(e) => onChange({ ...rule, valor: e.target.value === '' ? 0 : Number(e.target.value) })} />
            )}
            {tipo === 'opcoes' && (
              <Pick label={formatValue(rule.valor) || 'opção'} warn={!!problem}>
                {(field?.opcoes ?? []).map((o) => <MenuItem key={o} checked={o === rule.valor} onSelect={() => onChange({ ...rule, valor: o })}>{o}</MenuItem>)}
              </Pick>
            )}
            {(tipo === 'texto' || !tipo) && (
              <Input value={formatValue(rule.valor)} className="h-7 w-40 text-xs" placeholder={rule.op === '!=' ? 'vazio' : ''}
                onChange={(e) => onChange({ ...rule, valor: e.target.value })} />
            )}
          </>
        )}
        <IconBtn title="Tirar regra" onClick={onRemove}><X /></IconBtn>
      </div>
      {problem && <p className="text-[11px] text-warning">{problem[0]!.toUpperCase() + problem.slice(1)}.</p>}
    </div>
  );
}

/** Botão que abre uma lista (campo, operador, opção). */
function Pick({ label, warn, children }: { label: ReactNode; warn?: boolean; children: ReactNode }) {
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button className={cn(
          'flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-surface-hover data-[state=open]:bg-surface-hover',
          warn ? 'border-warning/50 text-warning' : 'border-border-strong text-text',
        )}>
          {label}
          <ChevronDown className="size-3 text-text-muted" />
        </button>
      </MenuTrigger>
      <MenuContent>{children}</MenuContent>
    </MenuRoot>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: T[]; onChange: (v: T) => void }) {
  return (
    <div className="flex h-7 items-center rounded-full border border-border-strong p-0.5">
      {options.map((o) => (
        <button key={o} onClick={() => onChange(o)}
          className={cn('h-full rounded-full px-2.5 text-[11px] transition-colors', value === o ? 'bg-light font-semibold text-light-fg' : 'text-text-muted hover:text-text')}>
          {o}
        </button>
      ))}
    </div>
  );
}

/** Lista de opções em etiquetas: Enter ou vírgula adiciona, Backspace no vazio tira a última. */
function OptionsInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const commit = () => {
    const novas = draft.split(',').map((o) => o.trim()).filter((o) => o && !value.some((v) => v.toLowerCase() === o.toLowerCase()));
    if (novas.length) onChange([...value, ...novas]);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
    else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
  };
  return (
    <div className="ml-0.5 flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-border-strong px-1.5 py-1">
      {value.map((o) => (
        <span key={o} className="flex h-6 items-center gap-0.5 rounded-full bg-white/[0.08] pl-2 pr-0.5 text-[11px] text-text-secondary">
          {o}
          <button title={`Tirar ${o}`} onClick={() => onChange(value.filter((v) => v !== o))} className="flex size-5 items-center justify-center rounded-full hover:bg-white/[0.1] hover:text-text">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} onBlur={commit}
        placeholder={value.length ? 'mais uma opção' : 'opções: aprovado, reprovado…'}
        className="h-6 min-w-[140px] flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-text-dim" />
    </div>
  );
}

function Part({ icon, label, onClose, children }: { icon: ReactNode; label: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-xs font-medium text-text-secondary [&>svg]:size-3.5 [&>svg]:text-text-muted">
        {icon}
        {label}
        <button onClick={onClose} title={`Tirar ${label.toLowerCase()}`} className="ml-auto flex size-6 items-center justify-center rounded-md text-text-dim hover:bg-surface-hover hover:text-text">
          <X className="size-3.5" />
        </button>
      </div>
      {children}
    </div>
  );
}

/** Nó fixo do fluxo (início e fim). */
function Node({ icon, title, sub, tone }: { icon: ReactNode; title: string; sub: string; tone?: 'accent' }) {
  return (
    <div className="flex items-center gap-3 rounded-card border border-border-strong bg-surface/60 px-3 py-2.5">
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4', tone === 'accent' ? 'bg-accent/15 text-accent-text' : 'bg-white/[0.06] text-text-muted')}>
        {icon}
      </span>
      <div className="min-w-0">
        <div className="text-sm font-medium">{title}</div>
        <div className="text-xs text-text-muted">{sub}</div>
      </div>
    </div>
  );
}

/** Linha entre nós; com condição, mostra o "se" no meio. */
function Connector({ condition }: { condition?: string }) {
  return (
    <div className="flex flex-col items-start pl-[26px]">
      <div className={cn('w-px bg-border-grouped', condition ? 'h-2.5' : 'h-5')} />
      {condition && (
        <>
          <span className="-ml-3 flex max-w-full items-center gap-1.5 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] text-warning">
            <GitBranch className="size-3 shrink-0" />
            <span className="truncate">se {condition}</span>
          </span>
          <div className="h-2.5 w-px bg-border-grouped" />
        </>
      )}
    </div>
  );
}

function IconBtn({ children, title, onClick, disabled }: { children: ReactNode; title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button title={title} onClick={onClick} disabled={disabled}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text disabled:opacity-30 [&_svg]:size-4">
      {children}
    </button>
  );
}
