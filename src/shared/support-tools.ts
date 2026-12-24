// Ferramentas da equipe: skills opcionais do time de suporte, com arquivos de apoio (scripts, guias, dados) que ficam
// em resources/support-tools/<id>/. O assistente "Montar o time de suporte" mostra uma por cartão; a escolhida vira a
// skill <id> na pasta de agentes e entra na lista de skills dos agentes que a usam. Regras puras (interface e gerador).

export interface SupportTool {
  /** Nome da skill e da pasta em resources/support-tools. */
  id: string;
  titulo: string;
  /** O que faz, numa frase (cartão do assistente e perfil da equipe). */
  resumo: string;
  /** Quando o agente usa (vai no frontmatter da skill). */
  descricao: string;
  /** Agentes do time que recebem a skill. */
  agentes: string[];
  /** O que precisa estar na máquina, além do AgentOps. */
  precisa: string[];
  /** Roda scripts Python (pede o nível Comandos). */
  python: boolean;
  /** Ícone do cartão. */
  icone: 'sql' | 'comparar' | 'xml' | 'requisitos';
  /** Arquivos de apoio que a equipe preenche: nunca são regravados, nem ao substituir a skill pela versão nova. */
  daEquipe?: string[];
}

export const SUPPORT_TOOLS: SupportTool[] = [
  {
    id: 'verificador-de-sql',
    titulo: 'Verificador de SQL',
    resumo: 'Confere o script T-SQL antes de ir ao DBA: comandos proibidos, rótulo, backup e transação na execução, tabelas e colunas que não existem.',
    descricao: 'Sempre antes de entregar um script SQL ao DBA (leitura, execução ou extração), e de novo depois de cada correção.',
    agentes: ['analista-de-chamados'],
    precisa: ['Python 3', 'scripts de banco no repositório (opcional)'],
    python: true,
    icone: 'sql',
    daEquipe: ['config.json', 'colunas_confirmadas.txt'],
  },
  {
    id: 'comparar-extracoes',
    titulo: 'Comparar extrações',
    resumo: 'Lê as planilhas devolvidas pelo DBA e compara produção com a base de simulação, registro a registro, separando a diferença prevista da real.',
    descricao: 'Quando o DBA devolve uma planilha grande, ou para provar que a base de simulação está igual à produção antes de reproduzir o caso.',
    agentes: ['analista-de-chamados'],
    precisa: ['Python 3'],
    python: true,
    icone: 'comparar',
  },
  {
    id: 'validar-xml-api',
    titulo: 'Validar XML da API',
    resumo: 'Valida requests SOAP contra o WSDL e a documentação do serviço: ordem dos campos, namespace, obrigatórios, enums e documentos.',
    descricao: 'Quando o chamado traz o XML enviado à API, quando um campo enviado "não gravou" ou para gerar o esqueleto de um request.',
    agentes: ['analista-de-chamados'],
    precisa: ['Python 3', 'WSDL dos serviços da equipe'],
    python: true,
    icone: 'xml',
    daEquipe: ['servicos/README.md', 'dados/enums.json', 'dados/enums_manual.json'],
  },
  {
    id: 'consultar-requisitos',
    titulo: 'Consultar requisitos',
    resumo: 'Busca a regra documentada nos repositórios de requisitos da equipe (Git ou SVN), com citação, para separar bug de comportamento esperado.',
    descricao: 'Quando é preciso saber o comportamento especificado, comparar o código ou o resultado do cliente com a regra, ou decidir se é bug.',
    agentes: ['analista-de-chamados', 'revisor-de-parecer'],
    precisa: ['Python 3', 'repositórios de requisitos em Git ou SVN'],
    python: true,
    icone: 'requisitos',
    daEquipe: ['repositorios.json', 'pastas.md'],
  },
];

/** Nome de exibição dos agentes do time que recebem ferramentas (cartões do assistente). */
export const SUPPORT_AGENT_TITLES: Record<string, string> = {
  'analista-de-chamados': 'Analista de chamados',
  'revisor-de-parecer': 'Revisor de parecer',
};

/** Prefixos que a opção "pedir aprovação antes de scripts Python" acrescenta à lista de aprovação de comandos. */
export const PYTHON_APPROVAL_PREFIXES = ['python', 'python3', 'py'];

export function supportTool(id: string): SupportTool | undefined {
  return SUPPORT_TOOLS.find((t) => t.id === id);
}

/** As ferramentas conhecidas, na ordem do catálogo (ids desconhecidos ficam de fora). */
export function knownTools(ids: string[]): SupportTool[] {
  return SUPPORT_TOOLS.filter((t) => ids.includes(t.id));
}

/** Skills das ferramentas escolhidas que um agente do time recebe. */
export function toolSkillsFor(agente: string, ids: string[]): string[] {
  return knownTools(ids).filter((t) => t.agentes.includes(agente)).map((t) => t.id);
}
