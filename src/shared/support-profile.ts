// Perfil da equipe de suporte: o que muda de um produto para outro (endereços, logs, versão, banco, código e PR).
// O time de suporte gerado é o mesmo para todas as equipes; o perfil vira a skill `perfil-da-equipe`, que todo agente do
// time carrega. Regras puras: usadas pelo assistente da interface e pelo gerador no processo principal.

export const SUPPORT_PROFILE_SKILL = 'perfil-da-equipe';

export type SupportBoard = 'github' | 'azure' | 'jira' | 'nenhum';
export type SupportDatabase = 'sqlserver' | 'oracle' | 'postgres' | 'mysql' | 'outro';
export type SupportPrPlatform = 'github' | 'azure';

/** Um produto do catálogo da equipe (equipes que atendem vários produtos). */
export interface SupportProduct {
  /** Código curto (chave interna, costuma aparecer no nome do índice). */
  codigo: string;
  nome: string;
  /** Como o cliente chama o produto no chamado. */
  apelidos: string;
  /** Índices do Kibana (ou onde ficam os logs dele). */
  indices: string;
  repositorio: string;
  /** Outros produtos (códigos) que também devem ser olhados quando este é o do chamado. */
  depende: string;
  notas: string;
}

export const PRODUCT_FIELDS: { chave: keyof SupportProduct; rotulo: string; exemplo: string; mono?: boolean; linhas?: boolean }[] = [
  { chave: 'codigo', rotulo: 'Código', exemplo: 'vendas', mono: true },
  { chave: 'nome', rotulo: 'Nome', exemplo: 'Vendas / Pedidos' },
  { chave: 'apelidos', rotulo: 'Como o cliente chama', exemplo: 'vendas, pedidos, PDV, frente de caixa' },
  { chave: 'indices', rotulo: 'Índices dos logs', exemplo: 'logs-vendas-*', mono: true },
  { chave: 'repositorio', rotulo: 'Repositório', exemplo: 'https://github.com/organizacao/produto', mono: true },
  { chave: 'depende', rotulo: 'Depende de', exemplo: 'plataforma, estoque', mono: true },
  { chave: 'notas', rotulo: 'Observações', exemplo: 'Erros de login aparecem nos índices da plataforma...', linhas: true },
];

export const EMPTY_PRODUCT: SupportProduct = { codigo: '', nome: '', apelidos: '', indices: '', repositorio: '', depende: '', notas: '' };

export interface SupportProfile {
  produto: string;
  // Chamados e consultas
  chamados: string;
  kibana: string;
  indice: string;
  campoMensagem: string;
  campoVersao: string;
  campoCliente: string;
  logsNotas: string;
  grafana: string;
  portalVersoes: string;
  quadro: SupportBoard;
  quadroUrl: string;
  banco: SupportDatabase;
  bases: string;
  regras: string;
  outrasFontes: string;
  // Código e versão
  repositorio: string;
  linguagem: string;
  framework: string;
  arquivoVersao: string;
  marcoVersao: string;
  linhas: string;
  build: string;
  testes: string;
  // Correção e PR
  plataforma: SupportPrPlatform;
  base: string;
  branch: string;
  protegidas: string;
  commit: string;
  tituloPr: string;
  revisores: string;
  modeloPr: string;
  /** Catálogo, para equipes que atendem vários produtos. Vazio: um produto só (os campos acima). */
  produtos: SupportProduct[];
  /** Ferramentas da equipe escolhidas no assistente (ids de SUPPORT_TOOLS). */
  ferramentas: string[];
}

/** Campos de texto do formulário (o catálogo de produtos e as ferramentas têm editor próprio). */
export type ProfileKey = Exclude<keyof SupportProfile, 'produtos' | 'ferramentas'>;
export type ProfileSection = 'fontes' | 'codigo' | 'pr';

