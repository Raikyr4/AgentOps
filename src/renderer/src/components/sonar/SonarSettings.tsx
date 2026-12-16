import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, CircleAlert, CircleCheck, Folder, Gauge, KeyRound, Link2, Loader2, Search, Sparkles, X } from 'lucide-react';
import type { SonarConfig, SonarProjectLink, SonarRemoteProject, SonarTestResult } from '../../../../shared/api';
import { DEFAULT_SONAR_CONFIG } from '../../../../shared/sonar';
import { cn, errMsg } from '@/lib/utils';
import { samePath, useFolders } from '@/lib/folders';
import { Field, Input } from '../ui/input';
import { Section, Switch } from '../ui/settings';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from '../ui/menu';
import { FormShell } from '../FormShell';

/** Fim do caminho, para caber na linha. */
const curto = (p: string) => p.replace(/\\/g, '/').split('/').filter(Boolean).slice(-2).join('/');

const INTERVALOS = [
  { h: 0, rotulo: 'Só manual' },
  { h: 1, rotulo: '1 h' },
  { h: 6, rotulo: '6 h' },
  { h: 12, rotulo: '12 h' },
  { h: 24, rotulo: '24 h' },
];

export function SonarSettings({ onSaved }: { onSaved: () => void }) {
  const { projects } = useFolders();
  const [inicial, setInicial] = useState<SonarConfig | null>(null);
  const [cfg, setCfg] = useState<SonarConfig>(DEFAULT_SONAR_CONFIG);
  const [temToken, setTemToken] = useState(false);
  /** undefined: manter o guardado; '': apagar. */
  const [token, setToken] = useState<string | undefined>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [teste, setTeste] = useState<{ ok?: SonarTestResult; erro?: string; rodando?: boolean }>({});
  const [remotos, setRemotos] = useState<{ lista?: SonarRemoteProject[]; erro?: string; rodando?: boolean }>({});
  const [busca, setBusca] = useState('');

  useEffect(() => {
    void window.agentops.sonarConfig().then((r) => { setInicial(r.config); setCfg(r.config); setTemToken(r.temToken); }).catch((e) => setError(errMsg(e)));
  }, []);

  const set = <K extends keyof SonarConfig>(k: K, v: SonarConfig[K]) => { setCfg((c) => ({ ...c, [k]: v })); setSaved(false); };
  const dirty = useMemo(() => !!inicial && (JSON.stringify(cfg) !== JSON.stringify(inicial) || token !== undefined), [cfg, inicial, token]);
  const escolhidos = new Map(cfg.projetos.map((p) => [p.chave, p]));

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      const r = await window.agentops.saveSonarConfig(cfg, token);
      setInicial(r.config);
      setCfg(r.config);
      setTemToken(r.temToken);
      setToken(undefined);
      setSaved(true);
      onSaved();
      // projeto novo na lista: já busca a análise
      if (r.temToken && r.config.projetos.length) void window.agentops.syncSonar().catch(() => undefined);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const testar = async () => {
    setTeste({ rodando: true });
    try { setTeste({ ok: await window.agentops.testSonar(cfg, token) }); } catch (e) { setTeste({ erro: errMsg(e) }); }
  };

  const buscar = async () => {
    setRemotos({ rodando: true });
    try { setRemotos({ lista: await window.agentops.sonarRemoteProjects(cfg, token) }); } catch (e) { setRemotos({ erro: errMsg(e) }); }
  };

  const alternar = (p: SonarRemoteProject | SonarProjectLink) => {
    if (escolhidos.has(p.chave)) set('projetos', cfg.projetos.filter((x) => x.chave !== p.chave));
    else set('projetos', [...cfg.projetos, { chave: p.chave, nome: p.nome, ...('sugestao' in p && p.sugestao ? { pasta: p.sugestao } : 'pasta' in p && p.pasta ? { pasta: p.pasta } : {}) }]);
  };
  const setPasta = (chave: string, pasta?: string) => set('projetos', cfg.projetos.map((p) => (p.chave === chave ? { chave: p.chave, nome: p.nome, ...(pasta ? { pasta } : {}) } : p)));
  const ligarSugeridos = () => {
    const novos = (remotos.lista ?? []).filter((r) => r.sugestao && !escolhidos.has(r.chave)).map((r) => ({ chave: r.chave, nome: r.nome, pasta: r.sugestao }));
    if (novos.length) set('projetos', [...cfg.projetos, ...novos]);
  };

  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase();
    const todos: (SonarRemoteProject | SonarProjectLink)[] = [...cfg.projetos, ...(remotos.lista ?? []).filter((r) => !escolhidos.has(r.chave))];
    return (t ? todos.filter((p) => `${p.nome} ${p.chave}`.toLowerCase().includes(t)) : todos).slice(0, 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.projetos, remotos.lista, busca]);
  const sugeridos = (remotos.lista ?? []).filter((r) => r.sugestao && !escolhidos.has(r.chave)).length;

  if (!inicial && !error) return <div className="flex h-full items-center justify-center"><Loader2 className="size-5 animate-spin text-text-muted" /></div>;

  return (
    <FormShell icon={<Gauge className="size-3.5 text-text-muted" />} title="SonarQube" sub="conexão e projetos" error={error} dirty={dirty} saving={saving} saved={saved}
      canSave={!!cfg.url.trim()} onSave={() => void save()}>
      <p className="-mt-2 text-sm text-text-muted">
        O AgentOps lê a última análise de cada projeto (quality gate, medidas, apontamentos, hotspots e cobertura por arquivo) e guarda uma cópia nesta máquina.
        Nada é escrito no SonarQube. O token vai para o cofre do sistema e nunca chega aos agentes.
      </p>

      <Section title="Conexão">
        <Field label="Endereço" hint="O endereço que você abre no navegador. Para o SonarCloud: https://sonarcloud.io.">
          <Input value={cfg.url} onChange={(e) => set('url', e.target.value)} placeholder="https://sonar.suaempresa.com" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Token de usuário" hint="Minha conta > Segurança > Gerar token (tipo usuário). Basta permissão de navegar.">
            <div className="relative">
              <Input type="password" value={token ?? ''} autoComplete="new-password" onChange={(e) => { setToken(e.target.value); setSaved(false); }}
                placeholder={temToken && token === undefined ? 'guardado no cofre' : 'squ_...'} className="pr-9" />
              {temToken && token === undefined && (
                <button onClick={() => { setToken(''); setSaved(false); }} title="Apagar o token guardado"
                  className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-danger-text"><X className="size-3.5" /></button>
              )}
            </div>
          </Field>
          <Field label="Organização" hint="Só no SonarCloud.">
            <Input value={cfg.organizacao ?? ''} onChange={(e) => set('organizacao', e.target.value || undefined)} placeholder="minha-org" />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => void testar()} disabled={!cfg.url.trim() || teste.rodando}
            className="flex h-8 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover disabled:opacity-40">
            {teste.rodando ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />} Testar conexão
          </button>
          {teste.erro && <span className="flex items-center gap-1.5 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{teste.erro}</span>}
          {teste.ok && <span className="flex items-center gap-1.5 text-xs text-success"><CircleCheck className="size-3.5" />{teste.ok.usuario} · SonarQube {teste.ok.versao} · {teste.ok.projetos.toLocaleString('pt-BR')} projetos visíveis</span>}
        </div>
      </Section>

      <Section title="Projetos" action={<span className="text-xs text-text-dim">{cfg.projetos.length} escolhido(s)</span>}>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => void buscar()} disabled={!cfg.url.trim() || remotos.rodando}
            className="flex h-8 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover disabled:opacity-40">
            {remotos.rodando ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />} Buscar projetos no SonarQube
          </button>
          {sugeridos > 0 && (
            <button onClick={ligarSugeridos} className="flex h-8 items-center gap-1.5 rounded-full bg-accent/15 px-3 text-xs font-medium text-accent-text hover:bg-accent/25">
              <Sparkles className="size-3.5" /> Ligar {sugeridos} sugerido(s) às pastas
            </button>
          )}
          {remotos.erro && <span className="flex items-center gap-1.5 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{remotos.erro}</span>}
        </div>
        {(cfg.projetos.length > 0 || remotos.lista) && (
          <>
            {(remotos.lista?.length ?? 0) > 8 && (
              <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Filtrar por nome ou chave" />
            )}
            <div className="overflow-hidden rounded-lg border border-border">
              {lista.map((p) => {
                const ligado = escolhidos.get(p.chave);
                const sugestao = 'sugestao' in p ? p.sugestao : undefined;
                return (
                  <div key={p.chave} className={cn('flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0', ligado && 'bg-accent/[0.04]')}>
                    <Switch checked={!!ligado} onChange={() => alternar(p)} label={`Usar ${p.nome}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{p.nome}</span>
                      <span className="block truncate font-mono text-[11px] text-text-dim">{p.chave}</span>
                    </span>
                    {ligado ? (
                      <MenuRoot>
                        <MenuTrigger asChild>
                          <button className={cn('flex h-7 max-w-[260px] items-center gap-1.5 rounded-md border px-2 text-xs',
                            ligado.pasta ? 'border-border-strong text-text' : 'border-dashed border-warning/50 text-warning')}>
                            {ligado.pasta ? <Folder className="size-3.5 shrink-0 text-text-muted" /> : <Link2 className="size-3.5 shrink-0" />}
                            <span className="truncate">{ligado.pasta ? (projects.find((x) => samePath(x.pasta, ligado.pasta))?.nome ?? curto(ligado.pasta)) : 'Ligar a uma pasta'}</span>
                            <ChevronDown className="size-3 shrink-0" />
                          </button>
                        </MenuTrigger>
                        <MenuContent align="end" className="w-[320px]">
                          {projects.map((pr) => <MenuItem key={pr.id} checked={ligado.pasta === pr.pasta} hint={curto(pr.pasta)} onSelect={() => setPasta(p.chave, pr.pasta)}>{pr.nome}</MenuItem>)}
                          {!projects.length && <p className="px-2 py-1.5 text-xs text-text-muted">Adicione o projeto do código na aba Projetos.</p>}
                          {ligado.pasta && <MenuItem onSelect={() => setPasta(p.chave)}>Sem pasta</MenuItem>}
                        </MenuContent>
                      </MenuRoot>
                    ) : sugestao ? (
                      <span className="flex items-center gap-1 text-[11px] text-text-dim"><Sparkles className="size-3 text-accent-text" />{projects.find((x) => samePath(x.pasta, sugestao))?.nome ?? curto(sugestao)}</span>
                    ) : null}
                  </div>
                );
              })}
              {!lista.length && <p className="px-3 py-4 text-center text-xs text-text-muted">Nada encontrado.</p>}
            </div>
          </>
        )}
        <p className="px-1 text-xs text-text-dim">
          A pasta liga o projeto do Sonar ao código: um agente com <code className="font-mono">sonar: sim</code> rodando nessa pasta recebe os apontamentos deste projeto.
          A sugestão vem do <code className="font-mono">sonar.projectKey</code> do sonar-project.properties, do nome da pasta ou do repositório.
        </p>
      </Section>

      <Section title="Sincronização">
        <div className="flex items-center gap-2 text-sm text-text-muted">
          A cada
          <span className="flex rounded-full border border-border-strong p-0.5">
            {INTERVALOS.map((i) => (
              <button key={i.h} onClick={() => set('intervaloHoras', i.h)} className={cn('rounded-full px-2.5 py-0.5 text-xs', cfg.intervaloHoras === i.h ? 'bg-surface-hover text-text' : 'hover:text-text')}>{i.rotulo}</button>
            ))}
          </span>
        </div>
        <p className="px-1 text-xs text-text-dim">Só com o app aberto. Projeto cuja análise não mudou não é baixado de novo, então sincronizar sempre é barato.</p>
      </Section>
    </FormShell>
  );
}
