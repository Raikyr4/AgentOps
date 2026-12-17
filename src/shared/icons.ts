// Ícones escolhidos pelo usuário: por erro (assinatura), por tipo de erro, por categoria e por cliente.
// Módulo puro (sem Electron nem React): vale para o processo principal, a interface e os testes.
// Os nomes são os ids do AgentOps (em kebab-case, os nomes de ícone da biblioteca da interface);
// só a interface (src/renderer/src/lib/icons.tsx) liga cada nome ao componente.

import { CATEGORY_INFO, isCategory } from './category.ts';

/** Severidade de um erro, para o ícone padrão e a cor. */
export type Severity = 'critica' | 'alta' | 'media' | 'baixa';

export const SEVERITIES: Severity[] = ['critica', 'alta', 'media', 'baixa'];

export const SEVERITY_LABEL: Record<Severity, string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

export type IconGroup = 'erro' | 'infra' | 'dados' | 'negocio' | 'cliente';

export const ICON_GROUP_LABEL: Record<IconGroup, string> = {
  erro: 'Erros',
  infra: 'Infraestrutura',
  dados: 'Dados e segurança',
  negocio: 'Negócio',
  cliente: 'Clientes',
};

export const ICON_GROUPS: IconGroup[] = ['erro', 'infra', 'dados', 'negocio', 'cliente'];

export interface CuratedIcon {
  nome: string;
  rotulo: string;
  grupo: IconGroup;
}

/**
 * Conjunto curado do seletor. O nome gravado é o daqui: trocar um nome apaga a escolha de quem o usou,
 * então só acrescente. A lista da interface (lib/icons.tsx) precisa ter exatamente estes nomes.
 */
