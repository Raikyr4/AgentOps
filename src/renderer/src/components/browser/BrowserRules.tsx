import { useState } from 'react';
import { Download, EyeOff, Plus, Search, X } from 'lucide-react';
import type { BrowserAgentRules } from '../../../../shared/browser';
import { DEFAULT_BROWSER_RULES, hostOf, isBlank, normalizeQueryRule, QUERY_PRESETS } from '../../../../shared/browser';
import { errMsg } from '@/lib/utils';
import { Dialog } from '../ui/dialog';
import { Group, Row, Section, Switch } from '../ui/settings';

/**
 * Regras do navegador para os agentes nesta máquina: consultas POST liberadas, downloads e máscara de dados pessoais.
 * Ficam nos ajustes locais (nunca no frontmatter) e valem a partir do próximo turno de cada agente.
 */
export function BrowserRulesDialog({ open, onOpenChange, regras, urlAtual }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  regras?: BrowserAgentRules;
  /** Endereço da aba visível: as sugestões usam o servidor dela. */
  urlAtual?: string;
}) {
  const atual = regras ?? DEFAULT_BROWSER_RULES;
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string>();
  const origem = urlAtual && !isBlank(urlAtual) ? (() => { try { return new URL(urlAtual).origin; } catch { return ''; } })() : '';

  const salvar = async (novas: BrowserAgentRules) => {
    try {
      setErro(undefined);
      await window.agentops.browserSetRules(novas);
    } catch (e) {
      setErro(errMsg(e));
    }
  };
  const adicionar = (url: string, nome?: string) => {
    const r = normalizeQueryRule({ url, nome });
    if (!r) return setErro('Use o endereço completo, com https://, sem ? nem #. O * vale um trecho inteiro do caminho.');
    if (atual.consultas.some((c) => c.url === r.url)) return setErro('Esse endereço já está na lista.');
    setTexto('');
    void salvar({ ...atual, consultas: [...atual.consultas, r] });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Regras dos agentes no navegador" className="w-[min(640px,calc(100vw-32px))]"
      description="Valem para todos os agentes nesta máquina, a partir do próximo turno. O agente pode só restringir (navegador: leitura e a lista de sites).">
      <div className="flex flex-col gap-5">
        <Section title="Consultas liberadas (POST)" action={<span className="text-xs text-text-dim">{atual.consultas.length} endereço(s)</span>}>
          <p className="px-1 text-xs text-text-muted">
            Buscas que usam POST mas só leem (Kibana, Elasticsearch, Grafana, WIQL do Azure DevOps). O agente manda o corpo JSON com a sua sessão,
            pela aba aberta no mesmo site, e só nestes endereços. Qualquer outro POST continua proibido.
          </p>
          {atual.consultas.length > 0 && (
            <Group>
              {atual.consultas.map((c) => (
                <Row key={c.url} icon={<Search />} label={<span className="font-mono text-xs">{c.url}</span>} sub={c.nome} chevron={false}>
                  <button type="button" onClick={() => void salvar({ ...atual, consultas: atual.consultas.filter((x) => x.url !== c.url) })}
                    aria-label={`Tirar ${c.url}`} className="flex size-6 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text">
                    <X className="size-3.5" />
                  </button>
                </Row>
              ))}
            </Group>
          )}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); adicionar(texto.trim()); }}>
            <input value={texto} onChange={(e) => setTexto(e.target.value)} spellCheck={false} placeholder="https://kibana.empresa.com/internal/search/es"
              className="h-8 min-w-0 flex-1 rounded-md border border-border-strong bg-black/10 px-2.5 font-mono text-xs text-text outline-none placeholder:text-text-dim" />
            <button type="submit" disabled={!texto.trim()} className="flex h-8 items-center gap-1 rounded-md border border-border-strong px-3 text-xs text-text hover:bg-surface-hover disabled:opacity-50">
              <Plus className="size-3.5" />Liberar
            </button>
          </form>
          <div className="flex flex-wrap items-center gap-1.5 px-1">
            <span className="text-xs text-text-dim">{origem ? `Sugestões para ${hostOf(urlAtual!)}:` : 'Caminhos comuns (complete o servidor):'}</span>
            {QUERY_PRESETS.map((p) => (
              <button key={p.caminho} type="button" title={p.dica}
                onClick={() => (origem ? adicionar(`${origem}${p.caminho}`, p.nome) : setTexto(`https://<servidor>${p.caminho}`))}
                className="rounded-full border border-border-strong px-2 py-0.5 text-xs text-text-muted hover:bg-surface-hover hover:text-text">
                {p.nome}
              </button>
            ))}
          </div>
        </Section>

        <Section title="Arquivos e dados pessoais">
          <Group>
            <Row icon={<Download />} label="Agentes podem baixar arquivos" chevron={false} onClick={() => void salvar({ ...atual, baixar: !atual.baixar })}
              sub="Planilhas, PDFs e logs de anexos vão para a pasta da conversa, cada um com a sua aprovação no chat. Fora do nível Só leitura.">
              <Switch checked={atual.baixar} onChange={(v) => void salvar({ ...atual, baixar: v })} label="Agentes podem baixar arquivos" />
            </Row>
            <Row icon={<EyeOff />} label="Mascarar dados pessoais" chevron={false} onClick={() => void salvar({ ...atual, mascarar: !atual.mascarar })}
              sub="Troca CPF, CNPJ, PIS, e-mails e tokens no texto que o navegador devolve aos agentes. Imagens e arquivos baixados não são mascarados.">
              <Switch checked={atual.mascarar} onChange={(v) => void salvar({ ...atual, mascarar: v })} label="Mascarar dados pessoais" />
            </Row>
          </Group>
        </Section>
        {erro && <p className="text-xs text-danger-text">{erro}</p>}
      </div>
    </Dialog>
  );
}
