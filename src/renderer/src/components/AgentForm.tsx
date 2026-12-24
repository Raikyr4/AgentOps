import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppWindow, ArrowLeft, BookOpen, Brain, Bug, ChevronDown, CircleOff, Dices, Eye, FileText, Gauge, Globe, Loader2, Lock, Plus, Search, Server, ShieldAlert, ShieldCheck, Sparkles, Timer, Trash2, Workflow as WorkflowIcon, Wrench, X } from 'lucide-react';
import type { Agent, AgentBrowser, AgentLimit, AgentLogs, AgentSonar, Config, EngineName, SonarConfigState, SonarSeverity, SonarType } from '../../../shared/api';
import { SONAR_SEVERITIES, SONAR_SEVERITY_LABEL, SONAR_TYPE_LABEL, SONAR_TYPES } from '../../../shared/sonar';
import { agentBrowserYaml, normalizeSite } from '../../../shared/browser';
import { cn, errMsg } from '@/lib/utils';
import { AgentFace, colorOf, CORES, faceOf, humorOf, HUMORES, ROSTO_NOME, ROSTOS } from './ui/face';
import { Field, Input, Textarea } from './ui/input';
import { Group, Row, Section, Switch } from './ui/settings';
import { ModelPicker } from './Pickers';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from './ui/menu';
import { FormShell } from './FormShell';
import { FolderSelect } from './FolderSelect';
import { defaultFolder, displayPath, samePath, useFolders } from '@/lib/folders';

