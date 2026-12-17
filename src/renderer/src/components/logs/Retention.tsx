import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CalendarX2, CircleAlert, DatabaseX, History, Loader2, Trash2 } from 'lucide-react';
import type { CleanupRun, LogDeletePreview, RetentionConfig, RetentionPreview, RetentionState } from '../../../../shared/logs';
import { RETENCAO_INTERVALOS, RETENCAO_MAX_DIAS, RETENCAO_MIN_DIAS, RETENCAO_PADRAO } from '../../../../shared/logs';
import { isDay, localParts, periodDays, PRESET_LABEL, type PeriodPreset } from '../../../../shared/period';
import { cn, errMsg } from '@/lib/utils';
import { Dialog } from '../ui/dialog';
import { Field, Input } from '../ui/input';
import { Group, Row, Section, Switch } from '../ui/settings';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from '../ui/menu';
import { fmtNum } from './charts';

const PRESETS = [7, 30, 45, 90];

export const intervaloRotulo = (h: number) => (h % 24 === 0 ? (h === 24 ? 'Uma vez por dia' : h === 168 ? 'Uma vez por semana' : `A cada ${h / 24} dias`) : `A cada ${h} h`);

/** Hora UTC do corte (AAAA-MM-DDTHH) como data e hora de São Paulo. */
export function corteRotulo(corte: string): string {
  const p = localParts(Date.parse(`${corte}:00:00Z`));
  const [a, m, d] = p.dia.split('-');
  return `${d}/${m}/${a}`;
}

/** Último dia (dd/mm/aaaa) de um trecho cujo fim exclusivo é a hora UTC dada. */
const ultimoDia = (horaFim: string) => corteRotulo(new Date(Date.parse(`${horaFim}:00:00Z`) - 3600e3).toISOString().slice(0, 13));

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * A troca precisa de confirmação quando apaga algo que hoje fica guardado: com a limpeza automática ligada,
 * menos dias que o salvo, ou a limpeza sendo ligada agora. Desligada, nada é apagado sozinho.
 */
export function retentionNeedsConfirm(salvo: RetentionConfig | undefined, novo: RetentionConfig): boolean {
  if (!salvo || !novo.automatica) return false;
  return novo.dias < salvo.dias || !salvo.automatica;
}

/** O que a confirmação mostra: quantas ocorrências, tipos e amostras somem, e desde quando. */
export function RetentionSummary({ p }: { p: RetentionPreview }) {
  if (!p.linhas && !p.amostras) return <p className="text-sm text-text-muted">Nada guardado é anterior a {corteRotulo(p.corte)}: nenhum registro será apagado agora.</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      <li><b className="tabular-nums">{fmtNum(p.ocorrencias)}</b> ocorrências de erro ({fmtNum(p.linhas)} contagens por hora)</li>
      <li><b className="tabular-nums">{fmtNum(p.amostras)}</b> amostras de mensagem</li>
      <li><b className="tabular-nums">{fmtNum(p.assinaturas)}</b> tipos de erro que só aparecem nesse trecho somem por completo</li>
      <li className="text-text-muted">Tudo o que é anterior a {corteRotulo(p.corte)}{p.desde ? `, desde ${corteRotulo(p.desde)}` : ''}.</li>
    </ul>
  );
}

