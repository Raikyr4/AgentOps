// Logs de produção (Kibana / Elasticsearch): tipos e configuração local.
//
// Coleta incremental, assinatura de erro e detectores, sem nada de um cliente específico:
// URL, índices e nomes de campo são cadastrados por quem usa, nos dados locais.
// A senha fica no cofre do sistema (safeStorage), nunca aqui.

import type { LogPeriod, ResolvedPeriod } from './period.ts';
import type { Severity } from './severity.ts';
import type { Category } from './category.ts';

/** Um documento de erro já achatado. */
export interface Occurrence {
  docId: string;
  /** ISO UTC. */
  ts: string;
  /** Fonte (índice cadastrado) de onde veio. */
  fonte: string;
  ambiente: string;
  host: string;
  tenant: string;
  versao: string;
  processo: string;
  nivel: string;
  mensagem: string;
}

export interface Frame {
  /** Namespace.Classe.Metodo (ou função), sem genéricos, lambdas e números gerados pelo compilador. */
  metodo: string;
  arquivo?: string;
  linha?: number;
}

export interface Signature {
  id: string;
  fonte: string;
  tipo: string;
  tipoRaiz: string;
  /** Frames de código próprio (até 5) usados na chave. */
  frames: Frame[];
  mensagemNormalizada: string;
  /** "stack" quando a chave usa frames, "mensagem" quando só havia texto. */
  base: 'stack' | 'mensagem';
  chave: string;
}

export type DetectorId = 'nova' | 'regressao' | 'pico' | 'espalhamento' | 'canario' | 'divergencia';
export type FindingStatus = 'novo' | 'visto' | 'triado' | 'corrigido' | 'ignorado';

export interface Finding {
  detector: DetectorId;
  /** Identidade estável: atualizado, não duplicado, a cada análise. */
  chave: string;
  assinatura?: string;
  ambiente?: string;
  pontuacao: number;
  titulo: string;
  detalhe: Record<string, unknown>;
}

export interface StoredFinding extends Finding {
  criadoEm: string;
  atualizadoEm: string;
  status: FindingStatus;
}

export interface LogSource {
  id: string;
  /** Rótulo curto ("api", "web", "jobs"). */
  nome: string;
  /**
   * Padrão de índice do Elasticsearch ("logs-app-*"). `{AAAA.MM}` vira um índice por mês da janela
   * consultada (bem mais rápido em clusters com índices mensais).
   */
  indice: string;
  ativo: boolean;
}

/** Caminho (com pontos) de cada informação no documento. Vazio: o campo não existe nesses logs. */
export interface FieldMap {
  timestamp: string;
  mensagem: string;
  /** Stack trace em campo separado (ECS: error.stack_trace). Vai junto da mensagem. */
  stack: string;
  nivel: string;
  ambiente: string;
  host: string;
  versao: string;
  tenant: string;
  processo: string;
  /** Nome do cliente (opcional). Valor no formato "123 - Nome" também dá o tenant. */
  cliente: string;
}

export interface NoiseRule {
  id: string;
  motivo: string;
  /** Nome exato da exceção (externa ou raiz). */
  tipo?: string;
  /** Regex na mensagem (sem diferenciar maiúsculas). */
  mensagem?: string;
  /** Regex num frame. */
  frame?: string;
  /** Assinatura exata (silenciar um erro pela interface). */
  assinatura?: string;
}

export interface DetectorConfig {
  /** Assinatura é "nova" se não apareceu nos N dias anteriores. */
  diasNovidade: number;
  /** Janela recente avaliada, em horas. */
  horasRecentes: number;
  /** Dias de base do detector de pico. */
  diasBaseline: number;
  fatorPico: number;
  minimoPico: number;
  minimoAmbientesEspalhamento: number;
  /** Histórico mínimo antes de confiar em novidade, pico, regressão e canário. */
  horasHistoricoMinimo: number;
}

/**
 * Filtro da coleta: vai na consulta ao Elasticsearch, então o que não passa nem é baixado.
 * É o que deixa a coleta leve em clusters com muito erro (ambientes de teste, mensagens conhecidas).
 */
