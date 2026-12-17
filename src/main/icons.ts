// IPC dos ícones escolhidos (por erro, por tipo de erro e por cliente). Regras em src/core/icons.ts.

import type { Store } from '../core/db.ts';
import { normalizePrefs, withClientIcon, withErrorIcon } from '../core/icons.ts';
import type { ClientIcon, IconPrefs } from '../shared/icons.ts';

const KEY = 'icones';

export function iconsModule(deps: { store: Store }) {
  const { store } = deps;
  // Lido uma vez; cada mudança grava nos ajustes e devolve a lista inteira para a interface.
  let cache: IconPrefs | undefined;
  const prefs = (): IconPrefs => (cache ??= normalizePrefs(store.getSetting<unknown>(KEY)));
  const save = (p: IconPrefs): IconPrefs => {
    const limpo = normalizePrefs(p);
    store.setSetting(KEY, limpo);
    cache = limpo;
    return limpo;
  };

  return {
    handlers: {
      iconPrefs: () => prefs(),
      setErrorIcon: (alvo: { assinatura?: string; tipo?: string; categoria?: string }, icone: string | null) => save(withErrorIcon(prefs(), alvo, icone)),
      setClientIcon: (cliente: string, escolha: ClientIcon | null) => save(withClientIcon(prefs(), cliente, escolha)),
    },
  };
}
