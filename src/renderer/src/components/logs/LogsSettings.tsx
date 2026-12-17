import { useEffect, useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, Database, Filter, KeyRound, Loader2, Plus, ScanSearch, Trash2, Wand2, X } from 'lucide-react';
import type { FieldMap, LogsConfig, LogsTestResult, LogSource, NoiseRule } from '../../../../shared/api';
import type { RetentionPreview } from '../../../../shared/logs';
import { DEFAULT_LOGS_CONFIG } from '../../../../shared/logs';
import { cn, errMsg } from '@/lib/utils';
import { Field, Input, Textarea } from '../ui/input';
import { Group, Row, Section, Switch } from '../ui/settings';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from '../ui/menu';
import { FormShell } from '../FormShell';
import { RetentionConfirm, RetentionSection, retentionNeedsConfirm } from './Retention';

const CAMPOS: { chave: keyof FieldMap; rotulo: string; dica: string; obrigatorio?: boolean }[] = [
  { chave: 'timestamp', rotulo: 'Data e hora', dica: '@timestamp', obrigatorio: true },
  { chave: 'mensagem', rotulo: 'Mensagem', dica: 'message', obrigatorio: true },
  { chave: 'stack', rotulo: 'Stack trace', dica: 'error.stack_trace' },
  { chave: 'nivel', rotulo: 'Nível', dica: 'log.level' },
  { chave: 'ambiente', rotulo: 'Ambiente / cliente', dica: 'service.environment' },
  { chave: 'host', rotulo: 'Servidor', dica: 'host.name' },
  { chave: 'versao', rotulo: 'Versão', dica: 'service.version' },
  { chave: 'tenant', rotulo: 'Tenant / empresa', dica: 'labels.tenant' },
  { chave: 'processo', rotulo: 'Processo / serviço', dica: 'service.name' },
  { chave: 'cliente', rotulo: 'Nome do cliente', dica: 'organization.name (aceita "123 - Nome")' },
];

const INTERVALOS = [
  { min: 0, rotulo: 'Só manual' },
  { min: 15, rotulo: 'A cada 15 min' },
  { min: 30, rotulo: 'A cada 30 min' },
  { min: 60, rotulo: 'A cada 1 h' },
  { min: 180, rotulo: 'A cada 3 h' },
  { min: 720, rotulo: 'A cada 12 h' },
];

const novaFonte = (): LogSource => ({ id: '', nome: '', indice: '', ativo: true });
const lista = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