export interface CollectFilter {
  /** excluir: todos os ambientes menos os da lista; somente: só os da lista. */
  modoAmbientes: 'excluir' | 'somente';
  /** Valores do campo de ambiente, como aparecem nos logs. */
  ambientes: string[];
  /** Consulta na sintaxe da barra de busca do Kibana (KQL simples ou Lucene). Termo sem campo procura na mensagem. */
  consulta: string;
}

export const DEFAULT_COLLECT_FILTER: CollectFilter = { modoAmbientes: 'excluir', ambientes: [], consulta: '' };

/** O filtro corta alguma coisa? */
export const hasCollectFilter = (f?: CollectFilter) => !!f && (f.ambientes.length > 0 || !!f.consulta.trim());

export interface LogsConfig {
  /** kibana: consulta pelo proxy do Kibana; elasticsearch: direto na API do cluster. */
  tipo: 'kibana' | 'elasticsearch';
  url: string;
  usuario: string;
  fontes: LogSource[];
  campos: FieldMap;
  /** Níveis que contam como erro (sem diferenciar maiúsculas). Documento sem nível entra se a mensagem diz ERROR/FATAL. */
  niveis: string[];
  /** Prefixos de código de terceiros: o que não começa com um deles é código próprio (entra na assinatura). */
  framesExternos: string[];
  /** Regex (sem diferenciar maiúsculas) que reconhece ambiente ou servidor de homologação. */
  padraoHomologacao: string;
  /** Coleta automática com o app aberto (minutos; 0 = só manual). */
  coletarACadaMin: number;
  /** Primeira coleta: quantas horas para trás. */
  horasPrimeiraColeta: number;
  /** Não coleta os últimos N minutos (ainda podem chegar). */
  minutosAtraso: number;
  /** Filtro aplicado no Elasticsearch antes de baixar. */
  filtro: CollectFilter;
  amostrasPorDia: number;
  detectores: DetectorConfig;
  ruido: NoiseRule[];
  /**
   * Tipo de cada servidor pelo nome, uma regra por linha: `WEB = web|iis`. A ordem diz qual tipo
   * define a versão do ambiente. Tipo `ignorar` tira o servidor da conta. Vazio: sem tipos.
   */
  tiposServidor: string;
  /** Quanto tempo os dados ficam no logs.db e quando a limpeza automática roda. */
  retencao: RetentionConfig;
}

export interface RetentionConfig {
  /** Dias inteiros mantidos antes de hoje (no fuso de São Paulo): sempre há pelo menos `dias` x 24 h guardados. */
  dias: number;
  /** Limpeza automática ligada. */
  automatica: boolean;
  /** Intervalo entre limpezas automáticas, em horas. */
  aCadaHoras: number;
}

/** 45 dias: o mesmo prazo fixo de antes, então atualizar o app não apaga nada. */
export const RETENCAO_PADRAO: RetentionConfig = { dias: 45, automatica: true, aCadaHoras: 24 };
/** Os detectores comparam com até 7 dias de histórico (pico e novidade): menos que isso os deixa cegos. */
export const RETENCAO_MIN_DIAS = 7;
export const RETENCAO_MAX_DIAS = 365;
export const RETENCAO_INTERVALOS = [6, 12, 24, 48, 168];

/** retencao: o que passou do prazo; periodo: os dias escolhidos; tudo: todos os logs guardados. */
export type CleanupKind = 'retencao' | 'periodo' | 'tudo';

export interface CleanupRun {
  id: number;
  origem: 'auto' | 'manual';
  tipo: CleanupKind;
  inicio: string;
  fim?: string;
  /**
   * Hora UTC (AAAA-MM-DDTHH). Retenção e tudo: o que era anterior a ela foi apagado.
   * Período: começo do trecho apagado (inclusivo); o fim vai em `ate`.
   */
  corte: string;
  /** Período: hora UTC do fim do trecho apagado (exclusiva). */
  ate?: string;
  /** Linhas apagadas (contagens por hora, amostras e tipos de erro). */
  removidos: number;
  /** Linhas apagadas por tabela. */
  detalhe: Record<string, number>;
  erro?: string;
}

