import { createContext, useContext } from 'react';
import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react';
import { cn } from '@/lib/utils';

// Voltar, avançar e recarregar, como num navegador. O App guarda o histórico das telas visitadas
// (seleção, filtro e período dos logs) e o cabeçalho de cada tela mostra os botões.

export interface NavApi {
  podeVoltar: boolean;
  podeAvancar: boolean;
  voltar: () => void;
  avancar: () => void;
  recarregar: () => void;
  recarregando: boolean;
}

const NavContext = createContext<NavApi | null>(null);
export const NavProvider = NavContext.Provider;

const botao = 'no-drag flex size-8 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-hover hover:text-text disabled:pointer-events-none disabled:text-text-dim disabled:opacity-50';

/** Os três botões do topo. Fora do App (sem histórico) não aparecem. */
export function NavButtons({ className }: { className?: string }) {
  const nav = useContext(NavContext);
  if (!nav) return null;
  return (
    <div className={cn('flex shrink-0 items-center gap-0.5 self-center', className)} role="group" aria-label="Navegação">
      <button className={botao} onClick={nav.voltar} disabled={!nav.podeVoltar} title="Voltar (Alt+Seta para a esquerda)" aria-label="Voltar">
        <ArrowLeft className="size-[18px]" />
      </button>
      <button className={botao} onClick={nav.avancar} disabled={!nav.podeAvancar} title="Avançar (Alt+Seta para a direita)" aria-label="Avançar">
        <ArrowRight className="size-[18px]" />
      </button>
      <button className={botao} onClick={nav.recarregar} disabled={nav.recarregando} title="Recarregar esta tela (F5)" aria-label="Recarregar">
        <RotateCw className={cn('size-[17px]', nav.recarregando && 'animate-spin')} />
      </button>
    </div>
  );
}
