import { FolderPlus, Loader2, RefreshCw, Server, Sparkles, Store, Users } from 'lucide-react';
import type { HubTipo } from '../../../../shared/api';
import { HUB_TXT, hubTab, plural, useHub } from '@/lib/hub';
import { ListHeading, ListRow, Empty, type Selection } from '../Sidebar';
import { ProductAvatar } from './parts';

/** Lista lateral da subaba Hub (de Agentes ou de Skills): vitrine, "meus no hub" e as pastas de produto. */
export function HubList({ tipo, sel, onSelect, match, onNewProduct, onServer }: {
  tipo: HubTipo;
  sel: Selection;
  onSelect: (s: Selection) => void;
  match: (...xs: (string | undefined)[]) => boolean;
  onNewProduct: () => void;
  /** Janela do servidor do hub. */
  onServer: () => void;
}) {
  const hub = useHub();
  const T = HUB_TXT[tipo];
  const st = hub.status;
  const go = (hubKey: string) => onSelect({ tab: hubTab(tipo), hubKey });
  const k = sel.hubKey ?? 'inicio';
  const produtos = hub.produtos.filter((p) => match(p.nome, p.descricao, p.id));
  const total = hub.produtos.reduce((s, p) => s + p.por[tipo].itens, 0);
  const meusInst = new Set(hub.instalados.filter((i) => i.tipo === tipo).map((i) => i.id)).size;
  const novas = hub.atualizacoes.filter((i) => i.tipo === tipo).length;

  return (
    <>
      <ListRow
        active={k === 'inicio'}
        onClick={() => go('inicio')}
        avatar={(
          <span className="flex size-[46px] shrink-0 items-center justify-center rounded-full text-accent-text"
            style={{ background: 'color-mix(in srgb, var(--accent) 18%, var(--surface))', boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--accent) 32%, transparent)' }}>
            {tipo === 'skill' ? <Sparkles className="size-5" /> : <Store className="size-5" />}
          </span>
        )}
        busy={hub.carregando && !st}
        title="Vitrine"
        preview={!st ? 'Conectando...' : st.ok ? `${plural(total, T.um, T.varios)} · ${hub.produtos.length} pastas` : st.configurado ? 'Servidor fora do ar' : 'Nenhum hub conectado'}
      />
      <ListRow
        active={k === 'meus'}
        onClick={() => go('meus')}
        avatar={<span className="flex size-[46px] items-center justify-center rounded-full bg-surface text-text-muted"><Users className="size-5" /></span>}
        title="Meus no hub"
        tag={novas ? plural(novas, 'nova', 'novas') : undefined}
        tagClassName="bg-accent/20 text-accent-text"
        preview={meusInst ? `${plural(meusInst, tipo === 'skill' ? 'instalada' : 'instalado', tipo === 'skill' ? 'instaladas' : 'instalados')} nesta máquina` : tipo === 'skill' ? 'Publicadas e instaladas' : 'Publicados e instalados'}
      />

      {st && !st.configurado ? (
        <div className="mx-1 mt-3 flex flex-col gap-2 rounded-md bg-surface p-2.5 text-xs text-text-muted">
          <span className="flex items-center gap-1.5 font-medium text-text"><Server className="size-3.5" /> Conecte o hub do seu time</span>
          <span>Um servidor opcional para publicar e instalar agentes e skills entre colegas.</span>
          <span><button onClick={onServer} className="flex h-6 items-center rounded-full bg-light px-2.5 font-medium text-light-fg hover:bg-white">Conectar a um hub</button></span>
        </div>
      ) : st && !st.ok ? (
        <div className="mx-1 mt-3 flex flex-col gap-2 rounded-md bg-danger/8 p-2.5 text-xs text-text-muted">
          <span className="flex items-center gap-1.5 font-medium text-danger-text"><Server className="size-3.5" /> Sem conexão com o hub</span>
          <span className="line-clamp-3" title={st.erro}>{st.erro}</span>
          <span className="flex gap-1.5">
            <button onClick={() => void hub.reload()} className="flex h-6 items-center gap-1 rounded-full bg-surface px-2 text-text hover:bg-surface-hover">
              {hub.carregando ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} Tentar de novo
            </button>
            <button onClick={onServer} className="flex h-6 items-center rounded-full px-2 text-text-muted hover:bg-surface-hover hover:text-text">Servidor</button>
          </span>
        </div>
      ) : st?.ok && (
        <>
          <ListHeading>Pastas dos produtos · {produtos.length}</ListHeading>
          {!produtos.length && <Empty>Nenhuma pasta com esse nome.</Empty>}
          {produtos.map((p) => {
            const c = p.por[tipo];
            return (
              <ListRow
                key={p.id}
                active={k === `p:${p.id}`}
                onClick={() => go(`p:${p.id}`)}
                avatar={<ProductAvatar id={p.id} nome={p.nome} size={46} className="rounded-full" />}
                title={p.nome}
                tag={c.itens ? String(c.itens) : undefined}
                preview={c.itens ? `${plural(c.itens, T.um, T.varios)} · ${plural(c.instalacoes, 'instalação', 'instalações')}` : p.descricao ?? T.nenhumAinda}
              />
            );
          })}
          <button onClick={onNewProduct} className="mt-1 flex h-7 w-full items-center gap-1.5 rounded-md pl-2 text-xs text-text-dim hover:text-text">
            <FolderPlus className="size-3.5" /> Nova pasta de produto
          </button>
        </>
      )}
    </>
  );
}