export interface RetentionPreview {
  dias: number;
  /** Hora UTC do corte. */
  corte: string;
  /** Ocorrências (soma das contagens) que serão apagadas. */
  ocorrencias: number;
  linhas: number;
  /** Tipos de erro que somem por completo. */
  assinaturas: number;
  amostras: number;
  /** Hora UTC do dado mais antigo que será apagado. */
  desde?: string;
}

export interface RetentionState {
  limpando: boolean;
  /** Uma coleta está gravando: apagar espera ela terminar, então a tela segura os botões. */
  coletando: boolean;
  proximaEm?: string;
  historico: CleanupRun[];
}

/** O que apagar à mão: todos os logs guardados ou os dias de um período (datas locais, inclusivas). */
export type LogDeleteTarget = { tipo: 'tudo' } | { tipo: 'periodo'; de: string; ate: string };

/** O que uma exclusão à mão tiraria do banco local (para a confirmação). */
export interface LogDeletePreview {
  alvo: LogDeleteTarget;
  /** Ocorrências (soma das contagens) que saem. */
  ocorrencias: number;
  /** Contagens por hora que saem. */
  linhas: number;
  /** Tipos de erro que somem por completo (não têm nada fora do trecho). */
  assinaturas: number;
  amostras: number;
  /** Achados dos detectores que saem junto. */
  achados: number;
  /** Horas UTC do primeiro e do último dado que sai. */
  desde?: string;
  ate?: string;
  /** Dias locais do dado mais antigo e do mais novo guardados (limites das datas na tela). */
  guardado: { desde?: string; ate?: string };
}

export const DEFAULT_FIELDS: FieldMap = {
  timestamp: '@timestamp',
  mensagem: 'message',
  stack: 'error.stack_trace',
  nivel: 'log.level',
  ambiente: 'service.environment',
  host: 'host.name',
  versao: 'service.version',
  tenant: 'labels.tenant',
  processo: 'service.name',
  cliente: '',
};

export const DEFAULT_EXTERNAL_FRAMES = [
  // .NET
  'System.', 'Microsoft.', 'Windows.', 'Mono.', 'lambda_method', 'DynamicClass', 'Interop.', 'NHibernate.', 'FluentNHibernate.', 'Dapper.',
  'Castle.', 'Autofac.', 'Ninject.', 'Unity.', 'SimpleInjector.', 'Newtonsoft.', 'log4net.', 'Serilog.', 'NLog.', 'OpenTelemetry.', 'Owin.',
  'Swashbuckle.', 'Polly.', 'StackExchange.', 'Azure.', 'Grpc.', 'Google.', 'AutoMapper.', 'FluentValidation.', 'MediatR.', 'Hangfire.', 'Quartz.',
  'RestSharp.', 'Npgsql.', 'Oracle.', 'MySql.', 'Amazon.', 'MongoDB.', 'Elmah.',
  // Java / JVM
  'java.', 'javax.', 'jakarta.', 'jdk.', 'sun.', 'com.sun.', 'kotlin.', 'kotlinx.', 'scala.', 'org.springframework.', 'org.hibernate.', 'org.apache.',
  'io.netty.', 'reactor.', 'com.fasterxml.', 'org.postgresql.', 'com.zaxxer.',
  // Node / Python (pelo caminho do arquivo)
  'node:', 'internal/', 'node_modules', 'site-packages', 'dist-packages', '<frozen',
];

export const DEFAULT_LOGS_CONFIG: LogsConfig = {
  tipo: 'kibana',
  url: '',
  usuario: '',
  fontes: [],
  campos: DEFAULT_FIELDS,
  niveis: ['ERROR', 'FATAL', 'CRITICAL'],
  framesExternos: DEFAULT_EXTERNAL_FRAMES,
  padraoHomologacao: '(^|[^a-z])(hml|homolog|staging|stg|qa)([^a-z]|$)',
  coletarACadaMin: 60,
  horasPrimeiraColeta: 72,
  minutosAtraso: 10,
  filtro: DEFAULT_COLLECT_FILTER,
  amostrasPorDia: 5,
  detectores: {
    diasNovidade: 30,
    horasRecentes: 24,
    diasBaseline: 7,
    fatorPico: 3,
    minimoPico: 20,
    minimoAmbientesEspalhamento: 3,
    horasHistoricoMinimo: 48,
  },
  ruido: [],
  tiposServidor: '',
  retencao: RETENCAO_PADRAO,
};