export interface ProfileField {
  chave: ProfileKey;
  rotulo: string;
  dica?: string;
  exemplo?: string;
  secao: ProfileSection;
  /** texto: uma linha; linhas: várias linhas; opcoes: escolha numa lista. */
  tipo: 'texto' | 'linhas' | 'opcoes';
  opcoes?: { valor: string; rotulo: string }[];
  /** Campo técnico em fonte monoespaçada (endereços, caminhos, comandos). */
  mono?: boolean;
  /** Mostra o campo só quando a condição vale (ex.: índice só com Kibana). */
  quando?: (p: SupportProfile) => boolean;
}

export const PROFILE_SECTIONS: { id: ProfileSection; titulo: string; dica: string }[] = [
  { id: 'fontes', titulo: 'Chamados e consultas', dica: 'Onde o analista lê o chamado, os logs, a versão do cliente, o quadro do desenvolvimento e o banco.' },
  { id: 'codigo', titulo: 'Código e versão', dica: 'O repositório do produto, como achar a versão no código e como compilar e testar.' },
  { id: 'pr', titulo: 'Correção e PR', dica: 'Convenções da equipe para o branch, o commit e o pull request da correção.' },
];

const BOARDS: { valor: SupportBoard; rotulo: string }[] = [
  { valor: 'github', rotulo: 'Issues do GitHub' },
  { valor: 'azure', rotulo: 'Azure DevOps' },
  { valor: 'jira', rotulo: 'Jira' },
  { valor: 'nenhum', rotulo: 'Nenhum' },
];
const DATABASES: { valor: SupportDatabase; rotulo: string }[] = [
  { valor: 'sqlserver', rotulo: 'SQL Server' },
  { valor: 'oracle', rotulo: 'Oracle' },
  { valor: 'postgres', rotulo: 'PostgreSQL' },
  { valor: 'mysql', rotulo: 'MySQL' },
  { valor: 'outro', rotulo: 'Outro' },
];
const PLATFORMS: { valor: SupportPrPlatform; rotulo: string }[] = [
  { valor: 'github', rotulo: 'GitHub (gh pr create)' },
  { valor: 'azure', rotulo: 'Azure Repos (az repos pr create)' },
];

export const DATABASE_LABEL: Record<SupportDatabase, string> = Object.fromEntries(DATABASES.map((d) => [d.valor, d.rotulo])) as Record<SupportDatabase, string>;
export const BOARD_LABEL: Record<SupportBoard, string> = Object.fromEntries(BOARDS.map((d) => [d.valor, d.rotulo])) as Record<SupportBoard, string>;

