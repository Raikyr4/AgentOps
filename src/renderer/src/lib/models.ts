import { useEffect, useState } from 'react';
import type { EngineName, ModelInfo } from '../../../shared/api';

// Catálogo de modelos de cada motor (vem do CLI oficial, pelo processo principal).
// Fica num único lugar e todo seletor lê daqui.

type Catalog = Record<EngineName, ModelInfo[]>;

let catalog: Catalog = { claude: [], codex: [] };
let loading: Promise<void> | null = null;
const listeners = new Set<(c: Catalog) => void>();

function publish(c: Catalog) {
  catalog = c;
  listeners.forEach((fn) => fn(c));
}

export function loadModels(atualizar = false): Promise<void> {
  if (loading && !atualizar) return loading;
  loading = window.agentops.models(atualizar).then(publish, () => undefined);
  return loading;
}

export function useModels(): Catalog {
  const [c, setC] = useState(catalog);
  useEffect(() => {
    listeners.add(setC);
    void loadModels();
    return () => void listeners.delete(setC);
  }, []);
  return c;
}

export const EFFORT_LABEL: Record<string, string> = {
  none: 'Nenhum', minimal: 'Mínimo', low: 'Baixo', medium: 'Médio', high: 'Alto', xhigh: 'Muito alto', max: 'Máximo', ultra: 'Ultra',
};
export const effortLabel = (e: string) => EFFORT_LABEL[e] ?? e.charAt(0).toUpperCase() + e.slice(1);

/** Acha o modelo pelo id (ou alias). O "padrão" do CLI é o que não tem id. */
export function findModel(list: ModelInfo[], id?: string): ModelInfo | undefined {
  if (!id) return list.find((m) => m.padrao);
  const low = id.toLowerCase();
  return list.find((m) => m.id === id)
    ?? list.find((m) => !m.padrao && m.nome.toLowerCase() === low)
    // "sonnet" quando o padrão do CLI é o Sonnet: a lista só traz "Padrão · Sonnet 4.6".
    ?? list.find((m) => m.padrao && m.versao?.toLowerCase().startsWith(low));
}

/** Nome curto para botões: "Opus 4.7", "GPT-5.5", ou o próprio id. */
export function modelLabel(list: ModelInfo[], id?: string): string {
  const m = findModel(list, id);
  if (!m) return id ?? 'Padrão';
  if (m.padrao) return id ? (m.versao ?? id) : m.versao ? `Padrão · ${m.versao}` : 'Padrão';
  return m.versao ? `${m.nome} ${m.versao}` : m.nome;
}
