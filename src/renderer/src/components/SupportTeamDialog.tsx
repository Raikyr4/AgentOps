import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BookOpen, Bot, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Database, FileCode2, FileText, FolderOpen, GitCompare, GitPullRequest,
  Info, Loader2, Package, Plus, ScrollText, ShieldCheck, Terminal, Trash2, TriangleAlert, Workflow,
} from 'lucide-react';
import type { EngineName, PermissionLevel, PythonStatus } from '../../../shared/api';
import {
  cleanProfile, EMPTY_PRODUCT, PRODUCT_FIELDS, PROFILE_SECTIONS, profileGaps, visibleFields, SUPPORT_PROFILE_SKILL,
  type ProfileField, type ProfileKey, type ProfileSection, type SupportProduct, type SupportProfile, type SupportTeamItem,
} from '../../../shared/support-profile';
import { DEFAULT_PRESET, SUPPORT_PRESETS } from '../../../shared/support-presets';
import { knownTools, PYTHON_APPROVAL_PREFIXES, SUPPORT_AGENT_TITLES, SUPPORT_TOOLS, type SupportTool } from '../../../shared/support-tools';
import { PERMISSION_LABEL } from '@/lib/permissions';
import { cn, errMsg } from '@/lib/utils';
import { defaultFolder, folderLabel, useFolders } from '@/lib/folders';
import { Dialog } from './ui/dialog';
import { Field, Input, Textarea } from './ui/input';
import { Switch } from './ui/settings';
import { FolderSelect } from './FolderSelect';

type Passo = 'equipe' | ProfileSection | 'ferramentas' | 'revisar';
const PASSOS: { id: Passo; titulo: string }[] = [
  { id: 'equipe', titulo: 'Equipe' },
  ...PROFILE_SECTIONS.map((s) => ({ id: s.id as Passo, titulo: s.titulo })),
  { id: 'ferramentas', titulo: 'Ferramentas' },
  { id: 'revisar', titulo: 'Revisar' },
];
/** Perfil gravado na própria pasta: ponto de partida quando existe. */
const DA_PASTA = 'pasta';
const presetProfile = (id: string): SupportProfile => cleanProfile(SUPPORT_PRESETS.find((p) => p.id === id)?.perfil ?? {});

/**
 * Assistente "Montar o time de suporte": escolhe a pasta e um ponto de partida (o perfil já gravado nela, um perfil pronto
 * ou em branco), confere o perfil da equipe por partes e mostra, antes de gravar, o que vai ser criado, mantido ou atualizado.
 */
