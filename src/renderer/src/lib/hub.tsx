import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { HubInstalled, HubItemSummary, HubProduct, HubStatus, HubTipo } from '../../../shared/api';
import { errMsg } from './utils';

// Hub do time (agentes e skills): o que a lista lateral e as telas do hub dividem (conexão, pastas de produto,
// instalados nesta máquina e a versão mais nova de cada item). Lido só quando o hub está aberto.

export interface HubState {
  status?: HubStatus;
  produtos: HubProduct[];
  instalados: HubInstalled[];
  /** Versão atual de cada agente e skill do hub (para "atualização disponível"). */
  versoes: Record<string, number>;
  carregando: boolean;
  erro?: string;
  reload: () => Promise<void>;
  /** Instalação mais recente de um agente ou skill nesta máquina (qualquer pasta). */
  instalado: (id: string) => HubInstalled | undefined;
  /** Agentes e skills instalados com versão nova no hub (cada tela filtra pelo tipo). */
  atualizacoes: HubInstalled[];
}

const HubContext = createContext<HubState>({
  produtos: [], instalados: [], versoes: {}, carregando: false, reload: async () => {}, instalado: () => undefined, atualizacoes: [],
});
export const useHub = () => useContext(HubContext);

/** `sinal`: quem está fora do provedor (o App) muda o número para reler (F5, publicar, trocar de servidor). */
export function HubProvider({ active, sinal = 0, children }: { active: boolean; sinal?: number; children: ReactNode }) {
  const [status, setStatus] = useState<HubStatus>();
  const [produtos, setProdutos] = useState<HubProduct[]>([]);
  const [instalados, setInstalados] = useState<HubInstalled[]>([]);
  const [versoes, setVersoes] = useState<Record<string, number>>({});
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string>();
  const pedido = useRef(0);
  const servidor = useRef<string | undefined>(undefined);

  const reload = useCallback(async () => {
    const n = ++pedido.current;
    setCarregando(true);
    try {
      const [st, inst] = await Promise.all([window.agentops.hubStatus(), window.agentops.hubInstalled()]);
      if (n !== pedido.current) return;
      setStatus(st);
      setInstalados(inst);
      // Outro servidor: as versões lidas do anterior não valem para ele.
      if (servidor.current !== st.url) setVersoes({});
      servidor.current = st.url;
      if (!st.ok) { setProdutos([]); return; }
      const [ps, agentes, skills] = await Promise.all([
        window.agentops.hubProducts(), window.agentops.hubItems('agente', { ordem: 'recentes' }), window.agentops.hubItems('skill', { ordem: 'recentes' }),
      ]);
      if (n !== pedido.current) return;
      setProdutos(ps);
      setVersoes(Object.fromEntries([...agentes, ...skills].map((a: HubItemSummary) => [a.id, a.versao])));
      setErro(undefined);
    } catch (err) {
      if (n === pedido.current) setErro(errMsg(err));
    } finally {
      if (n === pedido.current) setCarregando(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void reload();
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [active, reload, sinal]);

  const value = useMemo<HubState>(() => {
    const ultimo = new Map<string, HubInstalled>();
    for (const i of [...instalados].sort((a, b) => a.em - b.em)) ultimo.set(i.id, i);
    const atualizacoes = [...ultimo.values()].filter((i) => (versoes[i.id] ?? 0) > i.versao);
    return { status, produtos, instalados, versoes, carregando, erro, reload, instalado: (id) => ultimo.get(id), atualizacoes };
  }, [status, produtos, instalados, versoes, carregando, erro, reload]);

  return <HubContext.Provider value={value}>{children}</HubContext.Provider>;
}

/** Textos que mudam entre o hub de agentes e o de skills (com o gênero de cada um). */
export const HUB_TXT: Record<HubTipo, {
  um: string; varios: string; Um: string; titulo: string; publicar: string; nenhum: string; nenhumAinda: string;
  esteItem: string; primeiro: string; oItem: string; melhores: string;
}> = {
  agente: {
    um: 'agente', varios: 'agentes', Um: 'Agente', titulo: 'Hub de agentes', publicar: 'Publicar agente', nenhum: 'Nenhum agente',
    nenhumAinda: 'Nenhum agente ainda', esteItem: 'este agente', primeiro: 'o primeiro agente', oItem: 'o agente', melhores: 'Mais bem avaliados',
  },
  skill: {
    um: 'skill', varios: 'skills', Um: 'Skill', titulo: 'Hub de skills', publicar: 'Publicar skill', nenhum: 'Nenhuma skill',
    nenhumAinda: 'Nenhuma skill ainda', esteItem: 'esta skill', primeiro: 'a primeira skill', oItem: 'a skill', melhores: 'Mais bem avaliadas',
  },
};

/** Aba do app onde mora o hub de um tipo. */
export const hubTab = (tipo: HubTipo): 'agentes' | 'skills' => (tipo === 'skill' ? 'skills' : 'agentes');

/** "1 instalação", "3 instalações"; zero usa o plural ("0 agentes"). */
export function plural(n: number, um: string, varios: string): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
}

/** Cor da pasta de produto: um tom estável a partir do id. */
const TONS = ['#7c4dff', '#2f7fe6', '#17b3a3', '#22c377', '#efb428', '#e45206', '#df2986', '#e94741', '#9a55ef'];
export function productColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return TONS[h % TONS.length]!;
}

/** Monograma da pasta ("Vendas / Pedidos" → "VP", "MeuApp" → "MA"). */
export function productMonogram(nome: string): string {
  const palavras = nome.replace(/\(.*?\)/g, '').split(/[\s/]+/).filter((p) => p && !/^(de|da|do|e)$/i.test(p));
  if (palavras.length === 1) {
    const caps = palavras[0]!.match(/[A-Z]/g);
    return (caps && caps.length >= 2 ? caps.slice(0, 2).join('') : palavras[0]!.slice(0, 2)).toUpperCase();
  }
  return palavras.slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

/** "há 3 dias" a partir de milissegundos. */
export function since(ts: number): string {
  const min = Math.round((Date.now() - ts) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  if (d < 30) return d === 1 ? 'ontem' : `há ${d} dias`;
  const m = Math.round(d / 30);
  return m < 12 ? `há ${m} ${m === 1 ? 'mês' : 'meses'}` : new Date(ts).toLocaleDateString('pt-BR');
}
