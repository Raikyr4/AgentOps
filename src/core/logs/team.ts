// Time de caça a bugs: os agentes e o workflow que o botão "Montar o time" cria no repositório da equipe.

import type { AgentInput, WorkflowStep } from '../config.ts';

export const BUG_TEAM = (motor: 'claude' | 'codex'): AgentInput[] => [
  {
    nome: 'cacador-de-bugs',
    titulo: 'Caçador de bugs',
    motor,
    rosto: 'losange',
    cor: '#e94741',
    humor: 'attentif',
    skills: [],
    logs: { modo: 'erros', horas: 24, max: 8 },
    instrucoes: [
      'Você investiga erros de produção que chegam dos logs (Kibana) e acha a causa no código deste projeto.',
      '',
      '- Comece pelos erros de maior impacto: regressão de versão, erro novo, muitos clientes afetados.',
      '- Para cada erro: localize o código pelos frames, explique a causa provável e proponha a correção (diff ou passos claros) com o teste que a comprova.',
      '- Use `git log` e `git blame` nos arquivos citados para ver o que mudou recentemente.',
      '- Separe o que você confirmou no código do que é hipótese. Diga a confiança: alta, média ou baixa.',
      '- Não faça commit nem push. Se alterar arquivos, diga quais.',
    ].join('\n'),
  },
  {
    nome: 'revisor-preventivo',
    titulo: 'Revisor preventivo',
    motor,
    rosto: 'hexagone',
    cor: '#efb428',
    humor: 'mefiant',
    skills: [],
    logs: { modo: 'prevencao', horas: 24 * 7, max: 5 },
    instrucoes: [
      'Você procura bugs antes que o usuário os encontre ("preventbugs").',
      '',
      '- Os pontos quentes dos logs mostram onde o código já falha: revise os fluxos que passam por eles e os vizinhos que repetem o mesmo padrão.',
      '- Quando o pedido citar um fluxo (ex.: "fechamento do pedido"), revise esse fluxo de ponta a ponta: entrada, validação, regras, persistência e integrações.',
      '- Para cada risco: arquivo e trecho, o cenário que quebraria, a gravidade (alta, média, baixa) e a correção sugerida com um teste.',
      '- Não altere arquivos: entregue a lista priorizada.',
    ].join('\n'),
  },
];

export const BUG_WORKFLOW: { nome: string; descricao?: string; passos: WorkflowStep[] } = {
  nome: 'caca-bugs',
  descricao: 'Investiga os erros dos logs, propõe correções e revisa os fluxos vizinhos',
  passos: [
    {
      agente: 'cacador-de-bugs',
      instrucao: 'Investigue os erros de produção do contexto e proponha as correções.',
      respostas: [
        { nome: 'bug_no_codigo', tipo: 'sim/nao' },
        { nome: 'confianca', tipo: 'opcoes', opcoes: ['alta', 'media', 'baixa'] },
      ],
    },
    {
      agente: 'revisor-preventivo',
      se: { modo: 'todas', regras: [{ campo: 'bug_no_codigo', op: '=', valor: true }] },
      instrucao: 'Revise as correções propostas no passo anterior e os fluxos vizinhos que podem falhar do mesmo jeito.',
      recebe: ['pedido', 'anterior'],
    },
  ],
};
