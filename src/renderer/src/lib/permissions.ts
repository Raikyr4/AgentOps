import type { PermissionLevel } from '../../../shared/api';

export const PERMISSIONS: PermissionLevel[] = ['leitura', 'editar', 'comandos', 'total'];

export const PERMISSION_LABEL: Record<PermissionLevel, string> = {
  leitura: 'Só leitura',
  editar: 'Editar arquivos',
  comandos: 'Editar e rodar comandos',
  total: 'Total',
};

export const PERMISSION_HINT: Record<PermissionLevel, string> = {
  leitura: 'Lê o projeto, não muda nada.',
  editar: 'Edita arquivos na pasta do projeto. Comandos são negados no Claude Code.',
  comandos: 'Edita e roda comandos. Os prefixos sensíveis exigem aprovação a cada execução.',
  total: 'Executa com acesso total ao computador e sem as aprovações do AgentOps.',
};
