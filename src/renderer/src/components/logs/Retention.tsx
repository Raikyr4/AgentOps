import { useCallback, useEffect, useState } from 'react';
import { CircleAlert, History, Loader2, Trash2 } from 'lucide-react';
import type { CleanupRun, RetentionConfig, RetentionPreview, RetentionState } from '../../../../shared/logs';
import { RETENCAO_INTERVALOS, RETENCAO_MAX_DIAS, RETENCAO_MIN_DIAS, RETENCAO_PADRAO } from '../../../../shared/logs';
import { localParts } from '../../../../shared/period';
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

function Historico({ runs }: { runs: CleanupRun[] }) {
  if (!runs.length) return <p className="px-1 text-xs text-text-dim">Nenhuma limpeza ainda.</p>;
  return (
    <Group>
      {runs.map((r) => (
        <Row key={r.id} chevron={false} icon={<History className="size-3.5 text-text-muted" />}
          label={<span className="tabular-nums" title={r.detalhe ? Object.entries(r.detalhe).filter(([, n]) => n).map(([t, n]) => `${t}: ${fmtNum(n)}`).join('\n') : undefined}>
            {r.erro ? 'Falhou' : `${fmtNum(r.removidos)} registro(s) apagado(s)`}
          </span>}
          sub={[`${r.origem === 'auto' ? 'Automática' : 'Manual'} em ${quando(r.inicio)}`, `anterior a ${corteRotulo(r.corte)}`,
            r.fim && `${Math.max(0, Math.round((Date.parse(r.fim) - Date.parse(r.inicio)) / 100) / 10).toLocaleString('pt-BR')} s`, r.erro].filter(Boolean).join(' · ')}
        />
      ))}
    </Group>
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
  return (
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
      <Historico runs={estado?.historico ?? []} />
      <RetentionConfirm open={confirmar} onOpenChange={setConfirmar} titulo="Limpar os logs agora?" preview={preview}
        acao="Apagar agora" ocupado={limpando} onConfirm={() => void limparAgora()} />
    </Section>
  );
}