export function AgentForm({ agent, config, pastaInicial, onSaved, onDeleted, onBack }: {
  agent?: Agent;
  config: Config | null;
  /** Pasta sugerida para um agente novo (a do grupo onde clicou em +). */
  pastaInicial?: string;
  onSaved: (arquivo: string, nome: string, pasta: string) => void | Promise<void>;
  onDeleted: () => void;
  onBack?: () => void;
}) {
  const { folders, projects } = useFolders();
  const [pasta, setPasta] = useState(() => agent?.origem ?? defaultFolder(folders, projects, pastaInicial));
  const [nome, setNome] = useState(agent?.nome ?? '');
  const [titulo, setTitulo] = useState(agent?.titulo ?? '');
  const [motor, setMotor] = useState<EngineName>(agent?.motor ?? 'claude');
  const [modelo, setModelo] = useState<string | undefined>(agent?.modelo);
  const [esforco, setEsforco] = useState<string | undefined>(agent?.esforco);
  const [rosto, setRosto] = useState<string | undefined>(agent?.rosto);
  const [cor, setCor] = useState<string | undefined>(agent?.cor);
  const [humor, setHumor] = useState<string | undefined>(agent?.humor);
  const [skills, setSkills] = useState<string[]>(agent?.skills ?? []);
  const [instrucoes, setInstrucoes] = useState(agent?.instrucoes ?? '');
  const [logs, setLogs] = useState<AgentLogs | undefined>(agent?.logs);
  const [sonar, setSonar] = useState<AgentSonar | undefined>(agent?.sonar);
  const [navegador, setNavegador] = useState<AgentBrowser | undefined>(agent?.navegador);
  const [casos, setCasos] = useState<boolean>(!!agent?.casos);
  const [chrome, setChrome] = useState<boolean>(!!agent?.chrome);
  const [limite, setLimite] = useState<AgentLimit | undefined>(agent?.limite);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = !agent || nome !== agent.nome || titulo !== (agent.titulo ?? '') || motor !== agent.motor || (modelo ?? '') !== (agent.modelo ?? '') ||
    (esforco ?? '') !== (agent.esforco ?? '') || (rosto ?? '') !== (agent.rosto ?? '') || (cor ?? '') !== (agent.cor ?? '') || (humor ?? '') !== (agent.humor ?? '') ||
    JSON.stringify(skills) !== JSON.stringify(agent.skills) || instrucoes !== agent.instrucoes || JSON.stringify(logs ?? null) !== JSON.stringify(agent.logs ?? null)
    || JSON.stringify(sonar ?? null) !== JSON.stringify(agent.sonar ?? null) || JSON.stringify(navegador ?? null) !== JSON.stringify(agent.navegador ?? null)
    || casos !== !!agent.casos || chrome !== !!agent.chrome || (limite?.acoes ?? 0) !== (agent.limite?.acoes ?? 0);
  const usedBy = config?.workflows.filter((w) => samePath(w.origem, agent?.origem) && w.passos.some((p) => p.agente === agent?.nome)).map((w) => w.nome) ?? [];
  const available = config?.skills ?? [];
  const unknown = skills.filter((s) => !available.some((k) => k.nome === s));

  const save = async () => {
    if (!pasta) return setError('Escolha a pasta onde o agente vai ficar.');
    setSaving(true);
    setError(undefined);
    try {
      const arquivo = await window.agentops.saveAgent(pasta, {
        nome: nome.trim(), titulo: titulo.trim() || undefined, motor, modelo: modelo?.trim() || undefined, esforco, rosto, cor, humor, skills, logs, sonar, navegador,
        ...(casos ? { casos: true } : {}), ...(chrome ? { chrome: true } : {}), ...(limite?.acoes ? { limite } : {}), instrucoes,
      }, agent?.arquivo);
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
      await onSaved(arquivo, nome.trim(), pasta);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!agent) return;
    const aviso = usedBy.length ? `\n\nOs workflows ${usedBy.join(', ')} usam este agente.` : '';
    if (!confirm(`Apagar o agente "${agent.titulo ?? agent.nome}" (${agent.local ?? agent.arquivo})?${aviso}`)) return;
    try {
      await window.agentops.deleteConfigFile(agent.arquivo);
      onDeleted();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <FormShell
      icon={<AgentFace name={nome || 'novo'} rosto={rosto} cor={cor} humor={humor} size={22} />}
      title={agent ? (titulo.trim() || agent.nome) : (titulo.trim() || 'Novo agente')}
      sub={displayPath(folders, projects, pasta, agent?.local ?? `agents/${nome.trim() || '<nome>'}.md`)}
      error={error}
      dirty={dirty}
      saving={saving}
      saved={saved}
      canSave={!!nome.trim() && !!pasta}
      onSave={save}
      extra={<>
        {onBack && <button type="button" onClick={onBack} disabled={saving} title="Voltar ao chat"
          className="no-drag flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-text-secondary hover:bg-surface-hover hover:text-text disabled:opacity-50">
          <ArrowLeft className="size-4" /> Voltar ao chat
        </button>}
        {agent && <button onClick={remove} title="Apagar agente" aria-label="Apagar agente" className="no-drag flex size-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-danger-text">
          <Trash2 className="size-4" />
        </button>}
      </>}
    >
      {!agent && !instrucoes.trim() && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-text-muted">Começar de um modelo:</span>
          {MODELOS.map((m) => (
            <button key={m.nome} onClick={() => { setNome(m.nome); setTitulo(m.titulo); setInstrucoes(m.instrucoes); setLogs(m.logs); setSonar(m.sonar); setNavegador(m.navegador); setChrome(false); setCasos(!!m.casos); setLimite(m.limite); setRosto(m.rosto); setCor(m.cor); setHumor(m.humor); }}
              className="flex items-center gap-1.5 rounded-full border border-border-strong px-2.5 py-1 text-xs text-text-muted hover:bg-surface-hover hover:text-text [&_svg]:size-3.5">
              {m.icon}{m.titulo}
            </button>
          ))}
        </div>
      )}

      <FacePicker nome={nome || 'novo'} rosto={rosto} cor={cor} humor={humor}
        onChange={(v) => { setRosto(v.rosto); setCor(v.cor); setHumor(v.humor); }} />

      <FolderSelect what="o agente" value={pasta} onChange={setPasta} fixed={!!agent} onError={setError} />

      <Field label="Nome" hint="Minúsculas, números e hífen. Vira o nome do arquivo.">
        <Input value={nome} autoFocus={!agent} placeholder="backend" onChange={(e) => setNome(e.target.value.toLowerCase().replace(/\s+/g, '-'))} />
      </Field>

      <Field label="Nome de exibição" hint="Opcional. É o que aparece na lista e no chat; os workflows continuam usando o nome.">
        <Input value={titulo} placeholder="Time · Back-end" onChange={(e) => setTitulo(e.target.value)} />
      </Field>

      <Section title="Cérebro">
        <Group>
          <Row icon={<Brain />} label="Motor e modelo" sub="Vale nos workflows e é o padrão no chat" chevron={false}
            value={
              <ModelPicker
                motor={motor}
                value={{ modelo, esforco }}
                onChange={(v) => { setModelo(v.modelo); setEsforco(v.esforco); }}
                onMotorChange={(m, v) => { setMotor(m); setModelo(v.modelo); setEsforco(v.esforco); }}
              />
            }
          />
        </Group>
      </Section>

      <Section title="Instruções">
        <Textarea
          value={instrucoes}
          onChange={(e) => setInstrucoes(e.target.value)}
          placeholder={'Você é o agente de backend do time.\n\n- Siga os padrões de src/api\n- Rode os testes antes de terminar'}
          className="min-h-[260px] resize-y font-mono text-[12.5px] leading-[19px]"
          spellCheck={false}
        />
      </Section>

      <LogsMission value={logs} onChange={setLogs} />

      <SonarMission value={sonar} onChange={setSonar} pasta={pasta} />

      <BrowserMission value={navegador} onChange={setNavegador} chrome={chrome} onChrome={setChrome} motor={motor} />

      <CasesAndLimit casos={casos} onCasos={setCasos} limite={limite} onLimite={setLimite} />

      <Section title="Habilidades" action={<span className="text-xs text-text-dim">{skills.length} atribuída(s)</span>}>
        {!available.length && !unknown.length ? (
          <p className="px-1 text-sm text-text-muted">Nenhuma skill no repositório. Crie em <code className="font-mono text-xs">skills/&lt;nome&gt;/SKILL.md</code>.</p>
        ) : (
          <Group>
            {available.map((s) => {
              const on = skills.includes(s.nome);
              const toggle = (v: boolean) => setSkills(v ? [...skills, s.nome] : skills.filter((x) => x !== s.nome));
              return (
                <Row key={s.nome} icon={<Sparkles />} label={s.nome} sub={s.descricao ?? s.conteudo.split('\n')[0]} chevron={false} onClick={() => toggle(!on)}>
                  <Switch checked={on} onChange={toggle} label={s.nome} />
                </Row>
              );
            })}
            {unknown.map((s) => (
              <Row key={s} icon={<Sparkles />} label={<span className="text-warning">{s}</span>} sub="Não existe no repositório" chevron={false}
                onClick={() => setSkills(skills.filter((x) => x !== s))} value="Tirar" />
            ))}
          </Group>
        )}
      </Section>

      {agent && (
        <Section title="Uso">
          <Group>
            <Row icon={<WorkflowIcon />} label="Workflows" value={usedBy.length ? usedBy.join(', ') : 'Nenhum'} chevron={false} />
            <Row icon={<FileText />} label="Arquivo" value={<span className="font-mono text-xs" title={agent.arquivo}>{displayPath(folders, projects, agent.origem, agent.local ?? agent.arquivo)}</span>} chevron={false} />
          </Group>
        </Section>
      )}
    </FormShell>
  );
}

