// Hub de agentes e de skills: protocolo entre o AgentOps e o servidor do hub, e as regras puras dos dois lados
// (validação do pacote, caminhos seguros, varredura de segredos, ordem das listas e selos).
// Agentes e skills moram no mesmo hub e nas mesmas pastas de produto; o `tipo` separa as vitrines.
// Sem Node nem Electron: o servidor (src/hub), o processo principal e a interface importam daqui.

/** Porta do servidor do hub (`npm run hub`; HUB_PORTA troca). */
export const HUB_PORTA_PADRAO = 4317;
/** Versão do protocolo: o servidor devolve em /api/saude e o app recusa um servidor de outra versão. */
export const HUB_PROTOCOLO = 2;

/** Cabeçalhos de identidade. Em desenvolvimento valem como declarados (ver `identify` no servidor). */
export const HUB_HEADER_USUARIO = 'x-hub-usuario';
export const HUB_HEADER_NOME = 'x-hub-nome';

export const HUB_LIMITES = {
  arquivos: 150,
  arquivoBytes: 512 * 1024,
  pacoteBytes: 2 * 1024 * 1024,
  corpoBytes: 3 * 1024 * 1024,
  resumo: 160,
  sobre: 20_000,
  notas: 2000,
  comentario: 4000,
  tags: 8,
  tag: 24,
  produtoNome: 60,
  produtoDescricao: 200,
} as const;

export type HubEngine = 'claude' | 'codex';
/** O que se publica no hub: um agente (com as skills que usa) ou uma skill sozinha. */
export type HubTipo = 'agente' | 'skill';
export const HUB_TIPOS: HubTipo[] = ['agente', 'skill'];
/** Trecho da URL da API de cada tipo (`/api/agentes`, `/api/skills`). */
export const HUB_ROTA: Record<HubTipo, string> = { agente: 'agentes', skill: 'skills' };
/** Ferramentas do AgentOps que o agente pede no frontmatter (aparecem na página do agente antes de instalar). */
export type HubRecurso = 'logs' | 'sonar' | 'navegador' | 'casos' | 'limite';
export const HUB_RECURSOS: HubRecurso[] = ['logs', 'sonar', 'navegador', 'casos', 'limite'];
export const HUB_RECURSO_LABEL: Record<HubRecurso, { titulo: string; texto: string }> = {
  logs: { titulo: 'Logs de produção', texto: 'Lê os erros coletados do Kibana desta máquina.' },
  sonar: { titulo: 'SonarQube', texto: 'Recebe os apontamentos do projeto ligado à pasta.' },
  navegador: { titulo: 'Navegador embutido', texto: 'Usa as abas e os logins do navegador do AgentOps.' },
  casos: { titulo: 'Base de casos', texto: 'Busca e grava fichas em casos/ na pasta de agentes.' },
  limite: { titulo: 'Teto de ações', texto: 'Para o turno depois de um número de ações.' },
};

export type HubOrdem = 'em-alta' | 'nota' | 'instalacoes' | 'recentes';
export const HUB_ORDEM_LABEL: Record<HubOrdem, string> = {
  'em-alta': 'Em alta', nota: 'Mais bem avaliados', instalacoes: 'Mais instalados', recentes: 'Recentes',
};

/** Rosto do agente (o mesmo do arquivo dele): forma, cor e humor. */
export interface HubLook {
  nome: string;
  rosto?: string;
  cor?: string;
  humor?: string;
}

/** O que uma pasta de produto tem de um tipo. */
export interface HubProductCount {
  itens: number;
  instalacoes: number;
  /** Os mais instalados (rostos dos agentes; das skills, só o nome). */
  destaque: HubLook[];
}

/** Pasta de produto do hub (a mesma para agentes e skills). */
export interface HubProduct {
  id: string;
  nome: string;
  descricao?: string;
  por: Record<HubTipo, HubProductCount>;
  atualizadoEm?: number;
}

/** O que o app manda sobre o agente ao publicar (vem do frontmatter; o arquivo vai inteiro no pacote). */
export interface HubAgentMeta extends HubLook {
  titulo?: string;
  motor: HubEngine;
  modelo?: string;
  esforco?: string;
  skills: string[];
  recursos: HubRecurso[];
}