/** Mescla o que foi salvo sobre o padrão (chaves novas do padrão entram sozinhas). */
export function withDefaults(c: Partial<LogsConfig> | undefined): LogsConfig {
  return {
    ...DEFAULT_LOGS_CONFIG,
    ...c,
    campos: { ...DEFAULT_FIELDS, ...c?.campos },
    detectores: { ...DEFAULT_LOGS_CONFIG.detectores, ...c?.detectores },
    filtro: { ...DEFAULT_COLLECT_FILTER, ...c?.filtro },
    fontes: c?.fontes ?? [],
    ruido: c?.ruido ?? [],
    retencao: { ...RETENCAO_PADRAO, ...c?.retencao },
  };
}

export const DETECTOR_LABEL: Record<DetectorId, string> = {
  nova: 'Erro novo',
  regressao: 'Regressão',
  pico: 'Pico',
  espalhamento: 'Espalhando',
  canario: 'Só em homologação',
  divergencia: 'Versões divergentes',
};

export const DETECTOR_HINT: Record<DetectorId, string> = {
  nova: 'Não apareceu nos últimos dias: bug novo.',
  regressao: 'Surgiu num ambiente depois que a versão atual entrou e só ocorre nela.',
  pico: 'Muito acima da mediana diária deste erro no ambiente.',
  espalhamento: 'Está aparecendo em mais ambientes de produção que antes.',
  canario: 'Existe só em homologação: vai chegar à produção com a versão.',
  divergencia: 'Servidores do mesmo ambiente com erros em versões diferentes (deploy incompleto?).',
};

// ---------- telas ----------

export interface StoredSignature extends Signature {
  primeiraVez: string;
  ultimaVez: string;
  total: number;
  /** Severidade derivada (a maior já vista para a assinatura). */
  severidade?: Severity;
  /** Categoria por regras (banco, rede, permissão...). */
  categoria?: Category;
}

export interface Sample {
  docId: string;
  ts: string;
  ambiente: string;
  tenant: string;
  versao: string;
  host: string;
  processo: string;
  mensagem: string;
}

export interface SignatureSummary {
  id: string;
  fonte: string;
  tipo: string;
  frames: Frame[];
  mensagem: string;
  base: 'stack' | 'mensagem';
  n: number;
  ambientes: number;
  tenants: number;
  hosts: number;
  primeiraVez: string;
  ultimaHora: string;
  /** Severidade derivada (nível do log, tipo e mensagem); ausente nas listas antigas. */
  severidade?: Severity;
  /** Categoria por regras; ausente nas listas antigas. */
  categoria?: Category;
}

export interface CollectRun {
  id: number;
  inicio: string;
  fim?: string;
  documentos?: number;
  suprimidos?: number;
  novas?: number;
  erro?: string;
}

export interface Distribution {
  chave: string;
  n: number;
  primeira: string;
  ultima: string;
  /** Só nos tenants: o mesmo número em ambientes diferentes é outro cliente. */
  ambiente?: string;
  /** Só nos tenants: nome do cliente (cadastro ou o que os próprios logs trazem). */
  rotulo?: string;
}

export interface SignatureDetail {
  assinatura: StoredSignature;
  serie: { hora: string; n: number }[];
  ambientes: Distribution[];
  versoes: Distribution[];
  tenants: Distribution[];
  hosts: Distribution[];
  /** Quantos distintos na janela, sem "N/A" (as listas acima podem vir cortadas). Cliente = ambiente + tenant. */
  alcance: { ambientes: number; tenants: number; versoes: number; hosts: number };
  amostras: Sample[];
  achados: StoredFinding[];
}