export function LogsSettings({ onSaved }: { onSaved: () => void }) {
  const [inicial, setInicial] = useState<LogsConfig | null>(null);
  const [cfg, setCfg] = useState<LogsConfig>(DEFAULT_LOGS_CONFIG);
  const [temSenha, setTemSenha] = useState(false);
  /** undefined: manter a guardada; '': apagar. */
  const [senha, setSenha] = useState<string | undefined>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [teste, setTeste] = useState<{ ok?: LogsTestResult; erro?: string; rodando?: boolean }>({});
  const [descobrir, setDescobrir] = useState<{ rodando?: boolean; erro?: string; campos?: { caminho: string; exemplo: string }[] }>({});
  const [avancado, setAvancado] = useState(false);
  const [regra, setRegra] = useState<NoiseRule>({ id: '', motivo: '' });
  // Retenção menor que a salva (ou limpeza automática ligada agora): mostra o que vai sumir antes de salvar.
  const [confirmarRetencao, setConfirmarRetencao] = useState<{ preview?: RetentionPreview } | null>(null);

  useEffect(() => {
    void window.agentops.logsConfig().then((r) => {
      setInicial(r.config);
      setCfg(r.config.fontes.length ? r.config : { ...r.config, fontes: [novaFonte()] });
      setTemSenha(r.temSenha);
    }).catch((e) => setError(errMsg(e)));
  }, []);

  const set = <K extends keyof LogsConfig>(k: K, v: LogsConfig[K]) => { setCfg((c) => ({ ...c, [k]: v })); setSaved(false); };
  const setCampo = (k: keyof FieldMap, v: string) => set('campos', { ...cfg.campos, [k]: v });
  const setFonte = (i: number, patch: Partial<LogSource>) => set('fontes', cfg.fontes.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const fontesValidas = cfg.fontes.filter((f) => f.indice.trim());
  const limpo = (c: LogsConfig): LogsConfig => ({ ...c, fontes: c.fontes.filter((f) => f.indice.trim()) });

  const dirty = useMemo(() => !!inicial && (JSON.stringify(limpo(cfg)) !== JSON.stringify(inicial) || senha !== undefined), [cfg, inicial, senha]);

  const save = async (confirmado = false) => {
    setSaving(true);
    setError(undefined);
    try {
      if (!confirmado && retentionNeedsConfirm(inicial?.retencao, cfg.retencao)) {
        const preview = await window.agentops.logsRetentionPreview(cfg.retencao.dias);
        // Só pergunta se algo guardado de fato some; sem nada antes do corte, salva direto.
        if (preview.linhas || preview.amostras) {
          setConfirmarRetencao({ preview });
          return;
        }
      }
      setConfirmarRetencao(null);
      const r = await window.agentops.saveLogsConfig(limpo(cfg), senha);
      setInicial(r.config);
      setCfg(r.config.fontes.length ? r.config : { ...r.config, fontes: [novaFonte()] });
      setTemSenha(r.temSenha);
      setSenha(undefined);
      setSaved(true);
      // Confirmado o corte, a limpeza roda já (em lotes), para o que a confirmação mostrou sumir agora.
      if (confirmado) void window.agentops.logsCleanupNow().catch((e) => setError(errMsg(e)));
      onSaved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const testar = async () => {
    setTeste({ rodando: true });
    try {
      setTeste({ ok: await window.agentops.testLogs(limpo(cfg), senha) });
    } catch (e) {
      setTeste({ erro: errMsg(e) });
    }
  };

  const detectar = async () => {
    const fonte = fontesValidas[0];
    if (!fonte) return setDescobrir({ erro: 'Informe o índice de uma fonte primeiro.' });
    setDescobrir({ rodando: true });
    try {
      const r = await window.agentops.detectLogFields(limpo(cfg), senha, fonte.id);
      setDescobrir({ campos: r.campos });
      // A sugestão só preenche o que achou: o que já estava certo fica.
      const campos = { ...cfg.campos };
      for (const k of Object.keys(r.sugestao) as (keyof FieldMap)[]) if (r.sugestao[k]) campos[k] = r.sugestao[k];
      set('campos', campos);
    } catch (e) {
      setDescobrir({ erro: errMsg(e) });
    }
  };

  const addRegra = () => {
    if (!regra.motivo.trim() || (!regra.tipo?.trim() && !regra.mensagem?.trim())) return;
    set('ruido', [...cfg.ruido, { id: `regra-${Date.now().toString(36)}`, motivo: regra.motivo.trim(), ...(regra.tipo?.trim() ? { tipo: regra.tipo.trim() } : {}), ...(regra.mensagem?.trim() ? { mensagem: regra.mensagem.trim() } : {}) }]);
    setRegra({ id: '', motivo: '' });
  };

  const canSave = !!cfg.url.trim() && fontesValidas.length > 0 && !!cfg.campos.timestamp.trim() && !!cfg.campos.mensagem.trim();
  // soma das fontes no último teste: quanto o filtro corta
  const medida = useMemo(() => {
    const ok = teste.ok?.fontes.filter((f) => f.ok) ?? [];
    if (!ok.length) return undefined;
    const com = ok.reduce((s, f) => s + (f.erros24h ?? 0), 0);
    const temSem = ok.some((f) => f.semFiltro24h !== undefined);
    return { com, sem: temSem ? ok.reduce((s, f) => s + (f.semFiltro24h ?? f.erros24h ?? 0), 0) : undefined };
  }, [teste.ok]);

  if (!inicial && !error) return <div className="flex h-full items-center justify-center"><Loader2 className="size-5 animate-spin text-text-muted" /></div>;

  return (
    <FormShell
      icon={<Database className="size-3.5 text-text-muted" />}
      title="Kibana"
      sub="conexão e análise"
      error={error}
      dirty={dirty}
      saving={saving}
      saved={saved}
      canSave={canSave}
      onSave={() => void save()}
    >
      <p className="-mt-2 text-sm text-text-muted">
        O AgentOps lê os erros dos seus logs, agrupa as ocorrências do mesmo bug e aponta o que é novo, o que voltou numa versão e o que está espalhando.
        Tudo fica nesta máquina: a senha vai para o cofre do sistema e os dados pessoais das mensagens são mascarados.
      </p>

      <Section title="Conexão">
        <div className="flex h-9 items-center self-start rounded-full border border-border-strong p-0.5">
          {(['kibana', 'elasticsearch'] as const).map((t) => (
            <button key={t} onClick={() => set('tipo', t)} className={cn('h-full rounded-full px-3 text-xs transition-colors', cfg.tipo === t ? 'bg-surface-hover text-text' : 'text-text-muted hover:text-text')}>
              {t === 'kibana' ? 'Kibana' : 'Elasticsearch direto'}
            </button>
          ))}
        </div>
        <Field label="Endereço" hint={cfg.tipo === 'kibana' ? 'O endereço que você abre no navegador, sem o /app/... do fim.' : 'A URL da API do cluster (porta 9200 ou o endpoint da nuvem).'}>
          <Input value={cfg.url} onChange={(e) => set('url', e.target.value)} placeholder={cfg.tipo === 'kibana' ? 'https://kibana.suaempresa.com' : 'https://elastic.suaempresa.com:9200'} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Usuário" hint="Vazio com senha: a senha vale como chave de API.">
            <Input value={cfg.usuario} onChange={(e) => set('usuario', e.target.value)} placeholder="seu.usuario" autoComplete="off" />
          </Field>
          <Field label="Senha ou chave de API">
            <div className="relative">
              <Input type="password" value={senha ?? ''} autoComplete="new-password"
                onChange={(e) => { setSenha(e.target.value); setSaved(false); }}
                placeholder={temSenha && senha === undefined ? 'guardada no cofre' : ''} className="pr-9" />
              {temSenha && senha === undefined && (
                <button onClick={() => { setSenha(''); setSaved(false); }} title="Apagar a senha guardada"
                  className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-danger-text">
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => void testar()} disabled={!cfg.url.trim() || teste.rodando}
            className="flex h-8 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover disabled:opacity-40">
            {teste.rodando ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />} Testar conexão
          </button>
          {teste.erro && <span className="flex items-center gap-1.5 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{teste.erro}</span>}
          {teste.ok && <span className="flex items-center gap-1.5 text-xs text-success"><CircleCheck className="size-3.5" />Conectado como {teste.ok.usuario}</span>}
        </div>
        {teste.ok && teste.ok.fontes.length > 0 && (
          <Group>
            {teste.ok.fontes.map((f) => (
              <Row key={f.fonte} icon={f.ok ? <CircleCheck className="text-success" /> : <CircleAlert className="text-danger-text" />} label={f.fonte} chevron={false}
                sub={f.ok ? (f.semFiltro24h !== undefined ? `sem o filtro: ${f.semFiltro24h.toLocaleString('pt-BR')}` : undefined) : f.erro}
                value={f.ok ? `${(f.erros24h ?? 0).toLocaleString('pt-BR')} erros nas últimas 24 h` : undefined} />
            ))}
          </Group>
        )}
      </Section>

      <Section title="Fontes de logs" action={
        <button onClick={() => set('fontes', [...cfg.fontes, novaFonte()])} className="flex items-center gap-1 text-xs text-text-muted hover:text-text"><Plus className="size-3.5" />Fonte</button>
      }>
        <div className="flex flex-col gap-2">
          {cfg.fontes.map((f, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input value={f.nome} onChange={(e) => setFonte(i, { nome: e.target.value })} placeholder="Apelido (api, web...)" aria-label="Apelido da fonte"
                title="Só um nome para reconhecer a fonte nas telas. Não filtra nada: quem escolhe os logs é o índice." className="w-[130px] shrink-0" />
              <Input value={f.indice} onChange={(e) => setFonte(i, { indice: e.target.value })} placeholder="logs-app-* ou logs-app-{AAAA.MM}-*" className="min-w-0 flex-1 font-mono text-sm" />
              <Switch checked={f.ativo} onChange={(v) => setFonte(i, { ativo: v })} label="Coletar esta fonte" />
              <button onClick={() => set('fontes', cfg.fontes.filter((_, j) => j !== i))} title="Remover fonte (apaga o histórico dela)"
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-danger-text">
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
        <p className="px-1 text-xs text-text-dim">
          Cada fonte é um padrão de índice: é ele que escolhe quais logs entram. O apelido só identifica a fonte nas telas (renomear não perde o histórico)
          e não filtra nada. Para filtrar por um campo do log, como <code className="font-mono">fonte: vendas</code>, use a consulta do Filtro da coleta.
          Com índices mensais, use {'{AAAA.MM}'}: o AgentOps consulta só os meses da janela, bem mais rápido.
        </p>
      </Section>

      <Section title="Filtro da coleta" action={<span className="text-xs text-text-dim">roda no Elasticsearch</span>}>
        <p className="-mt-1 px-1 text-xs text-text-muted">
          O que não passa pelo filtro nem é baixado: a coleta fica mais leve e mais rápida. Vale a partir da próxima coleta; o que já foi coletado continua.
        </p>
        <Field label="Ambientes">
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
            <div className="flex h-8 items-center self-start rounded-full border border-border-strong p-0.5">
              {(['excluir', 'somente'] as const).map((m) => (
                <button key={m} type="button" onClick={() => set('filtro', { ...cfg.filtro, modoAmbientes: m })}
                  className={cn('h-full rounded-full px-3 text-xs transition-colors', cfg.filtro.modoAmbientes === m ? 'bg-surface-hover text-text' : 'text-text-muted hover:text-text')}>
                  {m === 'excluir' ? 'Todos menos estes' : 'Só estes'}
                </button>
              ))}
            </div>
            <EnvironmentPicker valor={cfg.filtro.ambientes} onChange={(v) => set('filtro', { ...cfg.filtro, ambientes: v })}
              vazio={cfg.filtro.modoAmbientes === 'excluir' ? 'Nenhum ambiente fora da coleta' : 'Escolha ao menos um ambiente'} />
            {!cfg.campos.ambiente.trim() && cfg.filtro.ambientes.length > 0 && (
              <span className="text-xs text-warning">Informe o campo de ambiente em Campos para este filtro valer.</span>
            )}
          </div>
        </Field>
        <Field label="Consulta (como na barra de busca do Kibana)"
          hint="KQL simples ou Lucene: and, or, not, campo:valor, aspas, * e parênteses. Termo sem campo procura na mensagem.">
          <Textarea rows={2} value={cfg.filtro.consulta} onChange={(e) => set('filtro', { ...cfg.filtro, consulta: e.target.value })}
            placeholder={'not host:*TST* and not message:"Invalid object name"'} className="font-mono text-sm" spellCheck={false} />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => void testar()} disabled={!cfg.url.trim() || teste.rodando}
            className="flex h-8 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-text hover:bg-surface-hover disabled:opacity-40">
            {teste.rodando ? <Loader2 className="size-3.5 animate-spin" /> : <Filter className="size-3.5" />} Medir com o filtro
          </button>
          {teste.erro && <span className="flex items-center gap-1.5 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{teste.erro}</span>}
          {medida && (
            <span className="text-xs text-text-muted">
              <b className="text-text">{medida.com.toLocaleString('pt-BR')}</b> erros nas últimas 24 h
              {medida.sem !== undefined && medida.sem > 0 && <> (sem o filtro: {medida.sem.toLocaleString('pt-BR')}, <b className="text-success">{Math.round((1 - medida.com / medida.sem) * 100)}% a menos</b>)</>}
            </span>
          )}
        </div>
      </Section>

      <Section title="Campos" action={
        <button onClick={() => void detectar()} disabled={descobrir.rodando || !cfg.url.trim()} className="flex items-center gap-1 text-xs text-text-muted hover:text-text disabled:opacity-40">
          {descobrir.rodando ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}Descobrir pelos logs
        </button>
      }>
        {descobrir.erro && <p className="flex items-center gap-1.5 px-1 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{descobrir.erro}</p>}
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
          {CAMPOS.map((c) => (
            <Field key={c.chave} label={c.obrigatorio ? `${c.rotulo} *` : c.rotulo}>
              <Input value={cfg.campos[c.chave]} onChange={(e) => setCampo(c.chave, e.target.value)} placeholder={c.dica} list="agentops-campos-log" className="font-mono text-sm" />
            </Field>
          ))}
        </div>
        <datalist id="agentops-campos-log">{descobrir.campos?.map((c) => <option key={c.caminho} value={c.caminho}>{c.exemplo}</option>)}</datalist>
        {descobrir.campos && (
          <details className="rounded-md border border-border bg-surface px-3 py-2 text-xs">
            <summary className="cursor-pointer text-text-muted"><ScanSearch className="mr-1 inline size-3.5" />{descobrir.campos.length} campos no documento mais recente</summary>
            <div className="mt-2 grid max-h-56 grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-3 gap-y-1 overflow-y-auto font-mono">
              {descobrir.campos.map((c) => (
                <div key={c.caminho} className="contents"><span className="truncate text-text">{c.caminho}</span><span className="truncate text-text-muted">{c.exemplo}</span></div>
              ))}
            </div>
          </details>
        )}
        <p className="px-1 text-xs text-text-dim">Sem campo de ambiente ou versão, as telas Ambientes e Regressão ficam vazias. Tenant e versão também são lidos de etiquetas na mensagem, como [Tenant: x] e [Versão: 1.2.3].</p>
      </Section>

      <Section title="Coleta">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Coleta automática" hint="Com o AgentOps aberto.">
            <MenuRoot>
              <MenuTrigger asChild>
                <button type="button" className="flex h-[38px] items-center rounded-md border border-border-strong bg-black/10 px-[11px] text-left text-md hover:border-text-muted/60">
                  {INTERVALOS.find((x) => x.min === cfg.coletarACadaMin)?.rotulo ?? `A cada ${cfg.coletarACadaMin} min`}
                </button>
              </MenuTrigger>
              <MenuContent>{INTERVALOS.map((x) => <MenuItem key={x.min} checked={x.min === cfg.coletarACadaMin} onSelect={() => set('coletarACadaMin', x.min)}>{x.rotulo}</MenuItem>)}</MenuContent>
            </MenuRoot>
          </Field>
          <Field label="Primeira coleta (horas para trás)" hint="Erro novo e regressão precisam de 2 dias de histórico.">
            <Input type="number" min={1} max={720} value={cfg.horasPrimeiraColeta} onChange={(e) => set('horasPrimeiraColeta', Number(e.target.value))} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Níveis que contam como erro">
            <ListText valor={cfg.niveis} sep=", " onChange={(v) => set('niveis', v)} placeholder="ERROR, FATAL" />
          </Field>
          <Field label="Homologação (expressão)" hint="Ambiente ou servidor que bate aqui não é produção.">
            <Input value={cfg.padraoHomologacao} onChange={(e) => set('padraoHomologacao', e.target.value)} className="font-mono text-sm" />
          </Field>
        </div>
        <Field label="Tipos de servidor (opcional)"
          hint="Uma regra por linha, TIPO = expressão no nome do servidor. A ordem diz qual tipo define a versão do ambiente na tela de Clientes; o tipo ignorar tira o servidor da conta.">
          <Textarea rows={3} value={cfg.tiposServidor} onChange={(e) => set('tiposServidor', e.target.value)}
            placeholder={'WEB = web|iis\nAPI = api\nignorar = auth'} className="font-mono text-sm" />
        </Field>
      </Section>

      <RetentionSection valor={cfg.retencao} salvo={inicial?.retencao} onChange={(v) => set('retencao', v)} />

      <RetentionConfirm open={!!confirmarRetencao} onOpenChange={(o) => { if (!o) setConfirmarRetencao(null); }}
        titulo={`Manter só ${cfg.retencao.dias} dias de logs?`} preview={confirmarRetencao?.preview}
        acao="Salvar e apagar" ocupado={saving} onConfirm={() => void save(true)} />

      <Section title="Ruído" action={<span className="text-xs text-text-dim">{cfg.ruido.length} regra(s)</span>}>
        <p className="-mt-1 px-1 text-xs text-text-muted">Erros conhecidos que não interessam. Eles saem da análise, mas a contagem aparece no painel. Na tela de um erro, “Silenciar” cria a regra sozinho.</p>
        {cfg.ruido.length > 0 && (
          <Group>
            {cfg.ruido.map((r) => (
              <Row key={r.id} label={r.motivo} chevron={false}
                sub={[r.tipo && `tipo ${r.tipo}`, r.mensagem && `mensagem /${r.mensagem}/`, r.frame && `frame /${r.frame}/`, r.assinatura && `erro ${r.assinatura}`].filter(Boolean).join(' · ')}>
                <button onClick={() => set('ruido', cfg.ruido.filter((x) => x.id !== r.id))} title="Remover regra" className="flex size-6 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-danger-text"><Trash2 className="size-3.5" /></button>
              </Row>
            ))}
          </Group>
        )}
        <div className="flex items-center gap-2">
          <Input value={regra.motivo} onChange={(e) => setRegra({ ...regra, motivo: e.target.value })} placeholder="Motivo" className="w-[150px] shrink-0" />
          <Input value={regra.tipo ?? ''} onChange={(e) => setRegra({ ...regra, tipo: e.target.value })} placeholder="Exceção (TaskCanceledException)" className="min-w-0 flex-1" />
          <Input value={regra.mensagem ?? ''} onChange={(e) => setRegra({ ...regra, mensagem: e.target.value })} placeholder="ou trecho da mensagem" className="min-w-0 flex-1" />
          <button onClick={addRegra} disabled={!regra.motivo.trim() || (!regra.tipo?.trim() && !regra.mensagem?.trim())} title="Adicionar regra"
            className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border-strong text-text-muted hover:bg-surface-hover hover:text-text disabled:opacity-40"><Plus className="size-4" /></button>
        </div>
      </Section>

      <Section>
        <button onClick={() => setAvancado((a) => !a)} className="self-start px-1 text-xs text-text-muted hover:text-text">{avancado ? 'Esconder ajustes avançados' : 'Ajustes avançados da análise'}</button>
        {avancado && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Erro novo: dias sem aparecer"><Input type="number" min={1} value={cfg.detectores.diasNovidade} onChange={(e) => set('detectores', { ...cfg.detectores, diasNovidade: Number(e.target.value) })} /></Field>
              <Field label="Pico: vezes a mediana"><Input type="number" min={1} step={0.5} value={cfg.detectores.fatorPico} onChange={(e) => set('detectores', { ...cfg.detectores, fatorPico: Number(e.target.value) })} /></Field>
              <Field label="Pico: mínimo de erros"><Input type="number" min={1} value={cfg.detectores.minimoPico} onChange={(e) => set('detectores', { ...cfg.detectores, minimoPico: Number(e.target.value) })} /></Field>
              <Field label="Espalhando: ambientes"><Input type="number" min={2} value={cfg.detectores.minimoAmbientesEspalhamento} onChange={(e) => set('detectores', { ...cfg.detectores, minimoAmbientesEspalhamento: Number(e.target.value) })} /></Field>
              <Field label="Janela recente (h)"><Input type="number" min={1} value={cfg.detectores.horasRecentes} onChange={(e) => set('detectores', { ...cfg.detectores, horasRecentes: Number(e.target.value) })} /></Field>
              <Field label="Amostras por erro e dia"><Input type="number" min={1} max={50} value={cfg.amostrasPorDia} onChange={(e) => set('amostrasPorDia', Number(e.target.value))} /></Field>
            </div>
            <Field label="Código de terceiros (um prefixo por linha)" hint="Frames que começam com um destes não entram na assinatura do erro: o que sobra é o seu código.">
              <ListText multiline valor={cfg.framesExternos} sep={'\n'} onChange={(v) => set('framesExternos', v)} className="font-mono text-xs" />
            </Field>
          </div>
        )}
      </Section>
    </FormShell>
  );
}

/** Ambientes do filtro: os vistos nos logs (com a contagem) ou digitados, como aparecem no campo de ambiente. */
function EnvironmentPicker({ valor, onChange, vazio }: { valor: string[]; onChange: (v: string[]) => void; vazio: string }) {
  const [opcoes, setOpcoes] = useState<{ chave: string; n: number; rotulo?: string }[]>([]);
  const [busca, setBusca] = useState('');
  useEffect(() => { void window.agentops.logsEnvironmentOptions().then(setOpcoes).catch(() => setOpcoes([])); }, []);
  const t = busca.trim().toLowerCase();
  const lista = (t ? opcoes.filter((o) => `${o.chave} ${o.rotulo ?? ''}`.toLowerCase().includes(t)) : opcoes).slice(0, 80);
  const alternar = (chave: string) => onChange(valor.includes(chave) ? valor.filter((x) => x !== chave) : [...valor, chave]);
  const digitado = busca.trim() && !opcoes.some((o) => o.chave === busca.trim()) ? busca.trim() : '';
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {!valor.length && <span className="text-xs text-text-dim">{vazio}</span>}
      {valor.map((a) => (
        <span key={a} title={opcoes.find((o) => o.chave === a)?.rotulo} className="flex h-6 items-center gap-1 rounded-full border border-border-strong bg-surface px-2 font-mono text-xs text-text">
          {a}
          <button type="button" onClick={() => alternar(a)} title="Tirar do filtro" className="text-text-muted hover:text-danger-text"><X className="size-3" /></button>
        </span>
      ))}
      <MenuRoot onOpenChange={(o) => { if (!o) setBusca(''); }}>
        <MenuTrigger asChild>
          <button type="button" className="flex h-6 items-center gap-1 rounded-full border border-dashed border-border-strong px-2 text-xs text-text-muted hover:text-text">
            <Plus className="size-3" />Ambiente
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="w-[360px]">
          <div className="p-1.5" onKeyDown={(e) => e.stopPropagation()}>
            <Input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar ou digitar o ambiente"
              onKeyDown={(e) => { if (e.key === 'Enter' && digitado) { alternar(digitado); setBusca(''); } }} className="h-8 text-sm" />
          </div>
          <div className="max-h-[300px] overflow-y-auto">
            {digitado && <MenuItem keepOpen onSelect={() => { alternar(digitado); setBusca(''); }}>Adicionar "{digitado}"</MenuItem>}
            {lista.map((o) => (
              <MenuItem key={o.chave} keepOpen checked={valor.includes(o.chave)} hint={`${o.n.toLocaleString('pt-BR')} erros`} onSelect={() => alternar(o.chave)}>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-mono text-xs">{o.chave}</span>
                  {o.rotulo && <span className="truncate text-[11px] text-text-muted">{o.rotulo}</span>}
                </span>
              </MenuItem>
            ))}
            {!lista.length && !digitado && <p className="px-3 py-2 text-xs text-text-muted">Nenhum ambiente nos logs coletados ainda. Digite o nome como aparece no Kibana.</p>}
          </div>
        </MenuContent>
      </MenuRoot>
    </div>
  );
}

/** Lista editada como texto: guarda o que foi digitado (vírgula ou linha em branco no fim) e entrega a lista limpa. */
function ListText({ valor, sep, onChange, multiline, placeholder, className }: {
  valor: string[]; sep: string; onChange: (v: string[]) => void; multiline?: boolean; placeholder?: string; className?: string;
}) {
  const [texto, setTexto] = useState(valor.join(sep));
  useEffect(() => {
    if (JSON.stringify(lista(texto)) !== JSON.stringify(valor)) setTexto(valor.join(sep));
  }, [valor]);
  const mudar = (t: string) => { setTexto(t); onChange(lista(t)); };
  return multiline
    ? <Textarea rows={6} value={texto} onChange={(e) => mudar(e.target.value)} placeholder={placeholder} className={className} />
    : <Input value={texto} onChange={(e) => mudar(e.target.value)} placeholder={placeholder} className={className} />;
}
