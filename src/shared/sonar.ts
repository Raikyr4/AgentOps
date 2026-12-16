// Tipos da integração com o SonarQube (ou SonarCloud), compartilhados entre o processo principal e a interface.
// Só leitura: o AgentOps lê o que o Sonar já analisou e guarda uma cópia local para a tela e para os agentes.

/** Projeto do Sonar ligado (ou não) a uma pasta do AgentOps. */
export interface SonarProjectLink {
  chave: string;
  nome: string;
  /** Pasta do projeto no AgentOps: é por ela que o agente acha o projeto do Sonar da conversa. */
  pasta?: string;
}

export interface SonarConfig {
  /** Endereço do SonarQube (https://sonar.empresa.com) ou https://sonarcloud.io. */
  url: string;
  /** Só no SonarCloud. */
  organizacao?: string;
  projetos: SonarProjectLink[];
  /** De quantas em quantas horas sincroniza sozinho (0 = só no botão). */
  intervaloHoras: number;
}

export const DEFAULT_SONAR_CONFIG: SonarConfig = { url: '', projetos: [], intervaloHoras: 6 };

export interface SonarConfigState {
  config: SonarConfig;
  temToken: boolean;
}

export interface SonarTestResult {
  versao: string;
  usuario: string;
  projetos: number;
}

export interface SonarRemoteProject {
  chave: string;
  nome: string;
  /** Pasta sugerida (sonar-project.properties, nome da pasta ou do repositório). */
  sugestao?: string;
}

export type QualityGate = 'OK' | 'WARN' | 'ERROR' | 'NONE';
export type SonarType = 'BUG' | 'VULNERABILITY' | 'CODE_SMELL';
export type SonarSeverity = 'BLOCKER' | 'CRITICAL' | 'MAJOR' | 'MINOR' | 'INFO';
export type HotspotProbability = 'HIGH' | 'MEDIUM' | 'LOW';

export const SONAR_TYPES: SonarType[] = ['BUG', 'VULNERABILITY', 'CODE_SMELL'];
export const SONAR_SEVERITIES: SonarSeverity[] = ['BLOCKER', 'CRITICAL', 'MAJOR', 'MINOR', 'INFO'];

export const SONAR_TYPE_LABEL: Record<SonarType, string> = { BUG: 'Bug', VULNERABILITY: 'Vulnerabilidade', CODE_SMELL: 'Code smell' };
export const SONAR_SEVERITY_LABEL: Record<SonarSeverity, string> = { BLOCKER: 'Bloqueante', CRITICAL: 'Crítico', MAJOR: 'Alto', MINOR: 'Baixo', INFO: 'Info' };
export const GATE_LABEL: Record<QualityGate, string> = { OK: 'Aprovado', WARN: 'Atenção', ERROR: 'Reprovado', NONE: 'Sem quality gate' };

/** Ordem de gravidade: 5 = bloqueante, 1 = info. */
export const severityRank = (s: SonarSeverity) => 5 - SONAR_SEVERITIES.indexOf(s);

export interface SonarMeasures {
  bugs?: number;
  vulnerabilities?: number;
  code_smells?: number;
  coverage?: number;
  duplicated_lines_density?: number;
  security_hotspots?: number;
  /** Notas de 1 (A) a 5 (E). */
  reliability_rating?: number;
  security_rating?: number;
  sqale_rating?: number;
  ncloc?: number;
  /** Dívida técnica em minutos. */
  sqale_index?: number;
}

export interface SonarCondition {
  metrica: string;
  status: QualityGate;
  operador?: string;
  limite?: string;
  valor?: string;
}

export interface SonarProjectSummary {
  chave: string;
  nome: string;
  pasta?: string;
  gate: QualityGate;
  /** Data da última análise no Sonar. */
  analise?: string;
  versao?: string;
  medidas: SonarMeasures;
  /** Apontamentos abertos copiados (os mais graves, até o limite). */
  issues: Record<SonarType, number>;
  hotspots: number;
  /** Arquivos que falham em produção e têm apontamento no Sonar (precisa dos logs). */
  risco: number;
  sincronizado?: string;
  erro?: string;
}

export interface SonarIssue {
  chave: string;
  tipo: SonarType;
  severidade: SonarSeverity;
  regra: string;
  mensagem: string;
  arquivo?: string;
  linha?: number;
  esforco?: string;
  criado?: string;
  tags: string[];
}

export interface SonarHotspot {
  chave: string;
  categoria: string;
  probabilidade: HotspotProbability;
  mensagem: string;
  arquivo?: string;
  linha?: number;
  regra?: string;
}

export interface SonarFile {
  arquivo: string;
  cobertura?: number;
  linhasDescobertas?: number;
  ncloc?: number;
  bugs?: number;
  vulnerabilidades?: number;
  smells?: number;
}

/** Arquivo que quebra em produção (stack dos logs) e tem apontamento ou pouca cobertura no Sonar. */
export interface SonarRiskFile {
  arquivo: string;
  sonar: { bugs: number; vulnerabilidades: number; smells: number; hotspots: number; cobertura?: number; graves: number };
  producao: { erros: number; tipos: number; ambientes: number };
  pontuacao: number;
}

export interface SonarIssueFilter {
  tipo?: SonarType;
  /** Gravidade mínima. */
  severidade?: SonarSeverity;
  /** Busca na mensagem, na regra e no arquivo. */
  texto?: string;
  limite?: number;
}

export interface SonarProjectView {
  resumo: SonarProjectSummary;
  condicoes: SonarCondition[];
  issues: SonarIssue[];
  /** Quantos apontamentos passam no filtro (a lista vem cortada no limite). */
  totalIssues: number;
  porTipo: Record<SonarType, number>;
  porSeveridade: Record<SonarSeverity, number>;
  hotspots: SonarHotspot[];
  arquivos: SonarFile[];
  risco: SonarRiskFile[];
  /** O risco combinado precisa dos logs: false quando o Kibana não está conectado ou não coletou. */
  temLogs: boolean;
  regras: { regra: string; n: number }[];
  /** Link do projeto no Sonar. */
  url?: string;
}

export interface SonarState {
  sincronizando: boolean;
  progresso?: string;
  ultima?: { em: string; ok: boolean; erro?: string; projetos: number; avisos: string[] };
}

export interface SonarOverview {
  estado: SonarState;
  projetos: SonarProjectSummary[];
  configurado: boolean;
}

/** `sonar:` no frontmatter do agente. */
export interface AgentSonar {
  /** Chave do projeto no Sonar. Sem ela, vale o projeto ligado à pasta da conversa. */
  projeto?: string;
  /** Tipos de apontamento. Padrão: bugs e vulnerabilidades. */
  tipos?: SonarType[];
  /** Gravidade mínima. Padrão: MAJOR (alto). */
  severidade?: SonarSeverity;
  /** Quantos apontamentos entram no contexto. Padrão 15, até 50. */
  max?: number;
}