export interface Hotspot {
  /** Arquivo (pasta/arquivo) ou classe. */
  local: string;
  arquivo?: string;
  n: number;
  assinaturas: number;
  ambientes: number;
}

export interface LogsState {
  configurado: boolean;
  coletando: boolean;
  progresso?: string;
  ultima?: CollectRun;
  proximaEm?: string;
  historico?: { inicio: string; fim: string };
}

/** Filtros da tela de Logs, aplicados no banco local (sem consultar o Kibana de novo). */
export interface LogsFilter {
  severidade?: Severity;
  categoria?: Category;
  /** Clique no mapa de calor: dia da semana (0 = domingo) e hora local. */
  celula?: { semana: number; hora: number };
  /** Busca no tipo da exceção, na mensagem, nos métodos e arquivos do stack ou no id da assinatura. */
  texto?: string;
  ambiente?: string;
  versao?: string;
  tenant?: string;
  host?: string;
  /** Id da fonte. */
  fonte?: string;
  base?: 'stack' | 'mensagem';
  /** Só erros vistos pela primeira vez dentro da janela. */
  novos?: boolean;
}

export interface LogsFilterOptions {
  /** `rotulo`: nome real do cliente, a sigla e o tenant, quando o cadastro diz. */
  ambientes: { chave: string; n: number; rotulo?: string }[];
  versoes: { chave: string; n: number }[];
  fontes: { chave: string; nome: string; n: number }[];
  /** Categorias com erro no período (sem os outros filtros). */
  categorias: { chave: Category; n: number }[];
}

/** O que o radar conseguiu olhar na última análise (para explicar um radar vazio). */
export interface RadarStatus {
  /** Até onde a análise olhou: agora, ou o fim do histórico quando a coleta está parada. */
  ate: string;
  /** A coleta parou há mais de 3 h: a análise vai só até o fim do histórico. */
  atrasada: boolean;
  /** Horas contínuas de histórico antes da janela recente. */
  horasHistorico: number;
  /** Horas contínuas coletadas até `ate` (a janela recente incluída). */
  horasColetadas: number;
  horasMinimo: number;
  horasRecentes: number;
  /** Detectores que rodaram e os que esperam mais histórico. */
  ligados: DetectorId[];
  esperando: DetectorId[];
}

/** Painel de logs por período: tudo agregado no processo principal. */
export interface LogsPanel {
  estado: LogsState;
  radar?: RadarStatus;
  periodo: ResolvedPeriod;
  filtro: LogsFilter;
  opcoes: LogsFilterOptions;
  kpis: {
    ocorrencias: number;
    ocorrenciasAnterior: number;
    assinaturas: number;
    assinaturasAnterior: number;
    /** Tipos de erro vistos pela primeira vez no período. */
    novas: number;
    novasAnterior: number;
    ambientes: number;
    /** Ambiente + tenant distintos. */
    clientes: number;
    /** Média de ocorrências por hora decorrida do período. */
    porHora: number;
    suprimidos: number;
  };
  /** `hora`: `t` é a hora UTC (AAAA-MM-DDTHH); `dia`: `t` é o dia local (AAAA-MM-DD). */
  granularidade: 'hora' | 'dia';
  serie: ({ t: string } & Record<Severity, number>)[];
  porSeveridade: { severidade: Severity; n: number; assinaturas: number }[];
  /** Por categoria, da maior; só as que têm erro no período. */
  porCategoria: { categoria: Category; n: number; assinaturas: number }[];
  porAmbiente: { chave: string; rotulo?: string; n: number; assinaturas: number }[];
  /** [dia da semana 0 = domingo][hora local 0-23]. */
  heatmap: number[][];
  achados: StoredFinding[];
  ruido: { regra: string; motivo: string; n: number }[];
  avisos: string[];
  /** O rollup diário já cobre o período (antes disso as consultas usam a tabela por hora, mais lenta). */
  rollupCompleto: boolean;
  /** Dias guardados (limite do intervalo personalizado). */
  retencaoDias: number;
}