/** O que o app manda sobre a skill ao publicar (vem do SKILL.md; a pasta vai inteira no pacote). */
export interface HubSkillMeta {
  /** Nome da skill como está no SKILL.md (pode ter maiúsculas e pontos; a chave no hub é `skillKey`). */
  nome: string;
  titulo?: string;
  descricao?: string;
  /** Pasta de agrupamento de origem (ex.: "back" em skills/back/<nome>). */
  grupo?: string;
}

/** Campos comuns de agentes e skills publicados. */
export interface HubItemBase {
  /** Agente: `<produto>--<nome>`; skill: `skill:<produto>--<chave>` (ver `itemId`). */
  id: string;
  tipo: HubTipo;
  produto: string;
  resumo: string;
  tags: string[];
  /** Login de quem publicou (dono das versões). */
  autor: string;
  autorNome: string;
  versao: number;
  criadoEm: number;
  atualizadoEm: number;
  /** Média das notas (0 sem votos). */
  nota: number;
  votos: number;
  instalacoes: number;
  instalacoes7d: number;
  comentarios: number;
  /** A versão atual traz scripts (.py, .ps1, .sh...). */
  scripts: boolean;
}

export interface HubAgentSummary extends HubItemBase, HubAgentMeta {
  tipo: 'agente';
}

export interface HubSkillSummary extends HubItemBase, HubSkillMeta {
  tipo: 'skill';
}

export type HubItemSummary = HubAgentSummary | HubSkillSummary;

export interface HubVersion {
  numero: number;
  notas?: string;
  criadoEm: number;
  bytes: number;
  arquivos: number;
  instalacoes: number;
}

/** Agente ou skill do hub ligado a outro: as skills publicadas que um agente usa, os agentes que usam uma skill. */
export interface HubRelated extends HubLook {
  id: string;
  tipo: HubTipo;
  titulo?: string;
  produto: string;
}

export interface HubDetailExtra {
  sobre?: string;
  versoes: HubVersion[];
  /** Quantos votos de 1 a 5 estrelas (índice 0 = 1 estrela). */
  distribuicao: [number, number, number, number, number];
  /** Nota de quem pergunta (0 = não votou). */
  minhaNota: number;
  /** Quem pergunta é o autor. */
  meu: boolean;
  relacionados: HubRelated[];
}

export type HubAgentDetail = HubAgentSummary & HubDetailExtra;
export type HubSkillDetail = HubSkillSummary & HubDetailExtra;
export type HubItemDetail = HubAgentDetail | HubSkillDetail;

export interface HubComment {
  id: string;
  /** Agente ou skill comentado. */
  item: string;
  autor: string;
  autorNome: string;
  texto: string;
  /** Versão que a pessoa tinha instalada quando comentou. */
  versao?: number;
  /** Resposta a outro comentário (um nível só). */
  respostaA?: string;
  criadoEm: number;
  meu: boolean;
  /** Quem comentou é quem publicou o agente ou a skill. */
  doAutor: boolean;
}

/**
 * Arquivo do pacote. `caminho` relativo à raiz da pasta de agentes: `agents/<nome>.md` ou `skills/<skill>/...`.
 * Pacote de agente: o .md e as skills que ele usa. Pacote de skill: só `skills/<pasta>/...`, com o SKILL.md.
 */
export interface HubFile {
  caminho: string;
  conteudo: string;
}

export interface HubPublishInput {
  produto: string;
  meta: HubAgentMeta | HubSkillMeta;
  resumo: string;
  sobre?: string;
  tags: string[];
  notas?: string;
  arquivos: HubFile[];
}

/** Campos da janela de publicar (o pacote sai do agente ou da skill escolhida). */
export interface HubPublishForm {
  produto: string;
  resumo: string;
  sobre?: string;
  tags: string[];
  notas?: string;
}

export interface HubPublishResult {
  id: string;
  versao: number;
  novo: boolean;
}

export interface HubHealth {
  ok: true;
  nome: string;
  protocolo: number;
  produtos: number;
  agentes: number;
  skills: number;
  /** O servidor exige token (HUB_TOKEN). */
  token: boolean;
}

export interface HubHighlights {
  emAlta: HubItemSummary[];
  melhores: HubItemSummary[];
  recentes: HubItemSummary[];
}