/** Confirmação de algo irreversível: o resumo do que some e o botão vermelho. */
export function RetentionConfirm({ open, onOpenChange, titulo, preview, acao, ocupado, onConfirm }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  titulo: string;
  preview?: RetentionPreview;
  acao: string;
  ocupado?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={titulo}
      description={preview ? <>Os logs guardados nesta máquina passam a ser mantidos por <b className="text-text">{preview.dias} dias</b>. O que for mais antigo é apagado do banco local.</> : undefined}>
      <div className="flex flex-col gap-4">
        {preview ? <RetentionSummary p={preview} /> : <Loader2 className="size-4 animate-spin text-text-muted" />}
        <p className="flex items-start gap-1.5 rounded-lg bg-danger/12 px-3 py-2 text-sm text-danger-text">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          A exclusão não pode ser desfeita. Os dados continuam no Kibana, mas uma nova coleta só volta a buscar a partir do ponto atual.
        </p>
        <div className="flex justify-end gap-2">
          <button onClick={() => onOpenChange(false)} className="h-8 rounded-full border border-border-strong px-3.5 text-xs text-text hover:bg-surface-hover">Cancelar</button>
          <button onClick={onConfirm} disabled={!preview || ocupado}
            className="flex h-8 items-center gap-1.5 rounded-full bg-danger px-3.5 text-xs font-semibold text-white hover:bg-danger/85 disabled:opacity-40">
            {ocupado ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}{acao}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** O que uma limpeza tirou: o trecho apagado em palavras. */
function trecho(r: CleanupRun): string {
  if (r.tipo === 'tudo') return '';
  if (r.tipo === 'periodo' && r.ate) {
    const a = corteRotulo(r.corte);
    const b = ultimoDia(r.ate);
    return a === b ? `dia ${a}` : `de ${a} a ${b}`;
  }
  return `anterior a ${corteRotulo(r.corte)}`;
}

const quem = (r: CleanupRun) =>
  r.tipo === 'tudo' ? 'Tudo apagado' : r.tipo === 'periodo' ? 'Período apagado' : r.origem === 'auto' ? 'Automática' : 'Manual';

function Historico({ runs }: { runs: CleanupRun[] }) {
  if (!runs.length) return <p className="px-1 text-xs text-text-dim">Nenhuma limpeza ainda.</p>;
  return (
    <Group>
      {runs.map((r) => (
        <Row key={r.id} chevron={false} icon={<History className="size-3.5 text-text-muted" />}
          label={<span className="tabular-nums" title={r.detalhe ? Object.entries(r.detalhe).filter(([, n]) => n).map(([t, n]) => `${t}: ${fmtNum(n)}`).join('\n') : undefined}>
            {r.erro ? 'Falhou' : `${fmtNum(r.removidos)} registro(s) apagado(s)`}
          </span>}
          sub={[`${quem(r)} em ${quando(r.inicio)}`, trecho(r),
            r.fim && `${Math.max(0, Math.round((Date.parse(r.fim) - Date.parse(r.inicio)) / 100) / 10).toLocaleString('pt-BR')} s`, r.erro].filter(Boolean).join(' · ')}
        />
      ))}
    </Group>
  );
}

const vazioDe = (p: LogDeletePreview) => !p.linhas && !p.amostras && !p.achados;

/** O que uma exclusão à mão tira: ocorrências, amostras, tipos de erro e achados. */
function DeleteSummary({ p }: { p: LogDeletePreview }) {
  if (vazioDe(p)) {
    return <p className="text-sm text-text-muted">{p.alvo.tipo === 'tudo' ? 'Não há logs guardados nesta máquina.' : 'Nada guardado nesse período: nenhum registro será apagado.'}</p>;
  }
  return (
    <ul className="flex flex-col gap-1 text-sm">
      <li><b className="tabular-nums">{fmtNum(p.ocorrencias)}</b> ocorrências de erro ({fmtNum(p.linhas)} contagens por hora)</li>
      <li><b className="tabular-nums">{fmtNum(p.amostras)}</b> amostras de mensagem</li>
      <li><b className="tabular-nums">{fmtNum(p.assinaturas)}</b> tipos de erro {p.alvo.tipo === 'tudo' ? '' : 'que só aparecem nesse período '}somem por completo</li>
      {p.achados > 0 && <li><b className="tabular-nums">{fmtNum(p.achados)}</b> achados dos detectores</li>}
      {p.desde && p.ate && <li className="text-text-muted">Dados de {corteRotulo(p.desde)} a {corteRotulo(p.ate)}.</li>}
    </ul>
  );
}

function Irreversivel({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 rounded-lg bg-danger/12 px-3 py-2 text-sm text-danger-text">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function Botoes({ onCancel, onConfirm, pode, ocupado, acao }: { onCancel: () => void; onConfirm: () => void; pode: boolean; ocupado: boolean; acao: string }) {
  return (
    <div className="flex justify-end gap-2">
      <button onClick={onCancel} className="h-8 rounded-full border border-border-strong px-3.5 text-xs text-text hover:bg-surface-hover">Cancelar</button>
      <button onClick={onConfirm} disabled={!pode || ocupado}
        className="flex h-8 items-center gap-1.5 rounded-full bg-danger px-3.5 text-xs font-semibold text-white hover:bg-danger/85 disabled:opacity-40">
        {ocupado ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}{acao}
      </button>
    </div>
  );
}

const ATALHOS: PeriodPreset[] = ['hoje', 'semana', '7d', '30d', 'mes'];

/** Apagar os dias de um período: atalhos ou datas, a prévia do que sai e o botão vermelho. */
function DeletePeriodDialog({ open, onOpenChange, onDone, bloqueado }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (s: RetentionState) => void;
  bloqueado?: string;
}) {
  const hoje = localParts(Date.now()).dia;
  const [de, setDe] = useState(() => periodDays({ tipo: 'semana' })[0]);
  const [ate, setAte] = useState(hoje);
  const [preview, setPreview] = useState<LogDeletePreview>();
  const [guardado, setGuardado] = useState<LogDeletePreview['guardado']>({});
  const [falha, setFalha] = useState<string>();
  const [apagando, setApagando] = useState(false);
  const valido = isDay(de) && isDay(ate) && de <= ate && ate <= hoje;

  useEffect(() => {
    if (!open) return;
    setPreview(undefined);
    setFalha(undefined);
    if (!valido) return;
    let vivo = true;
    const t = setTimeout(() => {
      window.agentops.logsDeletePreview({ tipo: 'periodo', de, ate })
        .then((p) => { if (vivo) { setPreview(p); setGuardado(p.guardado); } })
        .catch((e) => { if (vivo) setFalha(errMsg(e)); });
    }, 200);
    return () => { vivo = false; clearTimeout(t); };
  }, [open, de, ate, valido]);

  const apagar = async () => {
    setApagando(true);
    setFalha(undefined);
    try {
      onDone(await window.agentops.logsDelete({ tipo: 'periodo', de, ate }));
      onOpenChange(false);
    } catch (e) {
      setFalha(errMsg(e));
    } finally {
      setApagando(false);
    }
  };
  const atalho = (p: PeriodPreset) => { const [a, b] = periodDays({ tipo: p }); setDe(a); setAte(b); };
  const campo = 'h-8 rounded-md border border-border-strong bg-black/10 px-2 text-sm text-text [color-scheme:dark]';

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!apagando) onOpenChange(o); }} title="Apagar logs de um período"
      description="Apaga do banco local os logs dos dias escolhidos, dias inteiros no horário de Brasília. O resto fica como está.">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1.5">
            {ATALHOS.map((p) => {
              const [a, b] = periodDays({ tipo: p });
              return (
                <button key={p} type="button" onClick={() => atalho(p)}
                  className={cn('h-8 rounded-full border px-3 text-xs', de === a && ate === b ? 'border-accent/60 bg-accent/10 text-text' : 'border-border-strong text-text-muted hover:bg-surface-hover hover:text-text')}>
                  {PRESET_LABEL[p]}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-text-secondary">De
              <input type="date" value={de} min={guardado.desde} max={hoje} onChange={(e) => setDe(e.target.value)} className={campo} />
            </label>
            <label className="flex items-center gap-2 text-xs text-text-secondary">Até
              <input type="date" value={ate} min={guardado.desde} max={hoje} onChange={(e) => setAte(e.target.value)} className={campo} />
            </label>
          </div>
          {!valido && <p className="text-xs text-warning">A data inicial precisa ser antes da final, e a final não pode passar de hoje.</p>}
          {guardado.desde && guardado.ate && (
            <p className="text-xs text-text-dim">Há logs guardados de {corteRotulo(`${guardado.desde}T12`)} a {corteRotulo(`${guardado.ate}T12`)}.</p>
          )}
        </div>
        {valido && (preview ? <DeleteSummary p={preview} /> : !falha && <Loader2 className="size-4 animate-spin text-text-muted" />)}
        <Irreversivel>
          A exclusão não pode ser desfeita. Os dados continuam no Kibana, mas a coleta não volta a buscar esse período.
          O histórico dos detectores passa a contar depois dele: se o período chega até hoje, erro novo, pico, regressão e canário esperam juntar histórico de novo.
        </Irreversivel>
        {(falha || bloqueado) && <p className="flex items-center gap-1.5 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{falha ?? bloqueado}</p>}
        <Botoes onCancel={() => onOpenChange(false)} onConfirm={() => void apagar()} pode={valido && !!preview && !vazioDe(preview) && !bloqueado} ocupado={apagando} acao="Apagar período" />
      </div>
    </Dialog>
  );
}

const PALAVRA = 'APAGAR';

/** Apagar tudo: a prévia, o que fica, e a palavra digitada para liberar o botão. */
function DeleteAllDialog({ open, onOpenChange, onDone, bloqueado }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (s: RetentionState) => void;
  bloqueado?: string;
}) {
  const [preview, setPreview] = useState<LogDeletePreview>();
  const [texto, setTexto] = useState('');
  const [falha, setFalha] = useState<string>();
  const [apagando, setApagando] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTexto('');
    setPreview(undefined);
    setFalha(undefined);
    let vivo = true;
    window.agentops.logsDeletePreview({ tipo: 'tudo' })
      .then((p) => { if (vivo) setPreview(p); })
      .catch((e) => { if (vivo) setFalha(errMsg(e)); });
    return () => { vivo = false; };
  }, [open]);

  const apagar = async () => {
    setApagando(true);
    setFalha(undefined);
    try {
      onDone(await window.agentops.logsDelete({ tipo: 'tudo' }));
      onOpenChange(false);
    } catch (e) {
      setFalha(errMsg(e));
    } finally {
      setApagando(false);
    }
  };
  const confirmado = texto.trim().toUpperCase() === PALAVRA;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!apagando) onOpenChange(o); }} title="Apagar todos os logs desta máquina?"
      description="Apaga do banco local tudo o que foi coletado: contagens, amostras, tipos de erro e achados.">
      <div className="flex flex-col gap-4">
        {preview ? <DeleteSummary p={preview} /> : !falha && <Loader2 className="size-4 animate-spin text-text-muted" />}
        <p className="text-sm text-text-muted">
          Ficam a configuração e a senha do Kibana, as regras de ruído, o cadastro de clientes, os ícones e o inventário de ambientes.
        </p>
        <Irreversivel>
          A exclusão não pode ser desfeita. Os dados continuam no Kibana. A coleta segue de onde parou, sem baixar de novo o que foi apagado,
          e erro novo, pico, regressão e canário esperam juntar histórico de novo.
        </Irreversivel>
        <Field label={`Para confirmar, digite ${PALAVRA}`}>
          <Input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={PALAVRA} spellCheck={false} autoComplete="off"
            onKeyDown={(e) => { if (e.key === 'Enter' && confirmado && preview && !vazioDe(preview) && !bloqueado) void apagar(); }} />
        </Field>
        {(falha || bloqueado) && <p className="flex items-center gap-1.5 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{falha ?? bloqueado}</p>}
        <Botoes onCancel={() => onOpenChange(false)} onConfirm={() => void apagar()} pode={confirmado && !!preview && !vazioDe(preview) && !bloqueado} ocupado={apagando} acao="Apagar tudo" />
      </div>
    </Dialog>
  );
}