/** O que a tela de Logs e a barra lateral recebem: o painel e a primeira página da lista. */
export type LogsHomeData = LogsPanel & { assinaturas: SignatureSummary[] };

export interface SignaturePage {
  itens: SignatureSummary[];
  total: number;
  pagina: number;
  porPagina: number;
  ordem: 'frequencia' | 'impacto';
}

export type { LogPeriod, ResolvedPeriod };

export interface LogsOverview {
  estado: LogsState;
  /** Situação do radar (ausente antes da primeira análise). */
  radar?: RadarStatus;
  horas: number;
  filtro: LogsFilter;
  /** Valores para os filtros (da janela inteira, sem filtro). */
  opcoes: LogsFilterOptions;
  totais: { erros: number; assinaturas: number; ambientes: number; suprimidos: number };
  serie: { hora: string; n: number }[];
  achados: StoredFinding[];
  assinaturas: SignatureSummary[];
  avisos: string[];
  ruido: { regra: string; motivo: string; n: number }[];
}

export interface EnvironmentView {
  ambiente: string;
  homologacao: boolean;
  erros: number;
  assinaturas: number;
  fontes: string[];
  primeira: string;
  ultima: string;
  /** Versão predominante nos erros recentes. */
  versao?: string;
  versoes: { versao: string; n: number; primeira: string; ultima: string }[];
  servidores: { host: string; versao?: string; n: number; ultima: string }[];
  /** `nome`: nome do cliente (cadastro ou o que os próprios logs trazem). */
  tenants: { tenant: string; n: number; ultima: string; nome?: string }[];
  /** Servidores em versões diferentes. */
  divergente: boolean;
  serie: number[];
}

/**
 * Inventário: ambiente, servidor e versão vistos em QUALQUER log da janela (não só erros),
 * lidos do Kibana numa agregação leve, sem esperar a coleta.
 */
export interface InventoryHost {
  ambiente: string;
  /** Vazio quando o campo de servidor não está configurado. */
  host: string;
  versao?: string;
  /** Primeiro registro da versão atual (acumulado entre leituras). */
  desde?: string;
  /** A versão já existia no começo da primeira leitura: `desde` é um limite. */
  desdeAntes?: boolean;
  documentos: number;
  ultima: string;
  fontes: string[];
}

export interface Inventory {
  em: string;
  horas: number;
  hosts: InventoryHost[];
  /** Clientes vistos (acumulado entre leituras, até 60 dias sem aparecer). */
  clientes?: InventoryClient[];
  avisos: string[];
}

/** O que a interface sabe do inventário (sem a lista, que já vai mesclada nos ambientes). */
export interface InventoryState {
  em?: string;
  horas?: number;
  ambientes: number;
  servidores: number;
  clientes: number;
  avisos: string[];
  atualizando: boolean;
  /** Leitura num formato anterior (sem clientes): vale reler. */
  desatualizado?: boolean;
  erro?: string;
}

/** Cliente visto nos logs (tenant e/ou nome), guardado entre leituras do inventário. */
export interface InventoryClient {
  ambiente: string;
  tenant?: string;
  nome?: string;
  fonte: string;
  primeira: string;
  ultima: string;
}

/**
 * Cadastro local de ambientes e clientes (importado de um JSON, nunca versionado).
 * Dá nome e tipo aos ambientes, junta nomes diferentes do mesmo ambiente nos logs e lista
 * clientes que não apareceram nos logs da janela.
 */
export interface CatalogEnvironment {
  /** Identificador curto (sigla). */
  id: string;
  nome?: string;
  /** Rótulo livre para filtrar: Pública, Privada, Homologação... */
  tipo?: string;
  /** Nomes do ambiente nos logs (campo de ambiente), de qualquer fonte. */
  nomes: string[];
}

export interface CatalogClient {
  /** Id de um ambiente do cadastro, ou o nome do ambiente nos logs. */
  ambiente: string;
  tenant?: string;
  nome: string;
  alias?: string;
}

export interface Catalog {
  em: string;
  ambientes: CatalogEnvironment[];
  clientes: CatalogClient[];
}