export const CURATED_ICONS = [
  // erros
  { nome: 'bug', rotulo: 'Bug', grupo: 'erro' },
  { nome: 'octagon-x', rotulo: 'Crítico', grupo: 'erro' },
  { nome: 'triangle-alert', rotulo: 'Alerta', grupo: 'erro' },
  { nome: 'circle-alert', rotulo: 'Atenção', grupo: 'erro' },
  { nome: 'info', rotulo: 'Informação', grupo: 'erro' },
  { nome: 'circle-x', rotulo: 'Falha', grupo: 'erro' },
  { nome: 'circle-help', rotulo: 'Desconhecido', grupo: 'erro' },
  { nome: 'flame', rotulo: 'Urgente', grupo: 'erro' },
  { nome: 'zap', rotulo: 'Instável', grupo: 'erro' },
  { nome: 'skull', rotulo: 'Fatal', grupo: 'erro' },
  { nome: 'siren', rotulo: 'Emergência', grupo: 'erro' },
  { nome: 'ban', rotulo: 'Bloqueado', grupo: 'erro' },
  // infraestrutura
  { nome: 'server', rotulo: 'Servidor', grupo: 'infra' },
  { nome: 'server-crash', rotulo: 'Servidor caiu', grupo: 'infra' },
  { nome: 'database', rotulo: 'Banco de dados', grupo: 'infra' },
  { nome: 'database-zap', rotulo: 'Falha no banco', grupo: 'infra' },
  { nome: 'hard-drive', rotulo: 'Disco', grupo: 'infra' },
  { nome: 'cpu', rotulo: 'Processador', grupo: 'infra' },
  { nome: 'memory-stick', rotulo: 'Memória', grupo: 'infra' },
  { nome: 'network', rotulo: 'Rede', grupo: 'infra' },
  { nome: 'wifi-off', rotulo: 'Sem conexão', grupo: 'infra' },
  { nome: 'plug-zap', rotulo: 'Integração', grupo: 'infra' },
  { nome: 'link-2-off', rotulo: 'Link quebrado', grupo: 'infra' },
  { nome: 'timer', rotulo: 'Tempo esgotado', grupo: 'infra' },
  { nome: 'gauge', rotulo: 'Desempenho', grupo: 'infra' },
  { nome: 'clock', rotulo: 'Agendamento', grupo: 'infra' },
  // dados e segurança
  { nome: 'file-json', rotulo: 'Formato inválido', grupo: 'dados' },
  { nome: 'file-warning', rotulo: 'Arquivo com problema', grupo: 'dados' },
  { nome: 'braces', rotulo: 'Código', grupo: 'dados' },
  { nome: 'hash', rotulo: 'Identificador', grupo: 'dados' },
  { nome: 'table', rotulo: 'Tabela', grupo: 'dados' },
  { nome: 'calendar-x', rotulo: 'Data inválida', grupo: 'dados' },
  { nome: 'lock', rotulo: 'Acesso negado', grupo: 'dados' },
  { nome: 'key-round', rotulo: 'Credencial', grupo: 'dados' },
  { nome: 'shield-alert', rotulo: 'Segurança', grupo: 'dados' },
  { nome: 'fingerprint', rotulo: 'Autenticação', grupo: 'dados' },
  { nome: 'user-x', rotulo: 'Usuário inválido', grupo: 'dados' },
  // negócio
  { nome: 'credit-card', rotulo: 'Pagamento', grupo: 'negocio' },
  { nome: 'banknote', rotulo: 'Financeiro', grupo: 'negocio' },
  { nome: 'receipt', rotulo: 'Nota fiscal', grupo: 'negocio' },
  { nome: 'shopping-cart', rotulo: 'Venda', grupo: 'negocio' },
  { nome: 'package', rotulo: 'Estoque', grupo: 'negocio' },
  { nome: 'truck', rotulo: 'Entrega', grupo: 'negocio' },
  { nome: 'mail', rotulo: 'E-mail', grupo: 'negocio' },
  { nome: 'bell-ring', rotulo: 'Notificação', grupo: 'negocio' },
  { nome: 'scale', rotulo: 'Fiscal', grupo: 'negocio' },
  { nome: 'users', rotulo: 'Pessoas', grupo: 'negocio' },
  // clientes
  { nome: 'building-2', rotulo: 'Empresa', grupo: 'cliente' },
  { nome: 'building', rotulo: 'Escritório', grupo: 'cliente' },
  { nome: 'store', rotulo: 'Loja', grupo: 'cliente' },
  { nome: 'factory', rotulo: 'Indústria', grupo: 'cliente' },
  { nome: 'warehouse', rotulo: 'Armazém', grupo: 'cliente' },
  { nome: 'landmark', rotulo: 'Governo ou banco', grupo: 'cliente' },
  { nome: 'hospital', rotulo: 'Hospital', grupo: 'cliente' },
  { nome: 'pill', rotulo: 'Farmácia', grupo: 'cliente' },
  { nome: 'school', rotulo: 'Escola', grupo: 'cliente' },
  { nome: 'tractor', rotulo: 'Agro', grupo: 'cliente' },
  { nome: 'utensils', rotulo: 'Restaurante', grupo: 'cliente' },
  { nome: 'briefcase', rotulo: 'Serviços', grupo: 'cliente' },
  // acrescentados com as categorias de erro (src/shared/category.ts)
  { nome: 'circle-slash', rotulo: 'Valor nulo', grupo: 'erro' },
  { nome: 'megaphone', rotulo: 'Alerta da aplicação', grupo: 'erro' },
  { nome: 'settings', rotulo: 'Configuração', grupo: 'infra' },
  { nome: 'shuffle', rotulo: 'Concorrência', grupo: 'infra' },
  { nome: 'clipboard-x', rotulo: 'Regra de negócio', grupo: 'negocio' },
] as const satisfies readonly CuratedIcon[];

/** Nome de um ícone do conjunto curado. */
export type IconName = (typeof CURATED_ICONS)[number]['nome'];

const NOMES = new Set<string>(CURATED_ICONS.map((i) => i.nome));

export const isIconName = (nome: unknown): nome is IconName => typeof nome === 'string' && NOMES.has(nome);

export const iconLabel = (nome: string): string | undefined => CURATED_ICONS.find((i) => i.nome === nome)?.rotulo;

/** Ícone de um erro sem escolha do usuário. */
export const SEVERITY_DEFAULT_ICON: Record<Severity, IconName> = {
  critica: 'octagon-x',
  alta: 'triangle-alert',
  media: 'circle-alert',
  baixa: 'info',
};

/** Escolha de um cliente: um ícone do conjunto ou uma imagem pequena (data URL PNG, JPEG ou WebP). Vazio = iniciais. */
export interface ClientIcon {
  icone?: string;
  imagem?: string;
}