export interface HubItemQuery {
  produto?: string;
  q?: string;
  ordem?: HubOrdem;
  /** Só agentes. */
  motor?: HubEngine;
  /** Só os de um autor (login). */
  autor?: string;
  limite?: number;
}

// ---------- lado do app ----------

/** Configuração do hub nesta máquina (o token, se houver, fica no cofre). */
export interface HubConfig {
  /** Vazio: nenhum hub cadastrado. */
  url: string;
  /** Nome que aparece nos agentes publicados e nos comentários. */
  nome: string;
}

export interface HubStatus {
  ok: boolean;
  /** Falso: nenhum servidor cadastrado (nada é pedido à rede). */
  configurado: boolean;
  /** Vazio sem servidor cadastrado. */
  url: string;
  /** Servidor nesta própria máquina. */
  local: boolean;
  /** Há um token guardado para este servidor (o valor nunca vem para a interface). */
  temToken: boolean;
  /** O endereço veio de AGENTOPS_HUB_URL (npm run dev): não muda pela tela. */
  fixo: boolean;
  erro?: string;
  saude?: HubHealth;
}

/** Agente ou skill instalada do hub nesta máquina (fica nos ajustes locais, não no arquivo). */
export interface HubInstalled {
  id: string;
  tipo: HubTipo;
  nome: string;
  produto: string;
  versao: number;
  pasta: string;
  em: number;
  /** Endereço do hub de onde veio: trocar de servidor não mistura as versões (o mesmo id pode existir nos dois). */
  hub: string;
}

export interface HubPublishPreview {
  meta: HubAgentMeta | HubSkillMeta;
  arquivos: { caminho: string; bytes: number; script: boolean }[];
  bytes: number;
  /** Impedem a publicação (segredo no texto, pacote grande demais...). */
  bloqueios: string[];
  avisos: string[];
  /** Já existe um agente (ou uma skill) com este nome na pasta do produto. */
  existente?: { id: string; versao: number; autorNome: string; meu: boolean; resumo: string; sobre?: string; tags: string[] };
}

export type HubInstallState = 'novo' | 'igual' | 'difere';

export interface HubInstallItem {
  tipo: 'agente' | 'skill';
  nome: string;
  estado: HubInstallState;
  /** Onde vai ficar (ou onde já está), relativo à pasta escolhida. */
  local: string;
  arquivos: number;
  scripts: number;
}

export interface HubInstallResult {
  gravados: string[];
  /** O que abrir depois: o agente (ou a skill) pelo nome, na pasta de agentes onde foi gravado. */
  item: { tipo: HubTipo; nome: string; pasta: string };
}

// ---------- regras puras ----------

/** Nome de agente ou skill no pacote (o mesmo padrão dos arquivos do AgentOps, um pouco mais largo para skills). */
export const HUB_NOME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SKILL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SEGMENTO_RE = /^[A-Za-z0-9_][A-Za-z0-9 _.()+@=,-]{0,119}$/;
const RESERVADOS = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const SCRIPT_RE = /\.(py|ps1|psm1|sh|bash|bat|cmd|js|mjs|cjs|ts|rb|pl|exe|vbs)$/i;

export const isScript = (caminho: string) => SCRIPT_RE.test(caminho);

/**
 * Caminho de arquivo do pacote: barras normais, relativo, sem `..`, sem pasta oculta, sem nome reservado do Windows.
 * Só `agents/<nome>.md` ou `skills/<skill>/<arquivo>`.
 */