export type ClientEnvStatus = 'ok' | 'divergente' | 'sem-atividade' | 'sem-log';

export const CLIENT_ENV_STATUS_LABEL: Record<ClientEnvStatus, string> = {
  ok: 'Em dia',
  divergente: 'Deploy dividido',
  'sem-atividade': 'Sem atividade recente',
  'sem-log': 'Sem logs',
};

export interface ClientServer {
  host: string;
  /** Tipo pelas regras de `tiposServidor` (vazio sem regra). */
  tipo: string;
  fonte: string;
  versao?: string;
  /** Quando a versão atual deste servidor apareceu pela primeira vez. */
  desde?: string;
  /** A versão já existia antes do primeiro registro: `desde` é um limite. */
  desdeAntes?: boolean;
  ultima: string;
  ativo: boolean;
}

/** Versão de um ambiente numa fonte: a mais comum entre os servidores ativos do tipo principal. */
export interface ClientEnvVersion {
  fonte: string;
  versao?: string;
  /** Primeiros três números da versão (ex.: 2026.3.0). */
  linha?: string;
  desde?: string;
  /** A versão já estava lá antes do primeiro registro do AgentOps: `desde` é um limite. */
  desdeAntes?: boolean;
  tipoPrincipal?: string;
  /** Versões de outros tipos ou de servidores fora da principal. */
  outras: { tipo: string; versao: string; hosts: string[] }[];
}

export interface ClientEnvironment {
  id: string;
  nome: string;
  /** Para listas: nome real do cliente, a sigla e o tenant ("LOJAS AURORA - AURORA - tenant 2"). */
  rotulo: string;
  tipo?: string;
  homologacao: boolean;
  /** Nomes deste ambiente nos logs. */
  nomes: string[];
  versoes: ClientEnvVersion[];
  servidores: ClientServer[];
  status: ClientEnvStatus;
  ultima?: string;
  /** Erros coletados na janela (todos os nomes do ambiente). */
  erros: number;
  clientes: number;
}

export interface ClientRow {
  chave: string;
  ambiente: string;
  tenant?: string;
  nome?: string;
  alias?: string;
  origem: 'cadastro' | 'logs' | 'ambos';
  /** Último log com o tenant ou o nome deste cliente. */
  ultima?: string;
  /** Erros coletados na janela com este tenant. */
  erros: number;
}

export interface ClientsView {
  horas: number;
  inventarioEm?: string;
  catalogoEm?: string;
  /** Desde quando o AgentOps registra clientes nos logs (primeira leitura). */
  clientesDesde?: string;
  ambientes: ClientEnvironment[];
  clientes: ClientRow[];
  /** Tipos de ambiente do cadastro, na ordem em que aparecem. */
  tipos: string[];
  /** Linhas de versão em uso, da mais nova. */
  linhas: string[];
}

/**
 * O que um agente recebe dos logs, no frontmatter (`logs:`). erros e prevencao trazem um resumo no começo da
 * conversa; consulta não traz nada no começo. Em todos o agente consulta pelas ferramentas de logs.
 */
export type AgentLogsMode = 'erros' | 'prevencao' | 'consulta';

export interface AgentLogs {
  modo: AgentLogsMode;
  /** Janela analisada (horas). Padrão 24. */
  horas?: number;
  /** Quantos erros entram no contexto. Padrão 8. */
  max?: number;
  /**
   * Só os erros destes ambientes (o valor do campo Ambiente nos logs). Vazio = todos.
   * Sem erro nesses ambientes, o agente recebe o aviso: nunca cai para os outros.
   */
  ambientes?: string[];
}

export const AGENT_LOGS_LABEL: Record<AgentLogsMode, string> = {
  erros: 'Caçar bugs nos logs',
  prevencao: 'Prevenir bugs',
  consulta: 'Consultar os logs',
};

export const FINDING_STATUS_LABEL: Record<FindingStatus, string> = {
  novo: 'Novo',
  visto: 'Visto',
  triado: 'Em análise',
  corrigido: 'Corrigido',
  ignorado: 'Ignorado',
};
