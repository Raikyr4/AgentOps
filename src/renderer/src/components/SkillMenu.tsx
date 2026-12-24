import { useEffect, useState, type ChangeEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Config } from '../../../shared/api';
import { cn } from '@/lib/utils';

/** Prefixo do plugin que leva os comandos de ~/.claude/commands ao turno (ponte de skills): `/comando` vale sem ele. */
const PLUGIN_DA_MAQUINA = 'claude-da-maquina:';

interface MenuItem { nome: string; descricao?: string; chave: string; doClaude?: boolean }

/**
 * Menu de skills do campo de mensagem: abre ao digitar `/` no começo de uma palavra.
 * A skill escolhida entra no texto como `/nome` e vale só para aquele pedido. `nativas`: as que o Claude Code
 * carregou no último turno (as do Claude da máquina e dos plugins), listadas depois das do AgentOps.
 */
export function useSkillMenu(
  config: Config | null,
  draft: string,
  setDraft: (s: string) => void,
  input: RefObject<HTMLTextAreaElement | null>,
  agentSkills?: string[],
  nativas?: string[],
): { onChange: (e: ChangeEvent<HTMLTextAreaElement>) => void; onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean; menu: ReactNode } {
  const [slash, setSlash] = useState<{ q: string; start: number } | null>(null);
  const [sel, setSel] = useState(0);
  const q = slash?.q.toLowerCase() ?? '';
  const doAgentOps: MenuItem[] = (config?.skills ?? []).map((k) => ({ nome: k.nome, descricao: k.descricao, chave: k.arquivo }));
  const conhecidas = new Set(doAgentOps.map((k) => k.nome.toLowerCase()));
  const doClaude: MenuItem[] = [...new Set((nativas ?? []).map((n) => (n.startsWith(PLUGIN_DA_MAQUINA) ? n.slice(PLUGIN_DA_MAQUINA.length) : n)))]
    .filter((n) => !conhecidas.has(n.toLowerCase()))
    .map((n) => ({ nome: n, chave: `claude:${n}`, doClaude: true }));
  const items = slash
    ? [...doAgentOps, ...doClaude].filter((k) => k.nome.toLowerCase().includes(q))
      .sort((a, b) => Number(b.nome.toLowerCase().startsWith(q)) - Number(a.nome.toLowerCase().startsWith(q)))
      .slice(0, 10)
    : [];

  const pick = (nome: string) => {
    const el = input.current;
    if (!slash || !el) return;
    const caret = el.selectionStart;
    const pos = slash.start + nome.length + 2;
    setDraft(`${draft.slice(0, slash.start)}/${nome} ${draft.slice(caret)}`);
    setSlash(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos); });
  };

  const onChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const caret = e.target.selectionStart;
    const m = /(?:^|\s)\/([\w.:-]*)$/.exec(e.target.value.slice(0, caret));
    setSlash(m ? { q: m[1]!, start: caret - m[1]!.length - 1 } : null);
    setSel(0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!slash || !items.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((i) => (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
      e.preventDefault();
      pick(items[Math.min(sel, items.length - 1)]!.nome);
      return true;
    }
    if (e.key === 'Escape') {
      setSlash(null);
      return true;
    }
    return false;
  };

  const menu = slash && items.length > 0 ? (
    <ul role="listbox" aria-label="Skills" className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[280px] overflow-auto rounded-card border border-border-strong bg-surface-raised p-1 shadow-2xl shadow-black/60">
      <li className="px-2 py-1 text-xs text-text-dim">Skills (valem só para este pedido)</li>
      {items.map((k, i) => (
        <li key={k.chave} role="option" aria-selected={i === sel}
          onMouseDown={(e) => { e.preventDefault(); pick(k.nome); }} onMouseEnter={() => setSel(i)}
          className={cn('flex cursor-pointer items-baseline gap-2 rounded-[10px] px-2 py-1.5 text-sm', i === sel && 'bg-surface-hover')}>
          <span className="shrink-0 font-medium">/{k.nome}</span>
          {k.descricao && <span className="min-w-0 flex-1 truncate text-xs text-text-muted">{k.descricao}</span>}
          {agentSkills?.includes(k.nome) && <span className="shrink-0 text-xs text-text-dim">do agente</span>}
          {k.doClaude && <span className="ml-auto shrink-0 text-xs text-text-dim">do Claude</span>}
        </li>
      ))}
    </ul>
  ) : null;

  return { onChange, onKeyDown, menu };
}

/** Skills que o Claude Code carregou no último turno (atualiza a cada turno do Claude). */
export function useNativeSkills(): string[] {
  const [nomes, setNomes] = useState<string[]>([]);
  useEffect(() => {
    let ativo = true;
    void window.agentops.nativeSkills().then((n) => { if (ativo && n.length) setNomes(n); }).catch(() => {});
    const off = window.agentops.onRunEvent((ev) => { if (ev.tipo === 'skills') setNomes(ev.nomes); });
    return () => { ativo = false; off(); };
  }, []);
  return nomes;
}