export function packagePathProblem(caminho: unknown): string | undefined {
  if (typeof caminho !== 'string' || !caminho) return 'caminho vazio';
  if (caminho.length > 240) return 'caminho longo demais';
  if (caminho.includes('\\') || caminho.startsWith('/') || /^[a-z]:/i.test(caminho)) return 'caminho absoluto ou com barra invertida';
  const partes = caminho.split('/');
  for (const p of partes) {
    if (p === '' || p === '.' || p === '..') return 'caminho com trecho vazio ou ..';
    if (!SEGMENTO_RE.test(p) || p.endsWith('.') || p.endsWith(' ')) return `nome de arquivo não aceito: ${p}`;
    if (RESERVADOS.test(p)) return `nome reservado: ${p}`;
  }
  if (partes[0] === 'agents') {
    if (partes.length !== 2 || !/\.md$/.test(partes[1]!) || !HUB_NOME_RE.test(partes[1]!.slice(0, -3))) return 'o agente vai em agents/<nome>.md';
    return undefined;
  }
  if (partes[0] === 'skills') {
    if (partes.length < 3 || !SKILL_RE.test(partes[1]!)) return 'a skill vai em skills/<nome>/<arquivo>';
    if (partes.length > 8) return 'pastas fundas demais';
    return undefined;
  }
  return 'só agents/ e skills/ entram no pacote';
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * Confere o pacote inteiro: caminhos seguros, sem repetição, dentro dos limites e skills com SKILL.md.
 * Agente: um só, em `agents/<nome>.md`. Skill: nenhum agente e uma pasta só em `skills/`.
 * Usado pelo servidor ao receber e pelo app antes de gravar.
 */
export function packageProblems(arquivos: unknown, nome: string, tipo: HubTipo = 'agente'): string[] {
  if (!Array.isArray(arquivos) || !arquivos.length) return ['pacote vazio'];
  const out: string[] = [];
  if (arquivos.length > HUB_LIMITES.arquivos) out.push(`mais de ${HUB_LIMITES.arquivos} arquivos`);
  const vistos = new Set<string>();
  let total = 0;
  let agentes = 0;
  const skills = new Map<string, boolean>();
  for (const f of arquivos as unknown[]) {
    const x = f as Partial<HubFile> | null;
    if (!x || typeof x.caminho !== 'string' || typeof x.conteudo !== 'string') { out.push('arquivo sem caminho ou conteúdo'); continue; }
    const p = packagePathProblem(x.caminho);
    if (p) { out.push(`${x.caminho}: ${p}`); continue; }
    const chave = x.caminho.toLowerCase();
    if (vistos.has(chave)) out.push(`${x.caminho}: repetido`);
    vistos.add(chave);
    const n = bytes(x.conteudo);
    total += n;
    if (n > HUB_LIMITES.arquivoBytes) out.push(`${x.caminho}: maior que ${Math.round(HUB_LIMITES.arquivoBytes / 1024)} KB`);
    if (x.conteudo.includes('\u0000')) out.push(`${x.caminho}: arquivo binário`);
    const partes = x.caminho.split('/');
    if (partes[0] === 'agents') {
      agentes++;
      if (tipo === 'agente' && partes[1] !== `${nome}.md`) out.push(`${x.caminho}: o arquivo do agente deve ser agents/${nome}.md`);
    } else {
      const k = partes[1]!;
      skills.set(k, (skills.get(k) ?? false) || (partes.length === 3 && partes[2] === 'SKILL.md'));
    }
  }
  if (tipo === 'agente' && agentes !== 1) out.push(agentes ? 'mais de um agente no pacote' : 'falta o arquivo do agente');
  if (tipo === 'skill') {
    if (agentes) out.push('pacote de skill não leva agente');
    if (skills.size !== 1) out.push(skills.size ? 'mais de uma skill no pacote' : 'falta a pasta da skill');
  }
  for (const [k, temSkillMd] of skills) if (!temSkillMd) out.push(`skills/${k}: falta o SKILL.md`);
  if (total > HUB_LIMITES.pacoteBytes) out.push(`pacote maior que ${Math.round(HUB_LIMITES.pacoteBytes / 1024 / 1024)} MB`);
  return out;
}

export function packageBytes(arquivos: HubFile[]): number {
  return arquivos.reduce((s, f) => s + bytes(f.conteudo), 0);
}

/** Valor que é claramente um exemplo, não um segredo de verdade. */
const PLACEHOLDER = /^(<|\{|\$|%|\*|\.\.\.|xxx+|seu[_-]|sua[_-]|your[_-]|example|exemplo|changeme|null|none|undefined|true|false)/i;
/** Parece um segredo de verdade: letras e números juntos, ou uma sequência longa sem espaço (palavra comum não bloqueia). */
const looksSecret = (v: string) => !PLACEHOLDER.test(v) && ((/\d/.test(v) && /[A-Za-z]/.test(v)) || v.length >= 20);

export interface SecretHit {
  caminho: string;
  linha: number;
  tipo: 'segredo' | 'dado-pessoal';
  rotulo: string;
}

/**
 * Procura segredos e dados pessoais no texto antes de publicar (mesmos padrões da máscara dos logs).
 * `segredo` bloqueia a publicação; `dado-pessoal` vira aviso (exemplos de CPF em skills são comuns).
 */
export function scanSecrets(arquivos: HubFile[]): SecretHit[] {
  const out: SecretHit[] = [];
  const regras: { re: RegExp; tipo: SecretHit['tipo']; rotulo: string; valor?: number }[] = [
    { re: /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/, tipo: 'segredo', rotulo: 'token do GitHub' },
    { re: /\bAKIA[0-9A-Z]{16}\b/, tipo: 'segredo', rotulo: 'chave da AWS' },
    { re: /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/, tipo: 'segredo', rotulo: 'token JWT' },
    { re: /\bsk-(ant-)?[A-Za-z0-9_-]{24,}/, tipo: 'segredo', rotulo: 'chave de API' },
    { re: /\b(Bearer|Basic)\s+([A-Za-z0-9+/=._-]{16,})/, tipo: 'segredo', rotulo: 'credencial de autorização', valor: 2 },
    { re: /\b(password|passwd|senha|pwd|secret|client_secret|api[_-]?key|token)\s*[=:]\s*["']?([^\s;'"&<>]{6,})/i, tipo: 'segredo', rotulo: 'senha ou chave escrita no texto', valor: 2 },
    { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, tipo: 'segredo', rotulo: 'chave privada' },
    { re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, tipo: 'dado-pessoal', rotulo: 'CPF' },
    { re: /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/, tipo: 'dado-pessoal', rotulo: 'CNPJ' },
    { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(com|br|net|org|io)\b/i, tipo: 'dado-pessoal', rotulo: 'e-mail' },
  ];
  for (const f of arquivos) {
    const linhas = f.conteudo.split(/\r?\n/);
    linhas.forEach((texto, i) => {
      // Um segredo por linha (o mesmo token casa com mais de uma regra); dados pessoais, um de cada tipo.
      const vistos = new Set<string>();
      for (const r of regras) {
        const chave = r.tipo === 'segredo' ? r.tipo : r.rotulo;
        if (vistos.has(chave)) continue;
        const m = r.re.exec(texto);
        if (!m) continue;
        if (r.valor && !looksSecret(m[r.valor] ?? '')) continue;
        if (r.rotulo === 'e-mail' && /@(exemplo|example|empresa|dominio|domain)\./i.test(m[0])) continue;
        vistos.add(chave);
        out.push({ caminho: f.caminho, linha: i + 1, tipo: r.tipo, rotulo: r.rotulo });
      }
    });
  }
  return out;
}

/** Recursos pedidos no frontmatter do agente (para a página do agente). */
export function recursosOf(a: { logs?: unknown; sonar?: unknown; navegador?: unknown; casos?: boolean; limite?: unknown }): HubRecurso[] {
  return HUB_RECURSOS.filter((r) => !!a[r]);
}

/** Nota que ordena "Mais bem avaliados": a média puxada para 3,5 enquanto há poucos votos. */
export function bayesNota(nota: number, votos: number): number {
  const PRIOR = 3.5;
  const PESO = 3;
  return (PRIOR * PESO + nota * votos) / (PESO + votos);
}

/** Pontos de "Em alta": instalações da semana pesam mais; nota e volume desempatam. */
export function trendScore(a: Pick<HubItemBase, 'instalacoes7d' | 'instalacoes' | 'nota' | 'votos' | 'comentarios' | 'atualizadoEm'>, agora = Date.now()): number {
  const fresco = agora - a.atualizadoEm < 7 * 86400e3 ? 1.5 : 0;
  return a.instalacoes7d * 3 + Math.log1p(a.instalacoes) + bayesNota(a.nota, a.votos) + Math.min(a.comentarios, 10) * 0.2 + fresco;
}

export function sortItems<T extends HubItemBase>(lista: T[], ordem: HubOrdem = 'em-alta', agora = Date.now()): T[] {
  const chave: Record<HubOrdem, (a: T) => number> = {
    'em-alta': (a) => trendScore(a, agora),
    nota: (a) => bayesNota(a.nota, a.votos) + a.votos * 1e-4,
    instalacoes: (a) => a.instalacoes,
    recentes: (a) => a.atualizadoEm,
  };
  const f = chave[ordem] ?? chave['em-alta'];
  return [...lista].sort((a, b) => f(b) - f(a) || b.atualizadoEm - a.atualizadoEm);
}

export type HubBadge = 'em-alta' | 'novo' | 'bem-avaliado' | 'atualizado';
export const HUB_BADGE_LABEL: Record<HubBadge, string> = { 'em-alta': 'Em alta', novo: 'Novo', 'bem-avaliado': 'Bem avaliado', atualizado: 'Versão nova' };

/** Selos do card: novo na semana, versão nova na semana, bem avaliado (4,5+ com 3+ votos) e em alta (3+ instalações na semana). */
export function badgesOf(a: Pick<HubItemBase, 'criadoEm' | 'atualizadoEm' | 'versao' | 'nota' | 'votos' | 'instalacoes7d'>, agora = Date.now()): HubBadge[] {
  const semana = 7 * 86400e3;
  const out: HubBadge[] = [];
  if (a.instalacoes7d >= 3) out.push('em-alta');
  if (agora - a.criadoEm < semana) out.push('novo');
  else if (a.versao > 1 && agora - a.atualizadoEm < semana) out.push('atualizado');
  if (a.votos >= 3 && a.nota >= 4.5) out.push('bem-avaliado');
  return out;
}

/** Id da pasta de produto a partir do nome ("Loja Web" → "loja-web"). */
export function slugify(nome: string): string {
  return nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

export const agentId = (produto: string, nome: string) => `${produto}--${nome}`;

/** Chave da skill no hub: o nome em minúsculas, só com letras, números, `-` e `_` ("Analise.Chamado" → "analise-chamado"). */
export function skillKey(nome: string): string {
  return nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 64) || 'skill';
}

/**
 * Id no hub. O de agente fica como era; o da skill leva `skill:` na frente, que nenhum id de produto
 * (slug) nem nome de agente produz: avaliações, comentários e instalações nunca se misturam entre os tipos.
 */
export function itemId(tipo: HubTipo, produto: string, nome: string): string {
  return tipo === 'skill' ? `skill:${produto}--${skillKey(nome)}` : agentId(produto, nome);
}

export const tipoOfId = (id: string): HubTipo => (id.startsWith('skill:') ? 'skill' : 'agente');

/**
 * Endereço do hub como o app guarda e compara: http ou https, sem barra no fim, sem usuário, consulta ou âncora.
 * Sem o protocolo, vale http (o servidor do hub não faz TLS sozinho). Devolve undefined se não for um endereço.
 */
export function normalizeHubUrl(texto: string): string | undefined {
  const t = String(texto ?? '').trim();
  if (!t) return undefined;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`);
  } catch {
    return undefined;
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password || u.search || u.hash) return undefined;
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}

/** Nome a partir do login ("DOMINIO\\maria.souza" → "Maria Souza"). */
export function nameFromLogin(login?: string): string {
  const u = (login ?? '').split(/[\\/]/).pop()!.split('@')[0]!.trim();
  if (!u) return '';
  return u.split(/[._-]+/).filter(Boolean).map((p) => p[0]!.toUpperCase() + p.slice(1).toLowerCase()).join(' ');
}

/** Iniciais para o avatar de uma pessoa ("Maria Souza" → "MS"). */
export function initials(nome: string): string {
  const p = nome.trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] ?? '?') + (p.length > 1 ? p[p.length - 1]![0] : '')).toUpperCase();
}

/** Pastas que o servidor cria na primeira vez, por área. O time cria as dos produtos dele em "Nova pasta de produto". */
export const HUB_PRODUTOS_INICIAIS: { id: string; nome: string; descricao: string }[] = [
  { id: 'suporte', nome: 'Suporte', descricao: 'Análise de chamados, logs, SQL e pareceres.' },
  { id: 'backend', nome: 'Backend', descricao: 'Serviços, APIs, filas e integrações.' },
  { id: 'frontend', nome: 'Frontend', descricao: 'Telas, componentes e acessibilidade.' },
  { id: 'dados', nome: 'Dados e SQL', descricao: 'Consultas, modelagem e migrações.' },
  { id: 'infra', nome: 'Infraestrutura', descricao: 'Build, deploy, observabilidade e ambientes.' },
  { id: 'geral', nome: 'Vários produtos', descricao: 'O que serve a qualquer produto: revisão, PR, análise.' },
];
