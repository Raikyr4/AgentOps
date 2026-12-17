import { useRef, useState, type CSSProperties } from 'react';
import { ImageUp, Loader2, Pencil, Trash2 } from 'lucide-react';
import { clientInitials, type IconGroup } from '../../../../shared/icons';
import { cn, errMsg } from '@/lib/utils';
import { CLIENT_IMAGE_ACCEPT, iconComponent, imageFileToDataUrl, setClientIcon, useIconPrefs } from '@/lib/icons';
import { colorOf } from '../ui/face';
import { Button } from '../ui/button';
import { IconPicker } from './IconPicker';

// Marca de um cliente: a imagem escolhida, senão o ícone escolhido, senão as iniciais numa cor tirada do nome.
// `cliente` é a chave de `clientIconKey` (src/shared/icons.ts).

const GRUPOS_CLIENTE: IconGroup[] = ['cliente', 'negocio', 'infra', 'dados', 'erro'];

/** Fundo e texto das iniciais: a cor do nome (paleta dos rostos), clara sobre um fundo fechado. */
function tom(nome: string): CSSProperties {
  const cor = colorOf(`cliente:${nome}`);
  return {
    background: `color-mix(in srgb, ${cor} 24%, var(--surface))`,
    color: `color-mix(in srgb, ${cor} 62%, white)`,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${cor} 38%, transparent)`,
  };
}

/** Só as iniciais (o que aparece sem escolha). */
export function InitialsBadge({ nome, size = 24, className }: { nome?: string; size?: number; className?: string }) {
  const iniciais = clientInitials(nome);
  return (
    <span aria-hidden className={cn('inline-flex shrink-0 select-none items-center justify-center font-semibold leading-none tracking-tight', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), fontSize: Math.max(9, Math.round(size * (iniciais.length > 1 ? 0.38 : 0.46))), ...tom(nome ?? '') }}>
      {iniciais}
    </span>
  );
}

/** Imagem, ícone ou iniciais de um cliente. */
export function ClientBadge({ cliente, nome, size = 24, className }: {
  /** Chave de `clientIconKey`. */
  cliente: string;
  /** Nome mostrado (para as iniciais, a cor e o título). */
  nome?: string;
  size?: number;
  className?: string;
}) {
  const prefs = useIconPrefs();
  const escolha = prefs.clientes[cliente];
  const raio = Math.round(size * 0.28);
  if (escolha?.imagem) {
    return (
      <img src={escolha.imagem} alt="" title={nome} draggable={false}
        className={cn('shrink-0 bg-black/20 object-cover', className)} style={{ width: size, height: size, borderRadius: raio }} />
    );
  }
  const Icon = iconComponent(escolha?.icone);
  if (Icon) {
    return (
      <span title={nome} className={cn('inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size, borderRadius: raio, ...tom(nome ?? '') }}>
        <Icon aria-hidden style={{ width: Math.round(size * 0.56), height: Math.round(size * 0.56) }} />
      </span>
    );
  }
  return <span title={nome} className="inline-flex shrink-0"><InitialsBadge nome={nome} size={size} className={className} /></span>;
}

/**
 * A marca do cliente como botão: abre o seletor de ícone, com "Enviar imagem" (PNG, JPEG ou WebP até 2 MB,
 * reduzida para 96x96) e "Remover" (volta às iniciais).
 */
export function ClientIconEditor({ cliente, nome, size = 40 }: { cliente: string; nome?: string; size?: number }) {
  const prefs = useIconPrefs();
  const escolha = prefs.clientes[cliente];
  const [aberto, setAberto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string>();
  const arquivo = useRef<HTMLInputElement>(null);

  const abrir = (v: boolean) => {
    if (enviando) return;
    if (v) setFalha(undefined);
    setAberto(v);
  };

  async function salvar(acao: () => Promise<void>) {
    try {
      setFalha(undefined);
      await acao();
      setAberto(false);
    } catch (e) {
      setFalha(errMsg(e));
      setAberto(true);
    }
  }

  async function enviar(f: File) {
    setEnviando(true);
    try {
      await salvar(async () => setClientIcon(cliente, { imagem: await imageFileToDataUrl(f) }));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <>
      {/* Fora do popover: o seletor de arquivos tira o foco da janela e o popover pode fechar. */}
      <input ref={arquivo} type="file" accept={CLIENT_IMAGE_ACCEPT} className="hidden" tabIndex={-1} aria-hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void enviar(f); }} />
      <IconPicker
        open={aberto}
        onOpenChange={abrir}
        value={escolha?.icone}
        onChange={(icone) => void salvar(() => setClientIcon(cliente, icone ? { icone } : null))}
        grupos={GRUPOS_CLIENTE}
        titulo={<span className="block truncate">Ícone de {nome || 'cliente'}</span>}
        padrao={{
          rotulo: 'Iniciais',
          detalhe: 'O padrão, sem ícone nem imagem',
          preview: <InitialsBadge nome={nome} size={24} />,
          ativo: !escolha,
        }}
        footer={
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="secondary" disabled={enviando} onClick={() => arquivo.current?.click()}>
                {enviando ? <Loader2 className="animate-spin" /> : <ImageUp />}{escolha?.imagem ? 'Trocar imagem' : 'Enviar imagem'}
              </Button>
              {escolha && (
                <Button size="sm" variant="ghost" disabled={enviando} onClick={() => void salvar(() => setClientIcon(cliente, null))}>
                  <Trash2 />Remover
                </Button>
              )}
            </div>
            <p className="text-[11px] text-text-dim">PNG, JPEG ou WebP até 2 MB. A imagem fica quadrada, com 96 px.</p>
            {falha && <p role="alert" className="text-xs text-danger-text">{falha}</p>}
          </div>
        }
      >
        <button aria-label={`Trocar o ícone de ${nome || 'cliente'}`} title="Trocar o ícone ou a imagem"
          className="group relative shrink-0 rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
          <ClientBadge cliente={cliente} nome={nome} size={size} />
          <span aria-hidden className="absolute -bottom-1 -right-1 flex size-[18px] items-center justify-center rounded-full border border-border-strong bg-surface-raised text-text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[state=open]:opacity-100">
            <Pencil className="size-2.5" />
          </span>
        </button>
      </IconPicker>
    </>
  );
}
