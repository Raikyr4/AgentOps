// Perfis prontos para o assistente "Montar o time de suporte". Cada um só preenche o formulário com convenções comuns
// (branch, commit, PR, campos do log): a equipe confere, ajusta e completa os endereços dela. O que é de uma equipe só
// (endereços, organizações, bases, produtos) nunca entra aqui: fica no perfil.yaml da pasta de agentes dela.

import { EMPTY_PROFILE, type SupportProfile } from './support-profile.ts';

export interface SupportPreset {
  id: string;
  nome: string;
  descricao: string;
  perfil: SupportProfile;
}

/** Ponto de partida do assistente quando a pasta ainda não tem um perfil. */
export const DEFAULT_PRESET = 'em-branco';

const MODELO_PR = [
  '**DEFEITO**:',
  '',
  '-   NEGÓCIO: <o que não funcionava, na visão de quem usa o sistema>',
  '',
  '-   TÉCNICO: <a falha concreta no código: arquivo, método, condição errada>',
  '',
  '**SOLUÇÃO**: <o que foi alterado, camada por camada>',
  '',
  '**CAUSA RAIZ**: <o que originou o problema; se veio de uma alteração anterior: autor, data, commit e PR>',
  '',
  '**TESTES**: <roteiro numerado: pré-condição, passo a passo, resultado esperado, como era antes, regressão>',
  '',
  '**INFLUÊNCIAS**: <telas, endpoints, rotinas e clientes que passam pelo mesmo código>',
  '',
  '**OBSERVAÇÃO**: <fora do escopo, dívida identificada, dependência de configuração>',
  '',
  '**VERSÃO**: <branch de destino>',
  '',
  'Refs #<issue>',
].join('\n');

const COMMIT_CONVENCIONAL = [
  '<tipo>(<escopo>): <resumo curto em português, no infinitivo, sem ponto final>',
  '',
  '<1 a 3 frases: a causa e como foi resolvida>',
  '',
  'Refs #<issue>',
  '',
  'Tipos: feat, fix, refactor, chore, docs, test, perf, style. Escopo: a área tocada; mais de 2 áreas, sem escopo.',
  'Linha 1 com até 72 caracteres. Nunca Fixes, Closes ou Resolves (fecham a issue no merge, antes do teste).',
].join('\n');

const COMMIT_COM_ITEM = [
  '<tipo>(<escopo>): <resumo curto em português, no infinitivo, sem ponto final>',
  '',
  '<Item>. <1 a 3 frases: o quê e o porquê>.',
  '',
  'Tipos: feat, fix, refactor, chore, docs, test, perf, style. Escopo: a área tocada; mais de 2 áreas, sem escopo.',
  'Item obrigatório, primeira palavra do corpo, com o número do quadro (Bug 1234, Item 5678). Sem ele no pedido, no nome',
  'do branch nem nos commits do branch: pergunte. Linha 1 com até 72 caracteres.',
].join('\n');

/** Campos do log no padrão ECS (os mesmos da aba Logs). Só aparecem no perfil quando a equipe informa o Kibana. */
const CAMPOS_ECS: Partial<SupportProfile> = {
  campoMensagem: 'message',
  campoVersao: 'service.version',
  campoCliente: 'labels.tenant',
  logsNotas: [
    '@timestamp em UTC: converta o horário do chamado antes de filtrar e de volta ao relatar.',
    'Mensagem longa: match_phrase no campo de texto, nunca no .keyword.',
    'Use o primeiro erro do horário: o secundário mascara a causa.',
  ].join('\n'),
};

export const SUPPORT_PRESETS: SupportPreset[] = [
  {
    id: 'em-branco',
    nome: 'Em branco',
    descricao: 'Comece do zero e preencha com os sistemas da sua equipe.',
    perfil: { ...EMPTY_PROFILE },
  },
  {
    id: 'github',
    nome: 'Um produto no GitHub',
    descricao: 'Issues e PR no GitHub, commit convencional, modelo de PR com defeito e causa raiz, verificador de SQL e comparação de extrações. Faltam só os endereços.',
    perfil: {
      ...EMPTY_PROFILE,
      ...CAMPOS_ECS,
      quadro: 'github',
      regras: 'Requisitos e documentação oficial do produto; legislação quando a regra vem da lei. Cada fonte com trecho, caminho e peso.',
      linhas: 'Cada versão entregue tem uma tag (v<versão>): decida pelo que está gravado no arquivo de versão, não pelo nome do branch.',
      plataforma: 'github',
      branch: 'fix/<issue>-<resumo>',
      protegidas: 'main, master, develop, release/*',
      commit: COMMIT_CONVENCIONAL,
      tituloPr: '#<issue> <título da issue>',
      modeloPr: MODELO_PR,
      ferramentas: ['verificador-de-sql', 'comparar-extracoes'],
    },
  },
  {
    id: 'azure-varios-produtos',
    nome: 'Vários produtos no Azure DevOps',
    descricao: 'Para quem atende vários produtos: quadro e PR no Azure DevOps, commit com o número do item, consulta de requisitos e validação de XML. Cadastre os produtos no catálogo.',
    perfil: {
      ...EMPTY_PROFILE,
      ...CAMPOS_ECS,
      quadro: 'azure',
      regras: 'Requisitos de cada produto: skill consultar-requisitos. Produto sem pasta de requisitos: diga que a regra não está documentada.',
      outrasFontes: 'Catálogo de produtos: de qual produto é o chamado, índices, repositório e dependências.',
      linhas: 'Cada release é um branch com o número da versão: antes de analisar, leia o branch da versão do cliente.',
      plataforma: 'azure',
      branch: 'bugfix/<item>-<resumo> (bug) ou feature/<item>-<resumo> (melhoria)',
      protegidas: 'main, master, develop, release/*',
      commit: COMMIT_COM_ITEM,
      tituloPr: '<item> <título do item>',
      modeloPr: MODELO_PR.replace('Refs #<issue>', 'Item: #<item>'),
      ferramentas: ['verificador-de-sql', 'validar-xml-api', 'consultar-requisitos'],
    },
  },
];