/**
 * Ícones escolhidos, nos ajustes do app (chave `icones`). Mapa vazio ou chave ausente = usar o padrão.
 * - `erros`: por id da assinatura do erro.
 * - `tipos`: pela exceção raiz (`tipo_raiz`), vale para todos os erros desse tipo.
 * - `categorias`: pela categoria do erro (src/shared/category.ts), no lugar do ícone padrão dela.
 * - `clientes`: pela chave de `clientIconKey`.
 */
export interface IconPrefs {
  erros: Record<string, string>;
  tipos: Record<string, string>;
  categorias: Record<string, string>;
  clientes: Record<string, ClientIcon>;
}

export const emptyIconPrefs = (): IconPrefs => ({ erros: {}, tipos: {}, categorias: {}, clientes: {} });

/** De onde veio o ícone de um erro. `categoria` = escolhido para a categoria; `padrao-categoria` = o padrão dela. */
export type ErrorIconSource = 'assinatura' | 'tipo' | 'categoria' | 'padrao-categoria' | 'severidade';

/**
 * Ícone de um erro, do mais específico para o mais geral: o escolhido para a assinatura, o do tipo, o escolhido
 * para a categoria, o padrão da categoria e, sem categoria reconhecida, o padrão da severidade.
 */
export function resolveErrorIcon(
  prefs: IconPrefs | null | undefined,
  alvo: { assinatura?: string; tipo?: string; categoria?: string; severidade?: Severity },
): { nome: IconName; origem: ErrorIconSource } {
  const daAssinatura = alvo.assinatura ? prefs?.erros[alvo.assinatura] : undefined;
  if (isIconName(daAssinatura)) return { nome: daAssinatura, origem: 'assinatura' };
  const doTipo = alvo.tipo ? prefs?.tipos[alvo.tipo] : undefined;
  if (isIconName(doTipo)) return { nome: doTipo, origem: 'tipo' };
  const daCategoria = alvo.categoria ? prefs?.categorias?.[alvo.categoria] : undefined;
  if (isIconName(daCategoria)) return { nome: daCategoria, origem: 'categoria' };
  const padrao = isCategory(alvo.categoria) ? CATEGORY_INFO[alvo.categoria].icone : undefined;
  if (padrao) return { nome: padrao, origem: 'padrao-categoria' };
  return { nome: SEVERITY_DEFAULT_ICON[alvo.severidade ?? 'media'], origem: 'severidade' };
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Nome comparável: sem acento, sem pontuação, minúsculo e com espaços simples ("Acme S.A." = "ACME SA"). */
export function normalizeName(nome: string): string {
  return semAcento(nome).toLowerCase().replace(/[.']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Chave do ícone de um cliente da tela de Ambientes.
 * - Com nome: `n:` + o nome normalizado. O nome é o que o usuário reconhece e sobrevive à troca do id do
 *   ambiente; o mesmo cliente em produção e homologação (ambientes diferentes) fica com um ícone só.
 *   Se o cadastro importado grafar o nome de outro jeito do que os logs, a chave muda e o ícone precisa
 *   ser escolhido de novo.
 * - Sem nome (só o tenant): `k:` + a chave da linha (ambiente + tenant). Ela depende do id do ambiente,
 *   que muda quando um cadastro passa a dar outro id ao ambiente; por isso fica só como reserva.
 */
export function clientIconKey(c: { chave: string; nome?: string }): string {
  const nome = c.nome ? normalizeName(c.nome) : '';
  return nome ? `n:${nome}` : `k:${c.chave}`;
}

// Palavras que não entram nas iniciais: preposições e formas jurídicas.
const IGNORADAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'the', 'of', 'and', 'sa', 'ltda', 'me', 'epp', 'eireli', 'cia', 'inc', 'llc']);

/**
 * Iniciais de um cliente, até 2 letras: primeira letra das duas primeiras palavras que contam
 * ("Lojas Aurora S.A." = "LA"); com uma palavra só, as duas primeiras letras ("Acme" = "AC").
 * Sem nada aproveitável, "?".
 */
export function clientInitials(nome: string | undefined): string {
  const palavras = semAcento(nome ?? '').replace(/[.']/g, '').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const contam = palavras.filter((p) => !IGNORADAS.has(p.toLowerCase()));
  const lista = contam.length ? contam : palavras;
  if (!lista.length) return '?';
  if (lista.length === 1) return lista[0]!.slice(0, 2).toUpperCase();
  return (lista[0]![0]! + lista[1]![0]!).toUpperCase();
}