export function SupportTeamDialog({ open, onOpenChange, onDone }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Depois de gravar: recarregar a configuração. */
  onDone: () => Promise<void> | void;
}) {
  const { folders, projects } = useFolders();
  const [pasta, setPasta] = useState<string>();
  const [motor, setMotor] = useState<EngineName>('claude');
  const [origem, setOrigem] = useState<string>(DEFAULT_PRESET);
  const [perfil, setPerfil] = useState<SupportProfile>(() => presetProfile(DEFAULT_PRESET));
  const [perfilPasta, setPerfilPasta] = useState<SupportProfile | null>(null);
  const [passo, setPasso] = useState<Passo>('equipe');
  const [plano, setPlano] = useState<SupportTeamItem[]>();
  const [substituir, setSubstituir] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [feito, setFeito] = useState<string[]>();
  const [python, setPython] = useState<PythonStatus>();
  const [nivel, setNivel] = useState<PermissionLevel>();
  const [aprovacoes, setAprovacoes] = useState<string[]>();
  const [aprovarPython, setAprovarPython] = useState(false);
  const [naPasta, setNaPasta] = useState<Set<string>>(new Set());
  const origemRef = useRef(origem);
  origemRef.current = origem;

  useEffect(() => {
    if (!open) return;
    setError(undefined);
    setFeito(undefined);
    setPasso('equipe');
    setSubstituir(new Set());
    setPasta((p) => p ?? defaultFolder(folders, projects));
    // Nível e lista de aprovação desta máquina: o passo Ferramentas mostra o que os scripts vão precisar.
    void window.agentops.permissionCeiling().then(setNivel).catch(() => {});
    void window.agentops.approvalCommands().then((l) => {
      setAprovacoes(l);
      setAprovarPython(l.includes('python'));
    }).catch(() => {});
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Python só é procurado quando o passo Ferramentas aparece (uma vez por abertura).
  useEffect(() => {
    if (!open || passo !== 'ferramentas' || python) return;
    void window.agentops.pythonStatus().then(setPython).catch(() => setPython({ ok: false }));
  }, [open, passo, python]);

  // Perfil já gravado na pasta: vira o ponto de partida (a equipe continua de onde parou).
  useEffect(() => {
    if (!open || !pasta) return;
    let vivo = true;
    window.agentops.supportProfile(pasta).then((p) => {
      if (!vivo) return;
      setPerfilPasta(p);
      if (p) {
        setOrigem(DA_PASTA);
        setPerfil(p);
      } else if (origemRef.current === DA_PASTA) {
        // A pasta anterior tinha perfil e esta não: volta ao ponto de partida.
        setOrigem(DEFAULT_PRESET);
        setPerfil(presetProfile(DEFAULT_PRESET));
      }
    }).catch(() => { if (vivo) setPerfilPasta(null); });
    return () => { vivo = false; };
  }, [open, pasta]);

  // Passo Ferramentas: quais ferramentas já estão na pasta (marcadas ou não). Não depende do perfil: digitar não relê nada.
  useEffect(() => {
    if (!open || passo !== 'ferramentas' || !pasta) return;
    let vivo = true;
    window.agentops.supportTeamPlan(motor, pasta, { ...cleanProfile({}), ferramentas: SUPPORT_TOOLS.map((t) => t.id) })
      .then((p) => { if (vivo) setNaPasta(new Set(p.filter((x) => x.tipo === 'skill' && x.estado === 'existe').map((x) => x.nome))); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [open, passo, pasta, motor]);

  useEffect(() => {
    if (!open || passo !== 'revisar' || !pasta) return;
    let vivo = true;
    setPlano(undefined);
    window.agentops.supportTeamPlan(motor, pasta, perfil)
      .then((p) => { if (vivo) setPlano(p); })
      .catch((err) => { if (vivo) setError(errMsg(err)); });
    return () => { vivo = false; };
  }, [open, passo, pasta, motor, perfil]);

  const escolherOrigem = (id: string) => {
    setOrigem(id);
    if (id === DA_PASTA && perfilPasta) setPerfil(perfilPasta);
    else setPerfil(presetProfile(id));
  };
  const mudar = (chave: ProfileKey, valor: string) => setPerfil((p) => ({ ...p, [chave]: valor }));

  const i = PASSOS.findIndex((p) => p.id === passo);
  const podeSeguir = !!pasta;
  const montar = async () => {
    if (!pasta) return;
    setBusy(true);
    setError(undefined);
    try {
      const gravados = await window.agentops.createSupportTeam(motor, pasta, perfil, [...substituir]);
      // A opção de aprovação dos scripts é da máquina (Contas > Aprovação de comandos): só muda se o usuário mexeu nela,
      // e só depois de o time ser gravado.
      if (aprovacoes && aprovarPython !== aprovacoes.includes('python')) {
        const lista = aprovarPython
          ? [...aprovacoes, ...PYTHON_APPROVAL_PREFIXES.filter((c) => !aprovacoes.includes(c))]
          : aprovacoes.filter((c) => !PYTHON_APPROVAL_PREFIXES.includes(c));
        setAprovacoes(await window.agentops.setApprovalCommands(lista));
      }
      await onDone();
      setFeito(gravados);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const nomePasta = folderLabel(folders, projects, pasta);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Montar o time de suporte" className="w-[min(780px,calc(100vw-32px))]"
      description="Agentes, skills e workflows para analisar chamados e levar a correção até o PR. A base é a mesma para todas as equipes; o perfil guarda o que é da sua.">
      {feito ? (
        <Done nome={nomePasta} gravados={feito} perfil={perfil} onClose={() => onOpenChange(false)} />
      ) : (
        <div className="flex flex-col gap-4">
          <Stepper atual={i} onGo={(n) => podeSeguir && setPasso(PASSOS[n]!.id)} />

          {/* Só o corpo do passo rola: o indicador de passos e os botões ficam sempre à vista. */}
          <div className="-mx-1 max-h-[calc(100vh-340px)] min-h-[240px] overflow-y-auto px-1 pb-1">
          {passo === 'equipe' && (
            <StepTeam pasta={pasta} setPasta={setPasta} motor={motor} setMotor={setMotor} origem={origem} escolher={escolherOrigem}
              perfilPasta={perfilPasta} onError={setError} />
          )}
          {PROFILE_SECTIONS.some((s) => s.id === passo) && (
            <StepProfile secao={passo as ProfileSection} perfil={perfil} mudar={mudar} />
          )}
          {passo === 'ferramentas' && (
            <StepTools perfil={perfil} setPerfil={setPerfil} naPasta={naPasta} python={python} nivel={nivel}
              aprovarPython={aprovarPython} setAprovarPython={setAprovarPython} />
          )}
          {passo === 'revisar' && (
            <StepReview plano={plano} perfil={perfil} nome={nomePasta} substituir={substituir} setSubstituir={setSubstituir} />
          )}
          </div>

          {error && <p className="selectable whitespace-pre-wrap rounded-lg bg-danger/12 px-3 py-2 text-xs text-danger-text">{error}</p>}
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
            <span className="text-xs text-text-dim">{i + 1} de {PASSOS.length}</span>
            <div className="flex gap-1.5">
              {i > 0
                ? <button onClick={() => setPasso(PASSOS[i - 1]!.id)} className="flex h-8 items-center gap-1 rounded-full px-3 text-sm text-text-muted hover:bg-surface-hover hover:text-text"><ChevronLeft className="size-3.5" />Voltar</button>
                : <button onClick={() => onOpenChange(false)} className="h-8 rounded-full px-3 text-sm text-text-muted hover:bg-surface-hover hover:text-text">Cancelar</button>}
              {passo !== 'revisar' ? (
                <button onClick={() => setPasso(PASSOS[i + 1]!.id)} disabled={!podeSeguir}
                  className="flex h-8 items-center gap-1 rounded-full bg-light px-3.5 text-sm font-medium text-light-fg hover:bg-white disabled:opacity-40">
                  Próximo<ChevronRight className="size-3.5" />
                </button>
              ) : (
                <button onClick={() => void montar()} disabled={!pasta || busy || !plano || !perfil.produto.trim()}
                  className="flex h-8 items-center gap-1.5 rounded-full bg-light px-3.5 text-sm font-medium text-light-fg hover:bg-white disabled:opacity-40">
                  {busy && <Loader2 className="size-3.5 animate-spin" />}Montar o time
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Stepper({ atual, onGo }: { atual: number; onGo: (n: number) => void }) {
  return (
    <ol className="flex flex-wrap items-center gap-1">
      {PASSOS.map((p, n) => (
        <li key={p.id} className="flex items-center gap-1">
          {n > 0 && <span className="h-px w-3 bg-border-strong" />}
          <button type="button" onClick={() => onGo(n)} aria-current={n === atual ? 'step' : undefined}
            className={cn('flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors',
              n === atual ? 'bg-accent/15 font-medium text-text' : 'text-text-muted hover:bg-surface-hover hover:text-text')}>
            <span className={cn('flex size-4 items-center justify-center rounded-full text-[10px] font-semibold',
              n < atual ? 'bg-accent text-accent-fg' : n === atual ? 'bg-accent text-accent-fg' : 'border border-border-strong text-text-dim')}>
              {n < atual ? <Check className="size-2.5" /> : n + 1}
            </span>
            {p.titulo}
          </button>
        </li>
      ))}
    </ol>
  );
}

function Choice({ ativo, onClick, icon, titulo, texto }: { ativo: boolean; onClick: () => void; icon: ReactNode; titulo: string; texto: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={ativo}
      className={cn('flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors [&_svg]:size-4',
        ativo ? 'border-accent/60 bg-accent/10' : 'border-border bg-surface hover:bg-surface-hover')}>
      <span className={cn('flex items-center gap-1.5 text-sm font-medium', ativo ? 'text-text' : 'text-text-secondary')}>{icon}{titulo}</span>
      <span className="text-xs text-text-muted">{texto}</span>
    </button>
  );
}

function Pills<T extends string>({ value, options, onChange }: { value: T; options: { valor: T; rotulo: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.valor} type="button" onClick={() => onChange(o.valor)} aria-pressed={value === o.valor}
          className={cn('h-8 rounded-full border px-3 text-xs transition-colors',
            value === o.valor ? 'border-accent/60 bg-accent/15 font-medium text-text' : 'border-border-strong text-text-muted hover:bg-surface-hover hover:text-text')}>
          {o.rotulo}
        </button>
      ))}
    </div>
  );
}

function StepTeam({ pasta, setPasta, motor, setMotor, origem, escolher, perfilPasta, onError }: {
  pasta?: string;
  setPasta: (p: string) => void;
  motor: EngineName;
  setMotor: (m: EngineName) => void;
  origem: string;
  escolher: (id: string) => void;
  perfilPasta: SupportProfile | null;
  onError: (msg: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <FolderSelect what="o time" value={pasta} onChange={setPasta} onError={onError} />
      <div className="flex flex-col gap-1.5">
        <span className="px-0.5 text-sm text-text-secondary">Ponto de partida</span>
        <div className="grid grid-cols-2 gap-2">
          {perfilPasta && (
            <Choice ativo={origem === DA_PASTA} onClick={() => escolher(DA_PASTA)} icon={<FolderOpen />} titulo={`Perfil desta pasta: ${perfilPasta.produto || 'sem nome'}`}
              texto="O que a equipe já gravou aqui. Atualize os campos e as skills são geradas de novo, mantendo as notas da equipe." />
          )}
          {SUPPORT_PRESETS.map((p) => (
            <Choice key={p.id} ativo={origem === p.id} onClick={() => escolher(p.id)} icon={p.id === 'em-branco' ? <FileText /> : <Bot />}
              titulo={p.nome} texto={p.descricao} />
          ))}
        </div>
        <span className="px-0.5 text-xs text-text-dim">Trocar o ponto de partida preenche os campos de novo. Nada é gravado antes do último passo.</span>
      </div>
      <Field label="Motor dos agentes">
        <Pills value={motor} onChange={setMotor} options={[{ valor: 'claude', rotulo: 'Claude Code' }, { valor: 'codex', rotulo: 'Codex' }]} />
      </Field>
    </div>
  );
}

function ProfileInput({ f, perfil, mudar }: { f: ProfileField; perfil: SupportProfile; mudar: (k: ProfileKey, v: string) => void }) {
  const valor = String(perfil[f.chave] ?? '');
  if (f.tipo === 'opcoes') {
    return (
      <Field label={f.rotulo} hint={f.dica} className="col-span-2">
        <Pills value={valor} options={f.opcoes!} onChange={(v) => mudar(f.chave, v)} />
      </Field>
    );
  }
  if (f.tipo === 'linhas') {
    const linhas = Math.min(12, Math.max(3, valor.split('\n').length + 1));
    return (
      <Field label={f.rotulo} hint={f.dica} className="col-span-2">
        <Textarea value={valor} rows={linhas} spellCheck={false} placeholder={f.exemplo} onChange={(e) => mudar(f.chave, e.target.value)}
          className={cn('resize-y', f.mono && 'font-mono text-xs leading-[18px]')} />
      </Field>
    );
  }
  return (
    <Field label={f.rotulo} hint={f.dica}>
      <Input value={valor} spellCheck={false} placeholder={f.exemplo} onChange={(e) => mudar(f.chave, e.target.value)}
        className={cn(f.mono && 'font-mono text-xs')} />
    </Field>
  );
}

function StepProfile({ secao, perfil, mudar }: { secao: ProfileSection; perfil: SupportProfile; mudar: (k: ProfileKey, v: string) => void }) {
  const info = PROFILE_SECTIONS.find((s) => s.id === secao)!;
  return (
    <div className="flex flex-col gap-3">
      <p className="px-0.5 text-sm text-text-muted">{info.dica} Campo vazio vira um marcador que o agente pergunta quando precisar.</p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-3.5">
        {visibleFields(perfil, secao).map((f) => <ProfileInput key={f.chave} f={f} perfil={perfil} mudar={mudar} />)}
      </div>
    </div>
  );
}

const TOOL_ICON: Record<SupportTool['icone'], ReactNode> = {
  sql: <Database />,
  comparar: <GitCompare />,
  xml: <FileCode2 />,
  requisitos: <ScrollText />,
};

function StepTools({ perfil, setPerfil, naPasta, python, nivel, aprovarPython, setAprovarPython }: {
  perfil: SupportProfile;
  setPerfil: (fn: (p: SupportProfile) => SupportProfile) => void;
  /** Ferramentas que já estão na pasta. */
  naPasta: Set<string>;
  python?: PythonStatus;
  nivel?: PermissionLevel;
  aprovarPython: boolean;
  setAprovarPython: (v: boolean) => void;
}) {
  const escolhidas = knownTools(perfil.ferramentas);
  const comScripts = escolhidas.some((t) => t.python);
  const ligar = (id: string, on: boolean) => setPerfil((p) => ({
    ...p,
    ferramentas: on ? [...p.ferramentas.filter((x) => x !== id), id] : p.ferramentas.filter((x) => x !== id),
  }));
  const nivelBaixo = nivel === 'leitura' || nivel === 'editar';
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <p className="px-0.5 text-sm text-text-muted">
          Skills opcionais com scripts e guias prontos. Cada uma marcada vira uma skill na pasta e entra só
          no agente que a usa. Desmarcar não apaga nada.
        </p>
        <div className="grid grid-cols-2 gap-2">
          {SUPPORT_TOOLS.map((t) => {
            const on = perfil.ferramentas.includes(t.id);
            return (
              <div key={t.id} role="group" aria-label={t.titulo}
                className={cn('flex flex-col gap-1.5 rounded-lg border p-3 transition-colors',
                  on ? 'border-accent/60 bg-accent/10' : 'border-border bg-surface')}>
                <div className="flex items-center gap-2">
                  <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-md [&_svg]:size-4', on ? 'bg-accent/20 text-accent' : 'bg-surface-hover text-text-muted')}>
                    {TOOL_ICON[t.icone]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-sm font-medium', on ? 'text-text' : 'text-text-secondary')}>{t.titulo}</span>
                    <span className="block truncate font-mono text-[11px] text-text-dim">{t.id}</span>
                  </span>
                  {naPasta.has(t.id) && <Badge tom="accent" title="A skill já existe na pasta e fica como está; no Revisar dá para substituir pela versão nova">Já na pasta</Badge>}
                  <Switch checked={on} onChange={(v) => ligar(t.id, v)} label={`Usar ${t.titulo}`} />
                </div>
                <p className="text-xs text-text-muted">{t.resumo}</p>
                <div className="mt-auto flex flex-wrap gap-1 pt-0.5">
                  {t.agentes.map((a) => <Chip key={a} icon={<Bot />}>{SUPPORT_AGENT_TITLES[a] ?? a}</Chip>)}
                  {t.precisa.map((x) => <Chip key={x} icon={x.startsWith('Python') ? <Terminal /> : <Package />} fraco>{x}</Chip>)}
                </div>
              </div>
            );
          })}
        </div>
        {comScripts && (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2.5 text-xs text-text-muted">
            <span className="flex items-center gap-2">
              <Terminal className="size-3.5 shrink-0" />
              {!python ? <span className="flex items-center gap-1.5"><Loader2 className="size-3 animate-spin" />Procurando o Python...</span>
                : python.ok ? (
                  <span>
                    Python {python.versao} encontrado (<span className="font-mono">{python.comando}</span>).
                    {python.comando === 'py' && <> Os guias usam <span className="font-mono">python</span>; nesta máquina os agentes trocam por <span className="font-mono">py -3</span>.</>}
                  </span>
                )
                : <span className="text-warning">Python 3 não encontrado nesta máquina: instale (python.org) para os scripts rodarem. O resto do time funciona sem ele.</span>}
            </span>
            {nivel && (
              <span className={cn('flex items-center gap-2', nivelBaixo && 'text-warning')}>
                <ShieldCheck className="size-3.5 shrink-0" />
                {nivelBaixo
                  ? <span>Nível atual: {PERMISSION_LABEL[nivel]}. Os scripts só rodam no nível Comandos: mude em Contas quando for usar.</span>
                  : <span>Nível atual: {PERMISSION_LABEL[nivel]}. Os agentes podem rodar os scripts.</span>}
              </span>
            )}
            <label className="flex items-center gap-2.5 border-t border-border pt-2">
              <span className="flex-1">
                <span className="block text-text-secondary">Pedir minha aprovação antes de cada script Python</span>
                <span className="block text-text-dim">Como o git push: o comando aparece no chat para aprovar. Vale para esta máquina (Contas &gt; Aprovação de comandos).</span>
              </span>
              <Switch checked={aprovarPython} onChange={setAprovarPython} label="Pedir aprovação antes de scripts Python" />
            </label>
          </div>
        )}
      </section>
      <ProductCatalog produtos={perfil.produtos} onChange={(produtos) => setPerfil((p) => ({ ...p, produtos }))} />
    </div>
  );
}

function Chip({ icon, fraco, children }: { icon: ReactNode; fraco?: boolean; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] [&_svg]:size-3',
      fraco ? 'bg-surface-hover text-text-dim' : 'bg-surface-hover text-text-secondary')}>
      {icon}{children}
    </span>
  );
}

/** Catálogo de produtos (equipes que atendem vários): um cartão por produto, aberto para editar. */
function ProductCatalog({ produtos, onChange }: { produtos: SupportProduct[]; onChange: (p: SupportProduct[]) => void }) {
  const [aberto, setAberto] = useState<number>();
  const mudar = (n: number, chave: keyof SupportProduct, valor: string) => onChange(produtos.map((x, i) => (i === n ? { ...x, [chave]: valor } : x)));
  const adicionar = () => {
    onChange([...produtos, { ...EMPTY_PRODUCT }]);
    setAberto(produtos.length);
  };
  const remover = (n: number) => {
    onChange(produtos.filter((_, i) => i !== n));
    setAberto(undefined);
  };
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-3 px-0.5">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm text-text-secondary"><Package className="size-3.5" />Catálogo de produtos <span className="text-text-dim">(opcional)</span></h3>
          <p className="text-xs text-text-muted">Para quem atende vários produtos: o agente acha o produto do chamado pelo nome que o cliente usa e olha os índices, o repositório e as dependências dele.</p>
        </div>
        <button type="button" onClick={adicionar}
          className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-border-strong px-2.5 text-xs text-text-secondary hover:bg-surface-hover hover:text-text">
          <Plus className="size-3.5" />Adicionar produto
        </button>
      </div>
      {produtos.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-xs text-text-dim">Nenhum produto: o time usa só o produto do perfil.</p>
      ) : (
        <div className="overflow-hidden rounded-md border border-border bg-surface">
          {produtos.map((x, n) => (
            <div key={n} className="border-b border-border last:border-b-0">
              <div className="flex min-h-10 items-center gap-2 px-3 py-1.5">
                <button type="button" onClick={() => setAberto(aberto === n ? undefined : n)} aria-expanded={aberto === n}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <ChevronDown className={cn('size-3.5 shrink-0 text-text-dim transition-transform', aberto !== n && '-rotate-90')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-text">{x.nome || 'Produto sem nome'}{x.codigo && <span className="ml-1.5 font-mono text-text-dim">{x.codigo}</span>}</span>
                    <span className="block truncate text-xs text-text-muted">{x.apelidos || 'sem apelidos'}</span>
                  </span>
                </button>
                <button type="button" onClick={() => remover(n)} title="Tirar do catálogo" aria-label={`Tirar ${x.nome || 'produto'} do catálogo`}
                  className="flex size-7 items-center justify-center rounded-md text-text-dim hover:bg-surface-hover hover:text-danger-text">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              {aberto === n && (
                <div className="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-border bg-canvas/40 px-3 py-3">
                  {PRODUCT_FIELDS.map((f) => (
                    <Field key={f.chave} label={f.rotulo} className={f.linhas ? 'col-span-2' : undefined}>
                      {f.linhas
                        ? <Textarea value={x[f.chave]} rows={3} spellCheck={false} placeholder={f.exemplo} onChange={(e) => mudar(n, f.chave, e.target.value)} className="resize-y" />
                        : <Input value={x[f.chave]} spellCheck={false} placeholder={f.exemplo} onChange={(e) => mudar(n, f.chave, e.target.value)} className={cn(f.mono && 'font-mono text-xs')} />}
                    </Field>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const TIPOS: { tipo: SupportTeamItem['tipo']; titulo: string; icon: ReactNode }[] = [
  { tipo: 'skill', titulo: 'Skills', icon: <BookOpen /> },
  { tipo: 'agente', titulo: 'Agentes', icon: <Bot /> },
  { tipo: 'workflow', titulo: 'Workflows', icon: <Workflow /> },
];

function StepReview({ plano, perfil, nome, substituir, setSubstituir }: {
  plano?: SupportTeamItem[];
  perfil: SupportProfile;
  nome: string;
  substituir: Set<string>;
  setSubstituir: (s: Set<string>) => void;
}) {
  // Sem o nome do produto não monta (o botão fica desligado): isso vai à parte, em vermelho; o resto são avisos.
  const lacunas = useMemo(() => profileGaps(perfil).filter((l) => perfil.produto.trim() || !l.includes('nome ao produto')), [perfil]);
  if (!plano) return <div className="flex h-40 items-center justify-center text-text-muted"><Loader2 className="size-4 animate-spin" /></div>;
  const novos = plano.filter((x) => x.estado === 'novo').length;
  const mantidos = plano.filter((x) => x.estado === 'existe' && !substituir.has(x.chave)).length;
  const atualizados = plano.filter((x) => x.estado === 'atualiza' && !substituir.has(x.chave)).length;
  const trocar = (chave: string, on: boolean) => {
    const s = new Set(substituir);
    if (on) s.add(chave);
    else s.delete(chave);
    setSubstituir(s);
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="px-0.5 text-sm text-text-muted">
        Em <span className="font-medium text-text">{nome}</span>, para o produto <span className="font-medium text-text">{perfil.produto || 'sem nome'}</span>:{' '}
        {novos} novo(s), {atualizados} atualizado(s), {substituir.size} substituído(s), {mantidos} mantido(s) como estão. Sem commit.
      </p>
      {!perfil.produto.trim() && (
        <p className="rounded-lg bg-danger/12 px-3 py-2 text-xs text-danger-text">Falta o nome do produto (passo Chamados e consultas): sem ele não dá para montar.</p>
      )}
      {lacunas.length > 0 && (
        <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-text-secondary">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <div><span className="font-medium text-text">Dá para montar assim; vale completar depois:</span>
            <ul className="mt-0.5 list-disc pl-4">{lacunas.map((l) => <li key={l}>{l}</li>)}</ul></div>
        </div>
      )}
      <div className="flex flex-col gap-3">
        {TIPOS.map((t) => {
          const itens = plano.filter((x) => x.tipo === t.tipo);
          return (
            <section key={t.tipo} className="flex flex-col gap-1.5">
              <h3 className="flex items-center gap-1.5 px-1 text-xs font-medium text-text-muted [&_svg]:size-3.5">{t.icon}{t.titulo} ({itens.length})</h3>
              <div className="overflow-hidden rounded-md border border-border bg-surface">
                {itens.map((x) => (
                  <div key={x.chave} className="flex min-h-10 items-center gap-2.5 border-b border-border px-3 py-1.5 last:border-b-0">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-xs text-text">
                        {x.nome}
                        {x.nome === SUPPORT_PROFILE_SKILL && <span className="ml-1.5 font-sans text-text-dim">perfil da equipe</span>}
                        {x.nota === 'Ferramenta da equipe' && <span className="ml-1.5 font-sans text-text-dim">ferramenta da equipe</span>}
                      </span>
                      <span className="block truncate text-xs text-text-muted" title={x.descricao}>{x.descricao}</span>
                      {x.estado === 'atualiza' && x.tipo === 'agente' && x.nota && <span className="block truncate text-xs text-warning">{x.nota}</span>}
                    </span>
                    {x.estado === 'novo' && <Badge tom="accent">Novo</Badge>}
                    {x.estado === 'atualiza' && (
                      <Badge tom="warning" title={x.tipo === 'agente' ? x.nota : 'Gerado de novo do perfil; a seção Notas da equipe fica como está'}>Atualiza</Badge>
                    )}
                    {(x.estado === 'existe' || (x.estado === 'atualiza' && x.tipo === 'agente')) && (
                      <label className="flex shrink-0 items-center gap-2 text-xs text-text-muted" title={`${x.arquivo}: substituir perde as edições feitas nele`}>
                        {substituir.has(x.chave) ? <span className="text-warning">Substituir</span> : 'Já existe'}
                        <Switch checked={substituir.has(x.chave)} onChange={(v) => trocar(x.chave, v)} label={`Substituir ${x.nome}`} />
                      </label>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <div className="flex gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2 text-xs text-text-muted">
        <GitPullRequest className="mt-0.5 size-3.5 shrink-0" />
        <span>
          <span className="font-mono text-text">chamado-ate-pr</span> e <span className="font-mono text-text">corrigir-e-abrir-pr</span> mexem no código:
          rode numa conversa de um projeto cuja pasta é o repositório do produto, com o nível <span className="text-text">Comandos</span> (Contas).
          O plano da correção, o push e o PR passam pela sua aprovação no chat.
        </span>
      </div>
    </div>
  );
}

function Badge({ tom, title, children }: { tom: 'accent' | 'warning'; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
      tom === 'accent' ? 'bg-accent/15 text-accent' : 'bg-warning/15 text-warning')}>
      {children}
    </span>
  );
}

function Done({ nome, gravados, perfil, onClose }: { nome: string; gravados: string[]; perfil: SupportProfile; onClose: () => void }) {
  const [ver, setVer] = useState(false);
  const passos = [
    `Abra o Navegador e entre${perfil.chamados ? ` em ${hostOf(perfil.chamados)}` : ' no sistema de chamados'}${perfil.kibana ? ` e em ${hostOf(perfil.kibana)}` : ''} com a sua conta.`,
    ...(perfil.kibana || perfil.grafana ? ['Em Navegador > Regras dos agentes, libere as consultas do Kibana e do Grafana (sugestões prontas para a aba aberta).'] : []),
    'Para analisar: numa conversa do projeto, escolha o workflow analise-de-chamado e cole o link do chamado.',
    'Para ir até o PR: numa conversa do projeto do código, com o nível Comandos, use chamado-ate-pr.',
    ...(knownTools(perfil.ferramentas).length
      ? [`Ferramentas da equipe (${knownTools(perfil.ferramentas).map((t) => t.titulo).join(', ')}): na aba Skills, cada uma diz o que precisa na máquina; os agentes usam sozinhos quando a etapa pede.`]
      : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success/10 px-3 py-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-text">Time montado em {nome}</p>
          <p className="text-xs text-text-muted">
            {gravados.length ? `${gravados.length} arquivo(s) gravado(s), sem commit. Revise nas abas Agentes, Skills e Workflows e use Enviar para a equipe receber.`
              : 'Nada mudou: o time já estava completo nesta pasta.'}
          </p>
          {gravados.length > 0 && (
            <button onClick={() => setVer(!ver)} className="mt-1 text-xs text-text-secondary underline-offset-2 hover:underline">{ver ? 'Esconder os arquivos' : 'Ver os arquivos'}</button>
          )}
          {ver && <pre className="selectable mt-1.5 max-h-40 overflow-auto rounded-md bg-black/20 px-2 py-1.5 font-mono text-[11px] text-text-muted">{gravados.join('\n')}</pre>}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 px-0.5 text-sm text-text-secondary"><Info className="size-3.5" />Próximos passos</span>
        <ol className="list-decimal space-y-1 pl-6 text-sm text-text-muted">{passos.map((p) => <li key={p}>{p}</li>)}</ol>
      </div>
      <div className="flex justify-end border-t border-border pt-3">
        <button onClick={onClose} className="h-8 rounded-full bg-light px-3.5 text-sm font-medium text-light-fg hover:bg-white">Fechar</button>
      </div>
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