export const PROFILE_FIELDS: ProfileField[] = [
  { chave: 'produto', rotulo: 'Produto', secao: 'fontes', tipo: 'texto', exemplo: 'Vendas', dica: 'Nome que aparece nas skills e nos agentes.' },
  { chave: 'chamados', rotulo: 'Sistema de chamados', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'https://empresa.zendesk.com', dica: 'Endereço do Zendesk (ou de outro sistema). O agente lê com o navegador do AgentOps, logado por você.' },
  { chave: 'kibana', rotulo: 'Kibana', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'https://kibana.empresa.com', dica: 'Vazio se a equipe não usa. Os erros coletados na aba Logs também chegam pelas ferramentas logs_*.' },
  { chave: 'indice', rotulo: 'Índice dos erros', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'logs-erros-*', quando: (p) => !!p.kibana },
  { chave: 'campoMensagem', rotulo: 'Campo da mensagem', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'message', quando: (p) => !!p.kibana },
  { chave: 'campoVersao', rotulo: 'Campo da versão', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'service.version', quando: (p) => !!p.kibana },
  { chave: 'campoCliente', rotulo: 'Campo do cliente', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'labels.tenant', quando: (p) => !!p.kibana },
  { chave: 'logsNotas', rotulo: 'Pegadinhas dos logs', secao: 'fontes', tipo: 'linhas', exemplo: 'Horário em UTC; retenção de 30 dias; o mesmo registro aparece duas vezes...', quando: (p) => !!p.kibana },
  { chave: 'grafana', rotulo: 'Grafana', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'https://grafana.empresa.com', dica: 'Lentidão, avisos e métricas que não viram erro. Vazio se não usa.' },
  { chave: 'portalVersoes', rotulo: 'Versão de cada cliente', secao: 'fontes', tipo: 'linhas', exemplo: 'Portal https://... (data.json com tenant e versão) ou campo do log', dica: 'De onde sai a versão que o cliente usa hoje.' },
  { chave: 'quadro', rotulo: 'Quadro do desenvolvimento', secao: 'fontes', tipo: 'opcoes', opcoes: BOARDS },
  { chave: 'quadroUrl', rotulo: 'Endereço do quadro', secao: 'fontes', tipo: 'texto', mono: true, exemplo: 'https://github.com/organizacao', quando: (p) => p.quadro !== 'nenhum' },
  { chave: 'banco', rotulo: 'Banco de dados', secao: 'fontes', tipo: 'opcoes', opcoes: DATABASES },
  { chave: 'bases', rotulo: 'Bases e ambientes', secao: 'fontes', tipo: 'linhas', exemplo: 'Uma base por cliente (<cliente>_prd); base administrativa admin; PRD e HML', dica: 'Como as bases se chamam. O SQL é escrito pelo agente e rodado pelo DBA.' },
  { chave: 'regras', rotulo: 'Regra de negócio documentada', secao: 'fontes', tipo: 'linhas', exemplo: 'Requisitos em https://github.com/org/requisitos (IDs RN-n); manuais em ...', dica: 'Fonte do comportamento esperado: requisitos, manuais, legislação.' },
  { chave: 'outrasFontes', rotulo: 'Outras fontes e ferramentas', secao: 'fontes', tipo: 'linhas', exemplo: 'Histórico antigo no Azure DevOps (só leitura); ambiente de simulação...', dica: 'Tudo que a equipe consulta e não cabe acima.' },

  { chave: 'repositorio', rotulo: 'Repositório do código', secao: 'codigo', tipo: 'texto', mono: true, exemplo: 'organizacao/produto', dica: 'Organização ou organização/repositório. O agente confere o remoto antes de mexer.' },
  { chave: 'linguagem', rotulo: 'Linguagem', secao: 'codigo', tipo: 'texto', exemplo: 'C# / .NET' },
  { chave: 'framework', rotulo: 'Frames de terceiros no stack', secao: 'codigo', tipo: 'texto', mono: true, exemplo: 'System., Microsoft., Newtonsoft.', dica: 'Prefixos ignorados ao seguir o stack trace até o código próprio.' },
  { chave: 'arquivoVersao', rotulo: 'Arquivo de versão', secao: 'codigo', tipo: 'texto', mono: true, exemplo: 'src/Produto/Properties/AssemblyInfo.cs', dica: 'O commit que grava a versão nele é o marco de cada versão.' },
  { chave: 'marcoVersao', rotulo: 'Trecho que grava a versão', secao: 'codigo', tipo: 'texto', mono: true, exemplo: 'AssemblyFileVersion("<versão>")', quando: (p) => !!p.arquivoVersao },
  { chave: 'linhas', rotulo: 'Linhas de versão e branches', secao: 'codigo', tipo: 'linhas', exemplo: 'release/* para clientes; main para a próxima versão...', dica: 'Como ler o número da versão e em qual branch cada linha vive.' },
  { chave: 'build', rotulo: 'Comando de build', secao: 'codigo', tipo: 'texto', mono: true, exemplo: 'dotnet build Produto.sln' },
  { chave: 'testes', rotulo: 'Comando de testes', secao: 'codigo', tipo: 'texto', mono: true, exemplo: 'dotnet test Produto.Testes', dica: 'Vazio: o agente procura no repositório e diz qual usou.' },

  { chave: 'plataforma', rotulo: 'Onde abrir o PR', secao: 'pr', tipo: 'opcoes', opcoes: PLATFORMS },
  { chave: 'base', rotulo: 'Branch base', secao: 'pr', tipo: 'texto', mono: true, exemplo: 'main', dica: 'Vazio: a branch em que o repositório está quando a correção começa.' },
  { chave: 'branch', rotulo: 'Nome do branch da correção', secao: 'pr', tipo: 'texto', mono: true, exemplo: 'bugfix/<issue>-<resumo>' },
  { chave: 'protegidas', rotulo: 'Branches protegidas', secao: 'pr', tipo: 'texto', mono: true, exemplo: 'main, develop, release/*', dica: 'O agente nunca faz commit nelas.' },
  { chave: 'commit', rotulo: 'Mensagem de commit', secao: 'pr', tipo: 'linhas', mono: true, exemplo: 'fix(<escopo>): <resumo>\n\n<causa e solução>\n\nRefs #<issue>' },
  { chave: 'tituloPr', rotulo: 'Título do PR', secao: 'pr', tipo: 'texto', mono: true, exemplo: '#<issue> <título da issue>' },
  { chave: 'revisores', rotulo: 'Revisores', secao: 'pr', tipo: 'texto', mono: true, exemplo: 'organizacao/time-produto', dica: 'Time ou usuários pedidos como revisores. Prefira um time a uma pessoa.' },
  { chave: 'modeloPr', rotulo: 'Modelo da descrição do PR', secao: 'pr', tipo: 'linhas', mono: true, dica: 'Vazio: o modelo padrão (defeito, solução, causa raiz, testes, influências, observação, versão).' },
];

