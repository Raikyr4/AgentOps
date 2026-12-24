import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AlertTriangle, Bot, Check, ChevronDown, FileText, Loader2, Lock, Search, ShieldAlert, Sparkles, Terminal, Upload } from 'lucide-react';
import type { Agent, Config, HubPublishPreview, HubStatus, HubTipo, Skill } from '../../../../shared/api';
import { HUB_LIMITES, HUB_PORTA_PADRAO, normalizeHubUrl } from '../../../../shared/hub';
import { cn, errMsg } from '@/lib/utils';
import { HUB_TXT, plural, useHub } from '@/lib/hub';
import { folderLabel, useFolders } from '@/lib/folders';
import { Dialog } from '../ui/dialog';
import { Button } from '../ui/button';
import { Field, Input, Textarea } from '../ui/input';
import { MenuContent, MenuItem, MenuLabel, MenuRoot, MenuTrigger } from '../ui/menu';
import { AgentFace } from '../ui/face';
import { Alert } from '../logs/LogsView';
import { ProductAvatar, SkillGlyph } from './parts';

// ---------- servidor do hub ----------

/** Endereço e token do servidor do hub nesta máquina. O token vai direto para o cofre e nunca volta para a tela. */
export function HubServerDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [atual, setAtual] = useState<HubStatus>();
  const [erro, setErro] = useState<string>();
  const [salvando, setSalvando] = useState(false);
  const mexeu = useRef(false);
  useEffect(() => {
    if (!open) return;
    let vivo = true;
    mexeu.current = false;
    setErro(undefined);
    setToken('');
    window.agentops.hubStatus()
      .then((s) => { if (!vivo) return; setAtual(s); if (!mexeu.current) setUrl(s.url); })
      .catch((e) => { if (vivo) setErro(errMsg(e)); });
    return () => { vivo = false; };
  }, [open]);
  const rodar = async (fn: () => Promise<HubStatus>) => {
    setSalvando(true);
    setErro(undefined);
    try {
      const s = await fn();
      setAtual(s);
      setToken('');
      onSaved();
      if (s.ok || !s.configurado) onOpenChange(false);
      else setErro(`O endereço foi salvo, mas o hub não respondeu como esperado. ${s.erro ?? ''}`);
    } catch (e) { setErro(errMsg(e)); } finally { setSalvando(false); }
  };
  const destino = normalizeHubUrl(url);
  const conectar = () => { if (destino && !salvando && !atual?.fixo) void rodar(() => window.agentops.hubSaveServer(url, token)); };
  const enter = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); conectar(); } };
  const mesmo = !!atual?.url && destino === atual.url;
  const aberto = !!destino && destino.startsWith('http://') && !/^http:\/\/(127\.|localhost|\[::1\])/i.test(destino);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Servidor do hub" description="O hub é um servidor do seu time onde se publicam, avaliam e instalam agentes e skills. É opcional: o resto do AgentOps funciona sem ele.">
      <div className="flex flex-col gap-4">
        <Field label="Endereço" hint={aberto ? 'Sem https, o token e os dados passam abertos pela rede: use só numa rede de confiança.' : 'O que a pessoa que cuida do hub passou para o time.'}>
          <Input value={url} onChange={(e) => { mexeu.current = true; setUrl(e.target.value); }} onKeyDown={enter} placeholder="https://hub.exemplo.com" spellCheck={false} autoFocus disabled={atual?.fixo} />
        </Field>
        <Field label="Token (se o servidor pedir)" hint={mesmo && atual?.temToken ? 'Já há um token guardado. Deixe vazio para manter.' : 'Fica cifrado neste computador. Trocar o endereço apaga o token anterior.'}>
          <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={enter} autoComplete="off" spellCheck={false} disabled={atual?.fixo} />
        </Field>
        {atual?.fixo && <Alert>O endereço vem da variável AGENTOPS_HUB_URL. Tire a variável para cadastrar outro por aqui.</Alert>}
        {atual && !atual.configurado && (
          <p className="rounded-lg border border-border bg-surface/60 px-3 py-2.5 text-xs text-text-muted">
            Seu time ainda não tem um hub? Na pasta do código do AgentOps, rode <code className="font-mono text-text">npm run hub</code> e
            use <code className="font-mono text-text">http://127.0.0.1:{HUB_PORTA_PADRAO}</code>. O README explica como deixar num servidor para os colegas.
          </p>
        )}
        {erro && <Alert>{erro}</Alert>}
        <div className="flex items-center justify-end gap-2">
          {atual?.configurado && !atual.fixo && (
            <Button variant="danger" className="mr-auto rounded-full" disabled={salvando} onClick={() => void rodar(() => window.agentops.hubForgetServer())}>Desconectar</Button>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="light" className="rounded-full" disabled={!destino || salvando || atual?.fixo} onClick={conectar}>
            {salvando && <Loader2 className="animate-spin" />} Conectar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------- nova pasta de produto ----------

export function HubNewProductDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const [nome, setNome] = useState('');
  const [descricao, setDescricao] = useState('');
  const [erro, setErro] = useState<string>();
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { if (open) { setNome(''); setDescricao(''); setErro(undefined); } }, [open]);
  const criar = async () => {
    setSalvando(true);
    setErro(undefined);
    try {
      const p = await window.agentops.hubCreateProduct(nome, descricao);
      onOpenChange(false);
      onCreated(p.id);
    } catch (e) { setErro(errMsg(e)); } finally { setSalvando(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Nova pasta de produto" description="Uma pasta no hub para os agentes e as skills de um produto que ainda não tem a sua. Todo o time passa a ver.">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <ProductAvatar id={nome || 'novo'} nome={nome || '?'} size={46} />
          <Field label="Nome do produto" className="flex-1">
            <Input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={HUB_LIMITES.produtoNome} placeholder="Ex.: Gestão de Pessoas" autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter' && nome.trim()) void criar(); }} />
          </Field>
        </div>
        <Field label="Descrição (opcional)">
          <Input value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={HUB_LIMITES.produtoDescricao} placeholder="Uma linha sobre o produto" />
        </Field>
        {erro && <Alert>{erro}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="light" className="rounded-full" disabled={!nome.trim() || salvando} onClick={() => void criar()}>{salvando && <Loader2 className="animate-spin" />} Criar pasta</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------- publicar ----------

/** Corta no limite do resumo, com reticências. */
function cut(l: string): string {
  return l.length > HUB_LIMITES.resumo ? `${l.slice(0, HUB_LIMITES.resumo - 3).trimEnd()}...` : l;
}

/** Primeira linha de texto (de 12 letras para cima), como sugestão de resumo. */
function firstLine(texto?: string): string {
  return cut(texto?.split('\n').map((x) => x.replace(/^#+\s*/, '').replace(/[*_`>]/g, '').trim()).find((x) => x.length > 12) ?? '');
}

/** O que dá para publicar das pastas desta máquina, do mesmo jeito para agentes e skills. */
interface Publicavel {
  arquivo: string;
  nome: string;
  rotulo: string;
  origem?: string;
  /** Sugestão de resumo para quem publica pela primeira vez. */
  resumo: string;
  avatar: (size: number) => ReactNode;
}

function publicaveis(config: Config | null, tipo: HubTipo): Publicavel[] {
  if (tipo === 'skill') {
    return (config?.skills ?? []).map((k: Skill) => ({
      arquivo: k.arquivo, nome: k.nome, rotulo: k.nome, origem: k.origem,
      resumo: k.descricao ? cut(k.descricao.replace(/\s+/g, ' ').trim()) : firstLine(k.conteudo),
      avatar: (size) => <SkillGlyph nome={k.nome} size={size} />,
    }));
  }
  return (config?.agents ?? []).map((a: Agent) => ({
    arquivo: a.arquivo, nome: a.nome, rotulo: a.titulo ?? a.nome, origem: a.origem, resumo: firstLine(a.instrucoes),
    avatar: (size) => <AgentFace name={a.nome} rosto={a.rosto} cor={a.cor} humor={a.humor} size={size} />,
  }));
}

const PUBLICAR_TXT: Record<HubTipo, { descricao: string; resumo: string; sobre: string; sobrePh: string; vazio: string }> = {
  agente: {
    descricao: 'O agente vai com as skills que usa. Quem instalar recebe os arquivos numa pasta própria; você continua dono das versões.',
    resumo: 'O que o agente faz, numa linha',
    sobre: 'Markdown. Quando usar, o que ele precisa na máquina, exemplos de pedido.',
    sobrePh: '## Quando usar\n...\n\n## Exemplo de pedido\n...',
    vazio: 'Nenhum agente nas suas pastas.',
  },
  skill: {
    descricao: 'A pasta da skill vai inteira: o SKILL.md e os arquivos de apoio. Quem instalar recebe os arquivos numa pasta própria; você continua dono das versões.',
    resumo: 'O que a skill ensina ao agente, numa linha',
    sobre: 'Markdown. Quando usar, o que ela precisa na máquina (Python, acessos), em que agentes funciona bem.',
    sobrePh: '## Quando usar\n...\n\n## O que precisa\n...',
    vazio: 'Nenhuma skill nas suas pastas.',
  },
};

export function HubPublishDialog({ open, onOpenChange, config, inicial, onPublished }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  config: Config | null;
  inicial?: { tipo?: HubTipo; arquivo?: string; produto?: string };
  onPublished: (id: string) => void;
}) {
  const hub = useHub();
  const { folders, projects } = useFolders();
  const [tipo, setTipo] = useState<HubTipo>(inicial?.tipo ?? 'agente');
  const [arquivo, setArquivo] = useState<string>();
  const [produto, setProduto] = useState<string>();
  const [prev, setPrev] = useState<HubPublishPreview | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [resumo, setResumo] = useState('');
  const [sobre, setSobre] = useState('');
  const [tags, setTags] = useState('');
  const [notas, setNotas] = useState('');
  const [erro, setErro] = useState<string>();
  const [publicando, setPublicando] = useState(false);
  const [busca, setBusca] = useState('');
  const pedido = useRef(0);
  const T = HUB_TXT[tipo];
  const P = PUBLICAR_TXT[tipo];
  const itens = useMemo(() => publicaveis(config, tipo), [config, tipo]);
  const item = itens.find((a) => a.arquivo === arquivo);

  const limpar = () => { setPrev(null); setErro(undefined); setResumo(''); setSobre(''); setTags(''); setNotas(''); setBusca(''); };
  useEffect(() => {
    if (!open) return;
    setTipo(inicial?.tipo ?? 'agente');
    setArquivo(inicial?.arquivo);
    setProduto(inicial?.produto);
    limpar();
  }, [open, inicial?.tipo, inicial?.arquivo, inicial?.produto]);

  useEffect(() => {
    if (!open || !arquivo || !produto) { setPrev(null); return; }
    const n = ++pedido.current;
    setCarregando(true);
    setErro(undefined);
    window.agentops.hubPublishPreview(tipo, arquivo, produto).then((p) => {
      if (n !== pedido.current) return;
      setPrev(p);
      // Versão nova: começa do que já está no hub; item novo: da primeira linha (ou da descrição da skill).
      setResumo((r) => r || p.existente?.resumo || itens.find((a) => a.arquivo === arquivo)?.resumo || '');
      setSobre((s) => s || p.existente?.sobre || '');
      setTags((t) => t || p.existente?.tags.join(', ') || '');
    }, (e) => n === pedido.current && setErro(errMsg(e))).finally(() => n === pedido.current && setCarregando(false));
  }, [open, tipo, arquivo, produto]); // eslint-disable-line react-hooks/exhaustive-deps

  const tomado = !!prev?.existente && !prev.existente.meu;
  const pode = !!prev && !prev.bloqueios.length && !tomado && !!resumo.trim() && !publicando;
  const publicar = async () => {
    if (!arquivo || !produto) return;
    setPublicando(true);
    setErro(undefined);
    try {
      const r = await window.agentops.hubPublish(tipo, arquivo, {
        produto, resumo: resumo.trim(), sobre: sobre.trim(), notas: notas.trim(),
        tags: tags.split(/[,;\n]/).map((t) => t.trim().replace(/^#/, '')).filter(Boolean),
      });
      onOpenChange(false);
      onPublished(r.id);
    } catch (e) { setErro(errMsg(e)); } finally { setPublicando(false); }
  };

  const grupos = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const m = new Map<string, Publicavel[]>();
    for (const a of itens) {
      if (q && ![a.nome, a.rotulo].some((x) => x.toLowerCase().includes(q))) continue;
      const g = folderLabel(folders, projects, a.origem);
      m.set(g, [...(m.get(g) ?? []), a]);
    }
    return [...m];
  }, [itens, busca, folders, projects]);
  const produtoSel = hub.produtos.find((p) => p.id === produto);
  const versaoNova = prev?.existente?.meu ? prev.existente.versao + 1 : 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Publicar no hub" description={P.descricao} className="w-[min(820px,calc(100vw-32px))]">
      <div className="grid grid-cols-[1fr_280px] gap-5">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex h-8 items-center self-start rounded-full bg-surface p-0.5" role="tablist">
            {(['agente', 'skill'] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tipo === t} onClick={() => { if (t !== tipo) { setTipo(t); setArquivo(undefined); limpar(); } }}
                className={cn('flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors [&_svg]:size-3.5',
                  tipo === t ? 'bg-surface-hover text-text shadow-sm' : 'text-text-muted hover:text-text')}>
                {t === 'skill' ? <Sparkles /> : <Bot />}{HUB_TXT[t].Um}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={T.Um}>
              <MenuRoot>
                <MenuTrigger asChild>
                  <button className="flex h-[38px] w-full items-center gap-2 rounded-md border border-border-strong bg-black/10 px-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-border-strong">
                    {item?.avatar(24)}
                    <span className={cn('min-w-0 flex-1 truncate text-md', !item && 'text-text-dim')}>{item ? item.rotulo : `Escolher ${T.um}...`}</span>
                    <ChevronDown className="size-4 shrink-0 text-text-muted" />
                  </button>
                </MenuTrigger>
                <MenuContent className="w-[320px]">
                  <div className="mb-1 flex h-8 items-center gap-2 rounded-[10px] bg-black/20 px-2" onKeyDown={(e) => e.stopPropagation()}>
                    <Search className="size-3.5 text-text-muted" />
                    <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={`Buscar ${T.um}`} className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-text-dim" />
                  </div>
                  {!grupos.length && <p className="px-2 py-3 text-xs text-text-muted">{busca.trim() ? 'Nada com esse nome.' : P.vazio}</p>}
                  {grupos.map(([g, lista]) => (
                    <div key={g}>
                      <MenuLabel>{g}</MenuLabel>
                      {lista.map((a) => (
                        <MenuItem key={a.arquivo} large checked={a.arquivo === arquivo} onSelect={() => { setArquivo(a.arquivo); setResumo(''); setSobre(''); setTags(''); }}
                          icon={a.avatar(24)}>
                          {a.rotulo}
                        </MenuItem>
                      ))}
                    </div>
                  ))}
                </MenuContent>
              </MenuRoot>
            </Field>
            <Field label="Pasta do produto">
              <MenuRoot>
                <MenuTrigger asChild>
                  <button className="flex h-[38px] w-full items-center gap-2 rounded-md border border-border-strong bg-black/10 px-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-border-strong">
                    {produtoSel && <ProductAvatar id={produtoSel.id} nome={produtoSel.nome} size={22} />}
                    <span className={cn('min-w-0 flex-1 truncate text-md', !produtoSel && 'text-text-dim')}>{produtoSel?.nome ?? 'Escolher pasta...'}</span>
                    <ChevronDown className="size-4 shrink-0 text-text-muted" />
                  </button>
                </MenuTrigger>
                <MenuContent className="w-[var(--radix-dropdown-menu-trigger-width)]">
                  {hub.produtos.map((p) => (
                    <MenuItem key={p.id} checked={p.id === produto} hint={p.por[tipo].itens ? String(p.por[tipo].itens) : undefined} onSelect={() => setProduto(p.id)}
                      icon={<ProductAvatar id={p.id} nome={p.nome} size={20} />}>{p.nome}</MenuItem>
                  ))}
                </MenuContent>
              </MenuRoot>
            </Field>
          </div>

          {prev && (
            tomado ? (
              <Alert>Já existe "{prev.meta.nome}" em {produtoSel?.nome}, publicad{tipo === 'skill' ? 'a' : 'o'} por {prev.existente!.autorNome}. Renomeie {T.oItem} ou escolha outra pasta.</Alert>
            ) : prev.existente ? (
              <div className="flex items-center gap-2 rounded-lg bg-accent/10 px-3 py-2 text-sm text-accent-text"><Upload className="size-4 shrink-0" /> Versão nova: v{versaoNova} (no hub está a v{prev.existente.versao})</div>
            ) : (
              <div className="flex items-center gap-2 rounded-lg bg-success/10 px-3 py-2 text-sm text-success"><Check className="size-4 shrink-0" /> {tipo === 'skill' ? 'Nova' : 'Novo'} no hub: chega como v1 em {produtoSel?.nome}</div>
            )
          )}

          <Field label="Resumo" hint={`${resumo.length}/${HUB_LIMITES.resumo} · aparece no card da vitrine`}>
            <Input value={resumo} onChange={(e) => setResumo(e.target.value.slice(0, HUB_LIMITES.resumo))} placeholder={P.resumo} />
          </Field>
          <Field label="Sobre (opcional)" hint={P.sobre}>
            <Textarea value={sobre} onChange={(e) => setSobre(e.target.value.slice(0, HUB_LIMITES.sobre))} rows={5} placeholder={P.sobrePh} className="font-mono text-[13px]" />
          </Field>
          <div className={cn('grid gap-3', prev?.existente?.meu ? 'grid-cols-2' : 'grid-cols-1')}>
            <Field label="Tags" hint="Separadas por vírgula (até 8).">
              <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="suporte, sql, revisão" />
            </Field>
            {prev?.existente?.meu && (
              <Field label={`O que mudou na v${versaoNova}`}>
                <Input value={notas} onChange={(e) => setNotas(e.target.value.slice(0, HUB_LIMITES.notas))} placeholder={tipo === 'skill' ? 'Ex.: modelo novo de parecer' : 'Ex.: lê também os anexos do chamado'} />
              </Field>
            )}
          </div>
          {erro && <Alert>{erro}</Alert>}
        </div>

        <aside className="flex min-w-0 flex-col gap-3 rounded-[14px] border border-border bg-surface p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-text-muted"><Lock className="size-3.5" /> O que vai no pacote</p>
          {!arquivo || !produto ? <p className="text-xs text-text-dim">Escolha {T.oItem} e a pasta do produto.</p> : carregando && !prev ? (
            <div className="flex justify-center py-6"><Loader2 className="size-4 animate-spin text-text-muted" /></div>
          ) : prev && (
            <>
              <div className="flex max-h-[220px] flex-col gap-0.5 overflow-y-auto">
                {prev.arquivos.map((f) => (
                  <div key={f.caminho} className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px]" title={f.caminho}>
                    {f.script ? <Terminal className="size-3 shrink-0 text-warning" /> : <FileText className="size-3 shrink-0 text-text-dim" />}
                    <span className="min-w-0 flex-1 truncate font-mono text-text-secondary">{f.caminho}</span>
                    <span className="shrink-0 tabular-nums text-text-dim">{f.bytes < 1024 ? `${f.bytes} B` : `${Math.round(f.bytes / 1024)} KB`}</span>
                  </div>
                ))}
              </div>
              <p className="border-t border-border pt-2 text-[11px] text-text-muted">{plural(prev.arquivos.length, 'arquivo', 'arquivos')} · {(prev.bytes / 1024).toFixed(1).replace('.', ',')} KB</p>
              {prev.bloqueios.map((b) => (
                <div key={b} className="flex items-start gap-1.5 rounded-md bg-danger/12 px-2 py-1.5 text-[11px] leading-4 text-danger-text"><ShieldAlert className="mt-px size-3.5 shrink-0" /><span className="selectable">{b}</span></div>
              ))}
              {prev.avisos.slice(0, 6).map((a) => (
                <div key={a} className="flex items-start gap-1.5 rounded-md bg-warning/10 px-2 py-1.5 text-[11px] leading-4 text-warning"><AlertTriangle className="mt-px size-3.5 shrink-0" /><span className="selectable">{a}</span></div>
              ))}
              {item && <p className="text-[11px] text-text-dim">De {folderLabel(folders, projects, item.origem)}. Nada de contas, tokens ou dados pessoais: o AgentOps confere antes de enviar.</p>}
            </>
          )}
        </aside>
      </div>
      <div className="mt-5 flex items-center justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
        <Button variant="light" className="rounded-full" disabled={!pode} onClick={() => void publicar()}>
          {publicando ? <Loader2 className="animate-spin" /> : <Upload />} {prev?.existente?.meu ? `Publicar v${versaoNova}` : 'Publicar'}
        </Button>
      </div>
    </Dialog>
  );
}
