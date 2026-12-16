// Modelos de texto: o esqueleto de uma skill nova e a estrutura de um repositório da equipe criado do zero.

/** Conteúdo inicial de uma skill nova no formulário. Nome e descrição ficam no frontmatter, fora daqui. */
export const SKILL_SKELETON = `## Quando usar

Em que situações o agente deve seguir esta skill e quando ela não se aplica.

## Procedimento

1. Primeiro passo.
2. Segundo passo.
3. Como conferir que terminou.

## Regras

- O que sempre fazer.
- O que nunca fazer.

## Resultado esperado

O que o agente entrega no fim (resumo, arquivos alterados, comentário...).
`;

const README = `# Configuração do AgentOps

Agentes, skills e workflows da equipe. Cada dev conecta este repositório no AgentOps
e o botão **Carregar** traz as novidades (\`git pull\`).

\`\`\`
agents/      um arquivo .md por agente (frontmatter + instruções)
skills/      uma pasta por skill: skills/<nome>/SKILL.md, mais arquivos de apoio
workflows/   um arquivo .yaml por workflow (sequência de agentes)
\`\`\`

O jeito mais simples de criar e editar é pelas abas do próprio AgentOps, que gravam
os arquivos no formato certo. Depois é só enviar as mudanças.

Nada de contas, tokens ou dados pessoais aqui.
`;

/** Arquivos de um repositório novo, por caminho relativo. As pastas vazias levam um .gitkeep para entrar no Git. */
export const REPO_TEMPLATE: Record<string, string> = {
  'README.md': README,
  'agents/.gitkeep': '',
  'skills/.gitkeep': '',
  'workflows/.gitkeep': '',
};