export const EMPTY_PROFILE: SupportProfile = {
  produto: '', chamados: '', kibana: '', indice: '', campoMensagem: '', campoVersao: '', campoCliente: '', logsNotas: '', grafana: '',
  portalVersoes: '', quadro: 'github', quadroUrl: '', banco: 'sqlserver', bases: '', regras: '', outrasFontes: '',
  repositorio: '', linguagem: '', framework: '', arquivoVersao: '', marcoVersao: '', linhas: '', build: '', testes: '',
  plataforma: 'github', base: '', branch: '', protegidas: '', commit: '', tituloPr: '', revisores: '', modeloPr: '',
  produtos: [], ferramentas: [],
};

const MAX_TEXTO = 400;
const MAX_LINHAS = 6000;
const MAX_PRODUTOS = 40;
const MAX_NOTAS_PRODUTO = 3000;
/** Ids aceitos em `ferramentas` (os de SUPPORT_TOOLS; letras minúsculas, números e hífen). */
const FERRAMENTA_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;
// Fora do texto que vai para as skills: caracteres invisíveis e de controle (menos tab e quebra de linha).
// eslint-disable-next-line no-control-regex
const INVISIVEIS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

function texto(v: unknown, max: number, linhas: boolean): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  let s = String(v).replace(/\r\n?/g, '\n').replace(INVISIVEIS, '').replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ');
  s = linhas ? s.split('\n').map((l) => l.trimEnd()).join('\n').trim() : s.replace(/\s+/g, ' ').trim();
  return s.slice(0, max);
}

/** Normaliza um perfil vindo da interface ou do perfil.yaml: campos conhecidos, texto limpo, opções válidas. */
export function cleanProfile(raw: unknown): SupportProfile {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: SupportProfile = { ...EMPTY_PROFILE };
  for (const f of PROFILE_FIELDS) {
    if (f.tipo === 'opcoes') {
      const v = typeof r[f.chave] === 'string' ? (r[f.chave] as string).trim().toLowerCase() : '';
      if (f.opcoes!.some((o) => o.valor === v)) (out as unknown as Record<string, string>)[f.chave] = v;
    } else {
      (out as unknown as Record<string, string>)[f.chave] = texto(r[f.chave], f.tipo === 'linhas' ? MAX_LINHAS : MAX_TEXTO, f.tipo === 'linhas');
    }
  }
  out.produtos = cleanProducts(r.produtos);
  out.ferramentas = Array.isArray(r.ferramentas)
    ? [...new Set(r.ferramentas.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter((x) => FERRAMENTA_RE.test(x)))]
    : [];
  return out;
}

