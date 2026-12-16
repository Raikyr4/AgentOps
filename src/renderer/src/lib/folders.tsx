import { createContext, useContext } from 'react';
import type { AgentFolderInfo, Project } from '../../../shared/api';

// Pastas de agentes: cada agente, skill e workflow mora numa pasta (a de um projeto ou a de um
// repositório da equipe), dentro de .agentops/. A lista vem do processo principal; as telas leem daqui.

interface FoldersState {
  folders: AgentFolderInfo[];
  projects: Project[];
  /** Relê a lista (depois de cadastrar uma pasta nova). */
  reload: () => Promise<void>;
}

const FoldersContext = createContext<FoldersState>({ folders: [], projects: [], reload: async () => {} });
export const FoldersProvider = FoldersContext.Provider;
export const useFolders = () => useContext(FoldersContext);

const isWin = navigator.userAgent.includes('Windows');
const norm = (p: string) => {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '');
  return isWin ? s.toLowerCase() : s;
};
export function samePath(a?: string, b?: string): boolean {
  return !!a && !!b && norm(a) === norm(b);
}

export interface FolderOption {
  pasta: string;
  nome: string;
  /** Já está na lista de pastas de agentes (senão, é um projeto que entra na lista ao gravar). */
  registrada: boolean;
  /** Onde os arquivos ficam dentro da pasta. */
  local: string;
}

/** Pastas onde dá para criar: as da lista e as dos projetos que ainda não estão nela. */
export function folderOptions(folders: AgentFolderInfo[], projects: Project[]): FolderOption[] {
  const lista: FolderOption[] = folders
    .filter((f) => f.existe)
    .map((f) => ({ pasta: f.pasta, nome: f.nome, registrada: true, local: f.local }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
  for (const p of [...projects].sort((a, b) => a.nome.localeCompare(b.nome))) {
    if (!lista.some((o) => samePath(o.pasta, p.pasta))) lista.push({ pasta: p.pasta, nome: p.nome, registrada: false, local: '.agentops' });
  }
  return lista;
}

/** Nome curto de uma pasta para listas e etiquetas. */
export function folderLabel(folders: AgentFolderInfo[], projects: Project[], pasta?: string): string {
  if (!pasta) return '';
  return folders.find((f) => samePath(f.pasta, pasta))?.nome
    ?? projects.find((p) => samePath(p.pasta, pasta))?.nome
    ?? pasta.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? pasta;
}

/**
 * Caminho do arquivo para mostrar: "pasta / .agentops/agents/x.md". `rel` pode vir relativo à pasta
 * (o `local` de um item lido) ou à raiz de gravação (item novo: "agents/x.md").
 */
export function displayPath(folders: AgentFolderInfo[], projects: Project[], pasta: string | undefined, rel: string): string {
  if (!pasta) return rel;
  const local = folders.find((f) => samePath(f.pasta, pasta))?.local ?? '.agentops';
  const prefixo = local === '.' || rel.startsWith(`${local}/`) ? '' : `${local}/`;
  return `${folderLabel(folders, projects, pasta)} / ${prefixo}${rel}`;
}

/** Pasta sugerida para um item novo: a escolhida antes, senão a primeira da lista, senão a de um projeto. */
export function defaultFolder(folders: AgentFolderInfo[], projects: Project[], preferida?: string): string | undefined {
  const opcoes = folderOptions(folders, projects);
  return opcoes.find((o) => samePath(o.pasta, preferida))?.pasta ?? opcoes.find((o) => o.registrada)?.pasta ?? opcoes[0]?.pasta;
}

/** Itens vistos de uma pasta: os dela primeiro e, de nomes repetidos, só o primeiro (como o runner resolve). */
export function scoped<T extends { nome: string; origem?: string }>(list: T[], pasta?: string): T[] {
  const ordenada = pasta ? [...list.filter((x) => samePath(x.origem, pasta)), ...list.filter((x) => !samePath(x.origem, pasta))] : list;
  const vistos = new Set<string>();
  return ordenada.filter((x) => (vistos.has(x.nome) ? false : (vistos.add(x.nome), true)));
}

/** O agente ou workflow de um alvo de conversa (com a pasta, quando o alvo diz qual). */
export function findItem<T extends { nome: string; origem?: string }>(list: T[] | undefined, nome: string, pasta?: string): T | undefined {
  if (!list) return undefined;
  return (pasta && list.find((x) => x.nome === nome && samePath(x.origem, pasta))) || list.find((x) => x.nome === nome);
}
