import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { BrowserState } from '../../../shared/api';

// Estado do navegador embutido (abas, agentes usando, favoritos). As abas moram no processo principal;
// a interface recebe o estado inteiro a cada mudança.

const BrowserContext = createContext<BrowserState | null>(null);

export function BrowserProvider({ children }: { children: ReactNode }) {
  const [estado, setEstado] = useState<BrowserState | null>(null);
  useEffect(() => {
    let vivo = true;
    void window.agentops.browserState().then((s) => vivo && setEstado(s)).catch(() => {});
    const off = window.agentops.onBrowserState((s) => setEstado(s));
    return () => { vivo = false; off(); };
  }, []);
  return <BrowserContext.Provider value={estado}>{children}</BrowserContext.Provider>;
}

export const useBrowser = () => useContext(BrowserContext);

/** Nome curto da ferramenta do navegador (mcp__agentops_navegador__abrir vira abrir). */
export function browserToolName(name: string): string | undefined {
  return /^mcp__agentops_navegador__(\w+)$/.exec(name)?.[1];
}

export const BROWSER_VERB: Record<string, string> = {
  abas: 'Vendo as abas', abrir: 'Abrindo a página', ler: 'Lendo a página', elementos: 'Olhando a página', captura: 'Olhando a tela',
  rolar: 'Rolando a página', historico: 'Navegando', requisicao: 'Consultando o site', esperar: 'Esperando a página', fechar_aba: 'Fechando a aba',
  clicar: 'Clicando', digitar: 'Digitando', escolher: 'Escolhendo', tecla: 'Teclando',
};