type Look = { rosto?: string; cor?: string; humor?: string };
const ABAS = [['forma', 'Forma'], ['cor', 'Cor'], ['humor', 'Humor']] as const;
const pick = <T,>(l: readonly T[]): T => l[Math.floor(Math.random() * l.length)]!;

/** Rosto do agente: grande e vivo no topo; abaixo, forma, cor e humor em abas. */
function FacePicker({ nome, rosto, cor, humor, onChange }: Look & { nome: string; onChange: (v: Look) => void }) {
  const [aba, setAba] = useState<(typeof ABAS)[number][0]>('forma');
  const atual = faceOf(nome, rosto);
  const corAtual = colorOf(nome, cor);
  const humorAtual = humorOf(nome, humor);
  const v = { rosto, cor, humor };
  const opt = (on: boolean) => cn('flex size-12 items-center justify-center rounded-[12px] transition-colors', on ? 'bg-surface-hover ring-1 ring-text-dim' : 'hover:bg-surface');
  return (
    <div className="flex flex-col items-center gap-3 pb-1 pt-1">
      <AgentFace name={nome} rosto={rosto} cor={cor} humor={humor} size={120} live follow />
      <div className="flex items-center gap-1">
        <div className="flex rounded-lg bg-surface p-0.5">
          {ABAS.map(([id, label]) => (
            <button key={id} onClick={() => setAba(id)}
              className={cn('h-7 rounded-md px-3 text-sm font-medium transition-colors', aba === id ? 'bg-surface-hover text-text' : 'text-text-muted hover:text-text')}>
              {label}
            </button>
          ))}
        </div>
        <button title="Sortear forma, cor e humor"
          onClick={() => onChange({ rosto: pick(ROSTOS), cor: pick(CORES).hex, humor: pick(HUMORES.slice(0, 10)).id })}
          className="flex size-8 items-center justify-center rounded-md text-text-muted hover:bg-surface hover:text-text">
          <Dices className="size-4" />
        </button>
        {(rosto || cor || humor) && (
          <button onClick={() => onChange({})} className="h-8 rounded-md px-2 text-xs text-text-muted hover:bg-surface hover:text-text">Automático</button>
        )}
      </div>
      <div className={cn('flex min-h-[100px] flex-wrap content-start justify-center gap-1', aba === 'cor' ? 'max-w-[480px]' : 'max-w-[440px]')}>
        {aba === 'forma' && ROSTOS.map((r) => (
          <button key={r} title={ROSTO_NOME[r]} onClick={() => onChange({ ...v, rosto: r })} className={opt(atual === r)}>
            <AgentFace name={nome} rosto={r} cor={cor} humor={humor} size={34} />
          </button>
        ))}
        {aba === 'cor' && CORES.map((c) => (
          <button key={c.hex} title={c.nome} onClick={() => onChange({ ...v, cor: c.hex })} className={opt(corAtual.toLowerCase() === c.hex)}>
            <AgentFace name={nome} rosto={rosto} cor={c.hex} humor={humor} size={34} />
          </button>
        ))}
        {aba === 'humor' && HUMORES.map((h) => (
          <button key={h.id} title={h.nome} onClick={() => onChange({ ...v, humor: h.id })} className={opt(humorAtual === h.id)}>
            <AgentFace name={nome} rosto={rosto} cor={cor} humor={h.id} size={34} />
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- qualidade do código (SonarQube) ----------

const TIPO_ICONE: Record<SonarType, ReactNode> = { BUG: <Bug />, VULNERABILITY: <ShieldAlert />, CODE_SMELL: <Wrench /> };

/** Apontamentos do SonarQube nas instruções: projeto (ou o da pasta da conversa), tipos, gravidade mínima e quantos. */
function SonarMission({ value, onChange, pasta }: { value?: AgentSonar; onChange: (v: AgentSonar | undefined) => void; pasta?: string }) {
  const [estado, setEstado] = useState<SonarConfigState | null>(null);
  const [previa, setPrevia] = useState<{ texto?: string; carregando?: boolean }>({});
  useEffect(() => {
    let vivo = true;
    window.agentops.sonarConfig().then((s) => vivo && setEstado(s)).catch(() => vivo && setEstado(null));
    return () => { vivo = false; };
  }, []);
  const conectado = !!estado?.config.url && estado.temToken;
  const tipos = value?.tipos?.length ? value.tipos : (['BUG', 'VULNERABILITY'] as SonarType[]);
  const severidade = value?.severidade ?? 'MAJOR';
  const max = value?.max ?? 15;
  const projeto = estado?.config.projetos.find((p) => p.chave === value?.projeto);
  const mudar = (patch: Partial<AgentSonar>) => {
    setPrevia({});
    const v = { ...value, ...patch };
    onChange(Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && !(Array.isArray(x) && !x.length))) as AgentSonar);
  };
  const alternarTipo = (t: SonarType) => {
    const novo = tipos.includes(t) ? tipos.filter((x) => x !== t) : [...tipos, t];
    if (!novo.length) return;
    const padrao = novo.length === 2 && novo.includes('BUG') && novo.includes('VULNERABILITY');
    mudar({ tipos: padrao ? undefined : SONAR_TYPES.filter((x) => novo.includes(x)) });
  };
  const ver = async () => {
    if (!value) return;
    setPrevia({ carregando: true });
    try {
      const t = await window.agentops.sonarBriefPreview(value, pasta);
      setPrevia({ texto: t || 'O SonarQube ainda não está conectado nesta máquina (aba Qualidade). O agente vai avisar isso e seguir só com o código.' });
    } catch (err) {
      setPrevia({ texto: errMsg(err) });
    }
  };
  const linha = value ? (Object.keys(value).length ? 'sonar: { ... }' : 'sonar: sim') : '';
  return (
    <Section title="Qualidade do código" action={<span className="text-xs text-text-dim">SonarQube</span>}>
      <div className="grid grid-cols-2 gap-2">
        {[
          { on: false, icon: <CircleOff />, titulo: 'Sem Sonar', texto: 'Não recebe os apontamentos do SonarQube.' },
          { on: true, icon: <Gauge />, titulo: 'Usar o SonarQube', texto: 'Recebe o quality gate, os apontamentos abertos e o risco combinado (arquivos que falham em produção e têm bug ou pouco teste).' },
        ].map((m) => (
          <button key={String(m.on)} type="button" onClick={() => { setPrevia({}); onChange(m.on ? value ?? {} : undefined); }}
            className={cn('flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors [&_svg]:size-4',
              !!value === m.on ? 'border-accent/60 bg-accent/10' : 'border-border bg-surface hover:bg-surface-hover')}>
            <span className={cn('flex items-center gap-1.5 text-sm font-medium', !!value === m.on ? 'text-text' : 'text-text-secondary')}>{m.icon}{m.titulo}</span>
            <span className="text-xs text-text-muted">{m.texto}</span>
          </button>
        ))}
      </div>
      {value && (
        <>
          {estado && !conectado && (
            <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">O SonarQube ainda não está conectado nesta máquina: conecte na aba Qualidade. Até lá, o agente avisa e segue só com o código.</p>
          )}
          <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface/60 px-3 py-2.5 text-xs text-text-muted">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-[74px] shrink-0">Projeto</span>
              <MenuRoot>
                <MenuTrigger asChild>
                  <button type="button" className="flex h-7 max-w-[360px] items-center gap-1.5 rounded-md border border-border-strong px-2 text-xs text-text">
                    <span className="truncate">{projeto ? projeto.nome : value.projeto ?? 'O ligado à pasta da conversa'}</span><ChevronDown className="size-3 shrink-0" />
                  </button>
                </MenuTrigger>
                <MenuContent align="start" className="w-[340px]">
                  <MenuItem checked={!value.projeto} onSelect={() => mudar({ projeto: undefined })}>O ligado à pasta da conversa</MenuItem>
                  {(estado?.config.projetos ?? []).map((p) => (
                    <MenuItem key={p.chave} checked={value.projeto === p.chave} hint={p.chave} onSelect={() => mudar({ projeto: p.chave })}>{p.nome}</MenuItem>
                  ))}
                </MenuContent>
              </MenuRoot>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-[74px] shrink-0">Tipos</span>
              {SONAR_TYPES.map((t) => (
                <button key={t} type="button" onClick={() => alternarTipo(t)} aria-pressed={tipos.includes(t)}
                  className={cn('flex h-6 items-center gap-1 rounded-full border px-2 [&_svg]:size-3.5',
                    tipos.includes(t) ? 'border-accent/50 bg-accent/10 text-text' : 'border-border text-text-muted hover:text-text')}>
                  {TIPO_ICONE[t]}{SONAR_TYPE_LABEL[t]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-[74px] shrink-0">Gravidade</span>
              <span className="flex rounded-full border border-border-strong p-0.5">
                {SONAR_SEVERITIES.map((s: SonarSeverity) => (
                  <button key={s} type="button" onClick={() => mudar({ severidade: s === 'MAJOR' ? undefined : s })}
                    className={cn('rounded-full px-2 py-0.5', severidade === s ? 'bg-surface-hover text-text' : 'hover:text-text')}>{SONAR_SEVERITY_LABEL[s]}</button>
                ))}
              </span>
              <span>ou maior</span>
              <label className="ml-auto flex items-center gap-1.5">Até
                <input type="number" min={1} max={50} value={max} onChange={(e) => { const n = Math.max(1, Math.min(50, Number(e.target.value) || 1)); mudar({ max: n === 15 ? undefined : n }); }}
                  className="h-6 w-12 rounded-md border border-border-strong bg-black/10 px-1.5 text-center text-text outline-none" />
                apontamentos
              </label>
            </div>
            <button type="button" onClick={() => void ver()} className="flex items-center gap-1 self-end hover:text-text">
              {previa.carregando ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />}Ver o que ele recebe agora
            </button>
          </div>
          {previa.texto && (
            <pre className="selectable max-h-72 overflow-auto rounded-lg border border-border bg-surface px-3 py-2 font-mono text-[11.5px] leading-[17px] text-text-secondary">{previa.texto}</pre>
          )}
          <p className="px-1 text-xs text-text-dim">
            Os apontamentos entram nas instruções no começo de cada conversa e de cada workflow. O projeto sai da pasta onde o agente roda
            (ligada em Qualidade &gt; Configurar); com o Kibana conectado, o topo traz o risco combinado. No arquivo fica <code className="font-mono">{linha}</code>.
          </p>
        </>
      )}
    </Section>
  );
}

// ---------- navegador embutido ----------

/** Navegador do AgentOps: liga o acesso e, opcional, limita os sites. À parte, o Claude in Chrome (a extensão do Chrome da máquina). */
function BrowserMission({ value, onChange, chrome, onChrome, motor }: {
  value?: AgentBrowser; onChange: (v: AgentBrowser | undefined) => void; chrome: boolean; onChrome: (v: boolean) => void; motor: string;
}) {
  const [texto, setTexto] = useState('');
  const [aviso, setAviso] = useState<string>();
  const sites = value?.sites ?? [];
  const leitura = value?.modo === 'leitura';
  const montar = (lista: string[], soLeitura: boolean): AgentBrowser => ({ ...(soLeitura ? { modo: 'leitura' as const } : {}), ...(lista.length ? { sites: lista } : {}) });
  const mudarSites = (lista: string[]) => onChange(montar(lista, leitura));
  const adicionar = () => {
    const novos = texto.split(/[\s,;]+/).filter(Boolean);
    if (!novos.length) return;
    const validos = novos.map(normalizeSite).filter((x): x is string => !!x);
    if (validos.length < novos.length) setAviso('Use só o domínio, como empresa.zendesk.com.');
    else setAviso(undefined);
    if (validos.length) mudarSites([...new Set([...sites, ...validos])]);
    setTexto('');
  };
  const linha = value ? agentBrowserYaml(value) : '';
  return (
    <Section title="Navegador" action={<span className="text-xs text-text-dim">sites com login</span>}>
      <div className="grid grid-cols-2 gap-2">
        {[
          { on: false, icon: <CircleOff />, titulo: 'Sem navegador', texto: 'Trabalha só com o pedido, o código e as ferramentas do motor.' },
          { on: true, icon: <Globe />, titulo: 'Usar o navegador', texto: 'Abre e lê páginas no navegador do AgentOps com os logins que você fez nele (Zendesk, Jira, painéis). Você acompanha ao lado da conversa.' },
        ].map((m) => (
          <button key={String(m.on)} type="button" onClick={() => onChange(m.on ? value ?? {} : undefined)}
            className={cn('flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors [&_svg]:size-4',
              !!value === m.on ? 'border-accent/60 bg-accent/10' : 'border-border bg-surface hover:bg-surface-hover')}>
            <span className={cn('flex items-center gap-1.5 text-sm font-medium', !!value === m.on ? 'text-text' : 'text-text-secondary')}>{m.icon}{m.titulo}</span>
            <span className="text-xs text-text-muted">{m.texto}</span>
          </button>
        ))}
      </div>
      {value && (
        <>
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 flex items-center gap-1.5 text-xs text-text-muted"><Globe className="size-3.5" />Sites</span>
              {!sites.length && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent-text">Qualquer site</span>}
              {sites.map((site) => (
                <span key={site} className="flex h-6 max-w-[320px] items-center gap-1 rounded-full border border-accent/40 bg-accent/10 pl-2 pr-1 font-mono text-[11.5px] text-text">
                  <span className="truncate">{site}</span>
                  <button type="button" onClick={() => mudarSites(sites.filter((x) => x !== site))} aria-label={`Tirar ${site}`} className="rounded-full p-0.5 text-text-dim hover:bg-white/10 hover:text-text"><X className="size-3" /></button>
                </span>
              ))}
              <input value={texto} onChange={(e) => setTexto(e.target.value)} onBlur={adicionar}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); adicionar(); } }}
                placeholder={sites.length ? 'Mais um site' : 'empresa.zendesk.com'} spellCheck={false}
                className="h-6 min-w-[160px] flex-1 rounded-full border border-border-strong bg-black/10 px-2.5 text-xs text-text outline-none placeholder:text-text-dim" />
            </div>
            {aviso && <p className="text-[11.5px] text-warning">{aviso}</p>}
            <p className="text-[11.5px] text-text-dim">
              {sites.length
                ? 'O agente só abre estes sites e os subdomínios deles; o resto é recusado.'
                : 'O agente pode abrir qualquer endereço. Liste os sites para ele ficar só neles.'}
            </p>
          </div>
          <Group>
            <Row icon={<Lock />} label="Só leitura neste agente" chevron={false} onClick={() => onChange(montar(sites, !leitura))}
              sub="Abre, lê, consulta e lê anexos, mas não clica, não digita e não baixa, mesmo que a permissão da máquina deixe.">
              <Switch checked={leitura} onChange={(v) => onChange(montar(sites, v))} label="Só leitura neste agente" />
            </Row>
          </Group>
          <p className="px-1 text-xs text-text-dim">
            Entre nos sites pela aba Navegador antes: o agente usa a sessão que está lá, e campos de senha são recusados.
            As instruções dele pedem confirmação antes de mudar dados (responder, fechar um chamado); com a permissão Só leitura, ele não clica nem digita.
            Consultas POST (Kibana, Grafana, WIQL), downloads e a máscara de dados pessoais são regras desta máquina, nos ajustes do Navegador.
            No arquivo fica <code className="font-mono">{linha}</code>.
          </p>
        </>
      )}
      <Group>
        <Row icon={<AppWindow />} label="Claude in Chrome" chevron={false} onClick={() => onChrome(!chrome)}
          sub="Usa o seu Chrome pela extensão Claude in Chrome, com os logins de lá. O Chrome precisa estar aberto com a extensão conectada; no nível Só leitura o agente só abre e lê páginas.">
          <Switch checked={chrome} onChange={onChrome} label="Claude in Chrome" />
        </Row>
      </Group>
      {chrome && (
        <p className={cn('px-1 text-xs', motor === 'claude' ? 'text-text-dim' : 'text-warning')}>
          {motor === 'claude'
            ? <>No arquivo fica <code className="font-mono">chrome: sim</code>. Para rodar sozinho (agenda), prefira o navegador do AgentOps: o Chrome pode estar fechado.</>
            : 'O Claude in Chrome é uma opção do Claude Code: com o motor Codex, este agente roda sem ele.'}
        </p>
      )}
    </Section>
  );
}

// ---------- missão de produção (logs do Kibana) ----------

type EnvOption = { chave: string; n: number; rotulo?: string };

/** Em quais ambientes de cliente o agente trabalha: nenhum escolhido = todos. */
function EnvironmentScope({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [opcoes, setOpcoes] = useState<EnvOption[] | null>(null);
  const [busca, setBusca] = useState('');
  useEffect(() => {
    let vivo = true;
    window.agentops.logsEnvironmentOptions().then((o) => vivo && setOpcoes(o)).catch(() => vivo && setOpcoes([]));
    return () => { vivo = false; };
  }, []);
  const porChave = useMemo(() => new Map((opcoes ?? []).map((o) => [o.chave, o])), [opcoes]);
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const todas = opcoes ?? [];
    return (t ? todas.filter((o) => `${o.chave} ${o.rotulo ?? ''}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(t)) : todas).slice(0, 120);
  }, [opcoes, busca]);
  const alternar = (chave: string) => onChange(value.includes(chave) ? value.filter((x) => x !== chave) : [...value, chave]);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 flex items-center gap-1.5 text-xs text-text-muted"><Server className="size-3.5" />Ambientes</span>
        {!value.length && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent-text">Todos os ambientes</span>}
        {value.map((chave) => {
          const o = porChave.get(chave);
          return (
            <span key={chave} title={o ? `${o.n.toLocaleString('pt-BR')} erros nos últimos 30 dias` : 'Sem erros deste ambiente nesta máquina nos últimos 30 dias'}
              className={cn('flex h-6 max-w-[320px] items-center gap-1 rounded-full border pl-2 pr-1 text-xs',
                o ? 'border-accent/40 bg-accent/10 text-text' : 'border-dashed border-border-strong text-text-muted')}>
              <span className="truncate">{o?.rotulo ?? chave}</span>
              {o?.rotulo && <span className="shrink-0 font-mono text-[10.5px] text-text-dim">{chave}</span>}
              <button type="button" onClick={() => alternar(chave)} aria-label={`Tirar ${chave}`} className="rounded-full p-0.5 text-text-dim hover:bg-white/10 hover:text-text"><X className="size-3" /></button>
            </span>
          );
        })}
        <MenuRoot onOpenChange={(aberto) => !aberto && setBusca('')}>
          <MenuTrigger asChild>
            <button type="button" className="flex h-6 items-center gap-1 rounded-full border border-border-strong px-2 text-xs text-text-muted hover:text-text">
              <Plus className="size-3" />{value.length ? 'Ambiente' : 'Escolher ambientes'}<ChevronDown className="size-3" />
            </button>
          </MenuTrigger>
          <MenuContent align="start" className="w-[380px]">
            {opcoes === null ? <p className="flex items-center gap-1.5 px-2 py-2 text-xs text-text-muted"><Loader2 className="size-3.5 animate-spin" />Lendo os ambientes</p> : !opcoes.length ? (
              <p className="px-2 py-2 text-xs text-text-muted">Nenhum ambiente nos logs desta máquina. Conecte o Kibana na aba Logs e colete.</p>
            ) : (
              <>
                {opcoes.length > 8 && (
                  <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Buscar por cliente, sigla ou tenant"
                    className="mb-1 h-8 w-full rounded-md border border-border-strong bg-black/10 px-2 text-sm text-text outline-none placeholder:text-text-dim" />
                )}
                {value.length > 0 && <MenuItem keepOpen onSelect={() => onChange([])}>Todos os ambientes</MenuItem>}
                {lista.map((o) => (
                  <MenuItem key={o.chave} keepOpen checked={value.includes(o.chave)} hint={o.n.toLocaleString('pt-BR')} onSelect={() => alternar(o.chave)}>
                    {o.rotulo ?? o.chave}
                  </MenuItem>
                ))}
                {!lista.length && <p className="px-2 py-2 text-xs text-text-muted">Nada encontrado.</p>}
              </>
            )}
          </MenuContent>
        </MenuRoot>
      </div>
      <p className="text-[11.5px] text-text-dim">
        {value.length
          ? 'O agente recebe só os erros, amostras e pontos quentes destes ambientes. Se eles não tiverem erro na janela, ele é avisado e não recebe os dos outros.'
          : 'O agente recebe os erros de todos os clientes. Escolha um ou mais para ele cuidar só desses ambientes.'}
      </p>
    </div>
  );
}

const MISSOES: { id: AgentLogs['modo'] | 'nenhuma'; icon: ReactNode; titulo: string; texto: string }[] = [
  { id: 'nenhuma', icon: <CircleOff />, titulo: 'Sem logs', texto: 'Trabalha só com o pedido e o código.' },
  { id: 'erros', icon: <Bug />, titulo: 'Caçar bugs', texto: 'Recebe os erros de produção priorizados (regressão, novos, mais clientes) com stack e amostras, e propõe correções.' },
  { id: 'prevencao', icon: <ShieldCheck />, titulo: 'Prevenir bugs', texto: 'Recebe os pontos quentes do código nos logs e revisa os fluxos ao redor atrás de bugs que ainda não aconteceram.' },
  { id: 'consulta', icon: <Search />, titulo: 'Consultar quando precisar', texto: 'Não recebe nada no começo: pergunta aos logs durante a análise (um erro, abrangência por cliente e versão, busca ao vivo no Kibana).' },
];

const JANELAS = [{ h: 24, r: '24 h' }, { h: 72, r: '3 dias' }, { h: 168, r: '7 dias' }, { h: 720, r: '30 dias' }];

function LogsMission({ value, onChange }: { value?: AgentLogs; onChange: (v: AgentLogs | undefined) => void }) {
  const [previa, setPrevia] = useState<{ texto?: string; carregando?: boolean }>({});
  const modo = value?.modo ?? 'nenhuma';
  const horas = value?.horas ?? (value?.modo === 'prevencao' ? 168 : 24);
  const max = value?.max ?? (value?.modo === 'prevencao' ? 5 : 8);
  const ver = async () => {
    if (!value) return;
    setPrevia({ carregando: true });
    try {
      const t = await window.agentops.logsBriefPreview({ ...value, horas, max });
      setPrevia({ texto: t || 'O Kibana ainda não está conectado nesta máquina (aba Logs). O agente vai avisar isso e seguir só com o código.' });
    } catch (err) {
      setPrevia({ texto: errMsg(err) });
    }
  };
  return (
    <Section title="Missão de produção" action={<span className="text-xs text-text-dim">logs do Kibana</span>}>
      <div className="grid grid-cols-2 gap-2">
        {MISSOES.map((m) => (
          <button key={m.id} type="button"
            onClick={() => { setPrevia({}); onChange(m.id === 'nenhuma' ? undefined : { ...value, modo: m.id }); }}
            className={cn('flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors [&_svg]:size-4',
              modo === m.id ? 'border-accent/60 bg-accent/10' : 'border-border bg-surface hover:bg-surface-hover')}>
            <span className={cn('flex items-center gap-1.5 text-sm font-medium', modo === m.id ? 'text-text' : 'text-text-secondary')}>{m.icon}{m.titulo}</span>
            <span className="text-xs text-text-muted">{m.texto}</span>
          </button>
        ))}
      </div>
      {value?.modo === 'consulta' && (
        <>
          <EnvironmentScope value={value.ambientes ?? []} onChange={(ambientes) => onChange({ ...value, ambientes: ambientes.length ? ambientes : undefined })} />
          <p className="px-1 text-xs text-text-dim">
            O agente recebe as ferramentas logs_erros, logs_erro, logs_abrangencia, logs_buscar (ao vivo no Kibana, já mascarado) e versao_cliente.
            A versão vista nos logs é só um indício: confira na fonte oficial de versões. No arquivo fica <code className="font-mono">logs: {value.ambientes?.length ? '{ modo: consulta, ambientes: [...] }' : 'consulta'}</code>.
          </p>
        </>
      )}
      {value && value.modo !== 'consulta' && (
        <>
          <div className="flex flex-wrap items-center gap-3 px-1 text-xs text-text-muted">
            <span className="flex items-center gap-1.5">Janela
              <span className="flex rounded-full border border-border-strong p-0.5">
                {JANELAS.map((j) => (
                  <button key={j.h} type="button" onClick={() => onChange({ ...value, horas: j.h })}
                    className={cn('rounded-full px-2 py-0.5', horas === j.h ? 'bg-surface-hover text-text' : 'hover:text-text')}>{j.r}</button>
                ))}
              </span>
            </span>
            <label className="flex items-center gap-1.5">Até
              <input type="number" min={1} max={25} value={max} onChange={(e) => onChange({ ...value, max: Math.max(1, Math.min(25, Number(e.target.value) || 1)) })}
                className="h-6 w-12 rounded-md border border-border-strong bg-black/10 px-1.5 text-center text-text outline-none" />
              erros no contexto
            </label>
            <button type="button" onClick={() => void ver()} className="ml-auto flex items-center gap-1 hover:text-text">
              {previa.carregando ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />}Ver o que ele recebe agora
            </button>
          </div>
          <EnvironmentScope value={value.ambientes ?? []} onChange={(ambientes) => { setPrevia({}); onChange({ ...value, ambientes: ambientes.length ? ambientes : undefined }); }} />
          {previa.texto && (
            <pre className="selectable max-h-72 overflow-auto rounded-lg border border-border bg-surface px-3 py-2 font-mono text-[11.5px] leading-[17px] text-text-secondary">{previa.texto}</pre>
          )}
          <p className="px-1 text-xs text-text-dim">
            Os erros entram nas instruções no começo de cada conversa e de cada workflow, já agrupados e com dados pessoais mascarados.
            Vale para quem tem o Kibana conectado no AgentOps; no arquivo fica <code className="font-mono">logs: {value.ambientes?.length ? `{ modo: ${value.modo}, ambientes: [...] }` : value.modo}</code>.
          </p>
        </>
      )}
    </Section>
  );
}

// ---------- base de casos e limite de ações ----------

const LIMITES = [20, 40, 80, 150];

/** Base de casos da pasta (fichas em casos/) e teto de ações do agente num turno. */
function CasesAndLimit({ casos, onCasos, limite, onLimite }: {
  casos: boolean;
  onCasos: (v: boolean) => void;
  limite?: AgentLimit;
  onLimite: (v: AgentLimit | undefined) => void;
}) {
  const acoes = limite?.acoes;
  const [texto, setTexto] = useState(acoes ? String(acoes) : '');
  useEffect(() => setTexto(acoes ? String(acoes) : ''), [acoes]);
  const aplicar = (t: string) => {
    const n = Number(t);
    onLimite(t.trim() && Number.isFinite(n) && n > 0 ? { acoes: Math.min(1000, Math.max(5, Math.round(n))) } : undefined);
  };
  return (
    <Section title="Memória e limites">
      <Group>
        <Row icon={<BookOpen />} label="Base de casos" chevron={false} onClick={() => onCasos(!casos)}
          sub="Busca casos parecidos já analisados e grava a ficha do caso em casos/ na pasta do agente. Vai para o Git junto com os agentes (Enviar).">
          <Switch checked={casos} onChange={onCasos} label="Base de casos" />
        </Row>
        <Row icon={<Timer />} label="Limite de ações por turno" chevron={false}
          sub={acoes ? `Passou de ${acoes} ações (ler, buscar, abrir...), o AgentOps para o turno e guarda a sessão: "continue" segue de onde parou.` : 'Sem limite: o agente decide quando parar.'}
          value={
            <span className="flex items-center gap-1">
              {LIMITES.map((n) => (
                <button key={n} type="button" onClick={(e) => { e.stopPropagation(); onLimite(acoes === n ? undefined : { acoes: n }); }}
                  className={cn('h-6 rounded-full px-2 text-xs', acoes === n ? 'bg-accent/15 text-accent-text' : 'text-text-muted hover:bg-surface-hover hover:text-text')}>{n}</button>
              ))}
              <input type="number" min={5} max={1000} value={texto} placeholder="-" onClick={(e) => e.stopPropagation()}
                onChange={(e) => setTexto(e.target.value)} onBlur={(e) => aplicar(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') aplicar((e.target as HTMLInputElement).value); }}
                aria-label="Limite de ações" className="h-6 w-14 rounded-md border border-border-strong bg-black/10 px-1.5 text-center text-xs text-text outline-none" />
            </span>
          } />
      </Group>
      <p className="px-1 text-xs text-text-dim">
        O limite conta as ações do agente principal; subagentes que ele abrir contam como uma ação.
        {(casos || acoes) ? <> No arquivo fica <code className="font-mono">{[casos ? 'casos: sim' : '', acoes ? `limite: { acoes: ${acoes} }` : ''].filter(Boolean).join(' / ')}</code>.</> : null}
      </p>
    </Section>
  );
}

const MODELOS: { nome: string; titulo: string; icon: ReactNode; logs?: AgentLogs; sonar?: AgentSonar; navegador?: AgentBrowser; casos?: boolean; limite?: AgentLimit; rosto: string; cor: string; humor: string; instrucoes: string }[] = [
  {
    nome: 'cacador-de-bugs', titulo: 'Caçador de bugs', icon: <Bug />, logs: { modo: 'erros' }, rosto: 'losange', cor: '#e94741', humor: 'attentif',
    instrucoes: [
      'Você investiga erros de produção que chegam dos logs e acha a causa no código deste projeto.',
      '',
      '- Comece pelos de maior impacto: regressão de versão, erro novo, muitos clientes afetados.',
      '- Para cada erro: localize o código pelos frames, explique a causa provável e proponha a correção (diff ou passos) com o teste que a comprova.',
      '- Use git log e git blame nos arquivos citados para ver o que mudou.',
      '- Separe o que confirmou no código do que é hipótese. Diga a confiança: alta, média ou baixa.',
      '- Não faça commit nem push.',
    ].join('\n'),
  },
  {
    nome: 'revisor-preventivo', titulo: 'Revisor preventivo', icon: <ShieldCheck />, logs: { modo: 'prevencao', horas: 168, max: 5 }, rosto: 'hexagone', cor: '#efb428', humor: 'mefiant',
    instrucoes: [
      'Você procura bugs antes que o usuário os encontre.',
      '',
      '- Os pontos quentes dos logs mostram onde o código já falha: revise os fluxos que passam por eles e os vizinhos com o mesmo padrão.',
      '- Quando o pedido citar um fluxo, revise de ponta a ponta: entrada, validação, regras, persistência e integrações.',
      '- Para cada risco: arquivo e trecho, o cenário que quebraria, a gravidade e a correção sugerida com um teste.',
      '- Não altere arquivos: entregue a lista priorizada.',
    ].join('\n'),
  },
  {
    nome: 'guardiao-da-qualidade', titulo: 'Guardião da qualidade', icon: <Gauge />, logs: { modo: 'prevencao', horas: 168, max: 5 }, sonar: { tipos: ['BUG', 'VULNERABILITY', 'CODE_SMELL'], severidade: 'CRITICAL' },
    rosto: 'goutte', cor: '#24b47e', humor: 'attentif',
    instrucoes: [
      'Você cuida da qualidade do código onde a produção já reclama.',
      '',
      '- Comece pelo risco combinado: arquivos que falham em produção e têm bug, vulnerabilidade ou pouco teste no SonarQube.',
      '- Para cada um: confirme o apontamento no código atual, corrija o que for real e escreva o teste que faltava.',
      '- Falso positivo do Sonar: diga por quê em uma linha e siga.',
      '- Rode os testes do projeto antes de terminar. Não faça commit nem push.',
    ].join('\n'),
  },
  {
    nome: 'triagem', titulo: 'Triagem de incidentes', icon: <Sparkles />, logs: { modo: 'erros', max: 15 }, rosto: 'nuage', cor: '#2f7fe6', humor: 'curieux',
    instrucoes: [
      'Você faz a triagem dos erros de produção para o time, sem mexer no código.',
      '',
      '- Agrupe os erros por área do sistema e diga o impacto para o usuário em linguagem simples.',
      '- Classifique cada um: corrigir agora, próxima sprint, monitorar ou ruído (e por quê).',
      '- Para os urgentes, aponte o arquivo provável e quem deveria olhar (pelo git log).',
      '- Termine com um resumo de 5 linhas para mandar no canal do time.',
    ].join('\n'),
  },
  {
    nome: 'analista-de-chamados', titulo: 'Analista de chamados', icon: <Globe />, navegador: {}, casos: true, limite: { acoes: 80 }, rosto: 'nuage', cor: '#8855fd', humor: 'curieux',
    instrucoes: [
      'Você analisa chamados de suporte no navegador do AgentOps (por exemplo, no Zendesk) e cruza com o código deste projeto.',
      '',
      '- Antes de começar, confira se a sessão do site está aberta. Se pedir login, pare e peça para a pessoa entrar pela aba Navegador.',
      '- No Zendesk, prefira a API do próprio site (requisicao em /api/v2/tickets/<id>.json e /api/v2/tickets/<id>/comments.json) a ler a tela.',
      '- Para cada chamado: o que o cliente relata, desde quando, ambiente e versão, passos para reproduzir e o que já foi respondido.',
      '- Agrupe os chamados parecidos, aponte a causa provável no código e diga se é bug, dúvida de uso ou configuração.',
      '- Não responda, não feche e não altere chamados sem a pessoa pedir.',
      '- Termine com uma tabela: chamado, resumo, classificação, causa provável e próximo passo.',
    ].join('\n'),
  },
];