/**
 * Retenção dos logs guardados nesta máquina: quantos dias manter, limpeza automática e intervalo.
 * O valor é salvo com o resto da configuração; "Limpar agora" usa o que já está salvo.
 */
export function RetentionSection({ valor, salvo, onChange }: {
  valor: RetentionConfig;
  salvo?: RetentionConfig;
  onChange: (v: RetentionConfig) => void;
}) {
  const [estado, setEstado] = useState<RetentionState>();
  const [falha, setFalha] = useState<string>();
  const [confirmar, setConfirmar] = useState(false);
  const [preview, setPreview] = useState<RetentionPreview>();
  const [limpando, setLimpando] = useState(false);
  const [apagar, setApagar] = useState<'periodo' | 'tudo' | null>(null);
  const personalizado = !PRESETS.includes(valor.dias);
  // O campo "Outro" só mostra o número quando o valor não é um dos atalhos.
  const [texto, setTexto] = useState(personalizado ? String(valor.dias) : '');
  useEffect(() => setTexto(personalizado ? String(valor.dias) : ''), [valor.dias, personalizado]);

  const ler = useCallback(() => void window.agentops.logsRetentionState().then(setEstado).catch((e) => setFalha(errMsg(e))), []);
  useEffect(() => {
    ler();
    return window.agentops.onLogsChanged(ler);
  }, [ler]);

  const set = (patch: Partial<RetentionConfig>) => onChange({ ...valor, ...patch });
  const dias = (n: number) => set({ dias: Math.max(RETENCAO_MIN_DIAS, Math.min(RETENCAO_MAX_DIAS, Math.round(n))) });

  const abrirLimpeza = async () => {
    setFalha(undefined);
    setPreview(undefined);
    setConfirmar(true);
    try {
      setPreview(await window.agentops.logsRetentionPreview(salvo?.dias ?? valor.dias));
    } catch (e) {
      setConfirmar(false);
      setFalha(errMsg(e));
    }
  };
  const limparAgora = async () => {
    setLimpando(true);
    try {
      setEstado(await window.agentops.logsCleanupNow());
      setConfirmar(false);
    } catch (e) {
      setFalha(errMsg(e));
    } finally {
      setLimpando(false);
    }
  };

  const mudou = !!salvo && salvo.dias !== valor.dias;
  // apagar espera a coleta e roda uma limpeza por vez: os botões esperam com o motivo à vista
  const bloqueado = estado?.limpando ? 'Há uma limpeza em andamento. Espere ela terminar.'
    : estado?.coletando ? 'Uma coleta está gravando no banco. Espere ela terminar.' : undefined;
  return (
    <>
    <Section title="Retenção" action={
      <button onClick={() => void abrirLimpeza()} disabled={limpando || estado?.limpando}
        title={mudou ? 'Usa a retenção salva; salve antes para limpar com o novo prazo.' : 'Apaga agora o que passou do prazo'}
        className="flex items-center gap-1 text-xs text-text-muted hover:text-text disabled:opacity-40">
        {limpando || estado?.limpando ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}Limpar agora
      </button>
    }>
      <p className="-mt-1 px-1 text-xs text-text-muted">
        Por quanto tempo os erros coletados ficam no banco local. O que passar do prazo é apagado em lotes pequenos, sem travar a coleta nem a tela.
        Padrão: {RETENCAO_PADRAO.dias} dias. Os detectores precisam de pelo menos {RETENCAO_MIN_DIAS} dias de histórico.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Manter os logs por">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESETS.map((d) => (
              <button key={d} type="button" onClick={() => dias(d)}
                className={cn('h-8 rounded-full border px-3 text-xs', valor.dias === d ? 'border-accent/60 bg-accent/10 text-text' : 'border-border-strong text-text-muted hover:bg-surface-hover hover:text-text')}>
                {d} dias
              </button>
            ))}
            <span className={cn('flex h-8 items-center gap-1 rounded-full border pl-3 pr-1 text-xs', personalizado ? 'border-accent/60 bg-accent/10 text-text' : 'border-border-strong text-text-muted')}>
              Outro
              <Input type="number" min={RETENCAO_MIN_DIAS} max={RETENCAO_MAX_DIAS} value={texto} placeholder="dias" aria-label="Dias (personalizado)"
                onChange={(e) => setTexto(e.target.value)}
                onBlur={() => { const n = Number(texto); if (texto.trim() && Number.isFinite(n) && n > 0) dias(n); else setTexto(personalizado ? String(valor.dias) : ''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                className="h-6 w-[62px] rounded-full px-2 text-xs tabular-nums" />
            </span>
          </div>
        </Field>
        <Field label="Limpeza automática" hint="Com o AgentOps aberto. Desligada, nada é apagado sozinho.">
          <div className="flex h-8 items-center gap-2">
            <Switch checked={valor.automatica} onChange={(v) => set({ automatica: v })} label="Limpeza automática" />
            <MenuRoot>
              <MenuTrigger asChild>
                <button type="button" disabled={!valor.automatica}
                  className="flex h-8 items-center rounded-md border border-border-strong bg-black/10 px-[11px] text-left text-sm hover:border-text-muted/60 disabled:opacity-40">
                  {intervaloRotulo(valor.aCadaHoras)}
                </button>
              </MenuTrigger>
              <MenuContent>{RETENCAO_INTERVALOS.map((h) => <MenuItem key={h} checked={h === valor.aCadaHoras} onSelect={() => set({ aCadaHoras: h })}>{intervaloRotulo(h)}</MenuItem>)}</MenuContent>
            </MenuRoot>
          </div>
        </Field>
      </div>
      <p className="px-1 text-xs text-text-dim">
        {estado?.limpando ? 'Limpando agora...' : estado?.proximaEm ? `Próxima limpeza automática: ${quando(estado.proximaEm)}.` : salvo && !salvo.automatica ? 'Limpeza automática desligada.' : ''}
      </p>
      {falha && <p className="flex items-center gap-1.5 px-1 text-xs text-danger-text"><CircleAlert className="size-3.5 shrink-0" />{falha}</p>}
      <RetentionConfirm open={confirmar} onOpenChange={setConfirmar} titulo="Limpar os logs agora?" preview={preview}
        acao="Apagar agora" ocupado={limpando} onConfirm={() => void limparAgora()} />
    </Section>

    <Section title="Apagar logs desta máquina">
      <p className="-mt-1 px-1 text-xs text-text-muted">
        Na hora, sem esperar a retenção: os dias de um período ou tudo o que foi coletado. Mexe só no banco local; o Kibana não muda.
      </p>
      <Group>
        <Row icon={<CalendarX2 />} label="Apagar um período" sub="Escolha as datas; o resto fica." onClick={() => setApagar('periodo')} />
        <Row icon={<DatabaseX className="text-danger-text" />} label={<span className="text-danger-text">Apagar tudo</span>}
          sub="Todos os logs guardados nesta máquina, de uma vez." onClick={() => setApagar('tudo')} />
      </Group>
      {bloqueado && <p className="px-1 text-xs text-text-dim">{bloqueado}</p>}
      <h4 className="mt-1 px-1 text-xs font-medium text-text-muted">Últimas limpezas</h4>
      <Historico runs={estado?.historico ?? []} />
      <DeletePeriodDialog open={apagar === 'periodo'} onOpenChange={(o) => setApagar(o ? 'periodo' : null)} onDone={setEstado} bloqueado={bloqueado} />
      <DeleteAllDialog open={apagar === 'tudo'} onOpenChange={(o) => setApagar(o ? 'tudo' : null)} onDone={setEstado} bloqueado={bloqueado} />
    </Section>
    </>
  );
}
