import { ChevronDown, Folder, FolderGit2, FolderPlus } from 'lucide-react';
import { errMsg } from '@/lib/utils';
import { folderOptions, samePath, useFolders } from '@/lib/folders';
import { Field } from './ui/input';
import { MenuContent, MenuItem, MenuLabel, MenuRoot, MenuSeparator, MenuTrigger } from './ui/menu';

/**
 * Pasta onde um agente, skill ou workflow mora (em .agentops/ dentro dela). Escolhida ao criar;
 * depois fica fixa: para mudar de pasta, crie de novo na outra.
 */
export function FolderSelect({ value, onChange, fixed, what, onError }: {
  value?: string;
  onChange: (pasta: string) => void;
  fixed?: boolean;
  /** "o agente", "a skill", "o workflow". */
  what: string;
  onError?: (msg: string) => void;
}) {
  const { folders, projects, reload } = useFolders();
  const opcoes = folderOptions(folders, projects);
  const atual = opcoes.find((o) => samePath(o.pasta, value));
  const registradas = opcoes.filter((o) => o.registrada);
  const projetos = opcoes.filter((o) => !o.registrada);

  const outra = async () => {
    const pasta = await window.agentops.pickFolder(`Pasta onde ${what} vai ficar`);
    if (!pasta) return;
    try {
      const f = await window.agentops.addAgentFolder(pasta);
      await reload();
      onChange(f.pasta);
    } catch (err) {
      onError?.(errMsg(err));
    }
  };

  const hint = fixed
    ? 'Onde o arquivo mora. Para levar a outra pasta, crie de novo lá.'
    : `${atual?.local === '.' ? 'O arquivo fica na raiz desta pasta (repositório da equipe).' : 'O arquivo fica em .agentops/ dentro da pasta.'} Pela aba Agentes, ${what === 'o agente' ? 'o agente trabalha nessa pasta' : 'os agentes trabalham nessa pasta'}. Numa pasta com Git, dá para compartilhar com Enviar.`;

  const caixa = (
    <span className="flex h-[38px] w-full items-center gap-2.5 rounded-md border border-border-strong bg-black/10 px-[11px] text-left">
      {atual?.registrada ? <FolderGit2 className="size-4 shrink-0 text-text-muted" /> : <Folder className="size-4 shrink-0 text-text-muted" />}
      <span className="min-w-0 flex-1 truncate text-md">
        {atual ? <>{atual.nome} <span className="ml-1 font-mono text-xs text-text-muted">{value}</span></> : <span className="text-text-dim">Escolher pasta…</span>}
      </span>
      {!fixed && <ChevronDown className="size-4 shrink-0 text-text-muted" />}
    </span>
  );

  if (fixed) return <Field label="Pasta" hint={hint}>{caixa}</Field>;
  return (
    <Field label="Pasta" hint={hint}>
      <MenuRoot>
        <MenuTrigger asChild>
          <button type="button" className="w-full rounded-md outline-none focus-visible:ring-1 focus-visible:ring-border-strong">{caixa}</button>
        </MenuTrigger>
        <MenuContent className="w-[var(--radix-dropdown-menu-trigger-width)]">
          {registradas.length > 0 && <MenuLabel>Pastas de agentes</MenuLabel>}
          {registradas.map((o) => (
            <MenuItem key={o.pasta} icon={<FolderGit2 />} checked={samePath(o.pasta, value)} hint={<span className="font-mono">{shortPath(o.pasta)}</span>} onSelect={() => onChange(o.pasta)}>{o.nome}</MenuItem>
          ))}
          {projetos.length > 0 && <MenuLabel>Projetos</MenuLabel>}
          {projetos.map((o) => (
            <MenuItem key={o.pasta} icon={<Folder />} checked={samePath(o.pasta, value)} hint={<span className="font-mono">{shortPath(o.pasta)}</span>} onSelect={() => onChange(o.pasta)}>{o.nome}</MenuItem>
          ))}
          {opcoes.length > 0 && <MenuSeparator />}
          <MenuItem icon={<FolderPlus />} onSelect={() => void outra()}>Outra pasta…</MenuItem>
        </MenuContent>
      </MenuRoot>
    </Field>
  );
}

/** Últimas duas partes do caminho, para caber na linha do menu. */
function shortPath(p: string): string {
  const partes = p.split(/[\\/]/).filter(Boolean);
  return partes.length > 2 ? `…/${partes.slice(-2).join('/')}` : p;
}