/** Catálogo limpo: só produtos com código ou nome, texto limpo, no máximo 40. */
export function cleanProducts(v: unknown): SupportProduct[] {
  if (!Array.isArray(v)) return [];
  const out: SupportProduct[] = [];
  for (const item of v) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const p: SupportProduct = { ...EMPTY_PRODUCT };
    for (const f of PRODUCT_FIELDS) p[f.chave] = texto(r[f.chave], f.linhas ? MAX_NOTAS_PRODUTO : MAX_TEXTO, !!f.linhas);
    p.codigo = p.codigo.toLowerCase().replace(/\s+/g, '-');
    if (p.codigo || p.nome) out.push(p);
    if (out.length >= MAX_PRODUTOS) break;
  }
  return out;
}

/** Campos visíveis para o perfil atual (os condicionais somem quando não se aplicam). */
export function visibleFields(p: SupportProfile, secao?: ProfileSection): ProfileField[] {
  return PROFILE_FIELDS.filter((f) => (!secao || f.secao === secao) && (!f.quando || f.quando(p)));
}

/** O que falta para o time funcionar bem: avisos, não bloqueiam (fora o nome do produto). */
export function profileGaps(p: SupportProfile): string[] {
  const out: string[] = [];
  if (!p.produto) out.push('Dê um nome ao produto.');
  if (!p.chamados) out.push('Sem o endereço do sistema de chamados, o analista não sabe onde abrir o chamado.');
  else if (!/^https?:\/\//i.test(p.chamados)) out.push('O endereço do sistema de chamados precisa começar com https://.');
  if (p.kibana && !p.indice) out.push('Com Kibana, informe o índice dos erros.');
  if (!p.repositorio) out.push('Sem o repositório, o implementador não confere se está no código certo.');
  if (!p.arquivoVersao) out.push('Sem o arquivo de versão, a verificação da versão da correção fica só pelo nome das branches.');
  if (!p.branch) out.push('Sem o padrão do branch, a correção usa fix/<issue>-<resumo>.');
  const semIndice = p.produtos.filter((x) => !x.indices).map((x) => x.codigo || x.nome);
  if (p.produtos.length && semIndice.length) out.push(`Produtos sem índice dos logs: ${semIndice.join(', ')}. O analista usa o índice geral.`);
  return out;
}

/** Valores que entram nas skills: vazio vira o marcador para a equipe completar. */
export function profileValue(p: SupportProfile, chave: ProfileKey, marcador = 'não informado'): string {
  const v = String(p[chave] ?? '').trim();
  if (!v) return `<${marcador}>`;
  const f = PROFILE_FIELDS.find((x) => x.chave === chave);
  return f?.opcoes?.find((o) => o.valor === v)?.rotulo ?? v;
}

/** Um arquivo do time de suporte no plano do assistente: o que vai ser criado, o que já existe e o que é atualizado. */
export interface SupportTeamItem {
  /** `<tipo>:<nome>`: a chave usada para pedir a substituição. */
  chave: string;
  tipo: 'skill' | 'agente' | 'workflow';
  nome: string;
  descricao: string;
  /** Caminho relativo à pasta escolhida. */
  arquivo: string;
  /**
   * novo: vai ser criado; existe: fica como está (a menos que peça para substituir); atualiza: o perfil (gerado de novo
   * mantendo as notas) ou um agente que já existe e ganha as skills das ferramentas escolhidas.
   */
  estado: 'novo' | 'existe' | 'atualiza';
  /** O que muda num item que atualiza (ex.: "Ganha a skill verificador-de-sql"). */
  nota?: string;
}
