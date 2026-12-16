// Sincronização, visões da tela e contexto dos agentes a partir da cópia local do SonarQube.
// O "risco combinado" cruza os arquivos que aparecem no stack dos erros de produção (logs do Kibana)
// com os apontamentos e a cobertura do Sonar: o que já quebra lá fora e ainda tem bug ou pouco teste aqui.

import type {
  AgentSonar, SonarConfig, SonarIssueFilter, SonarProjectLink, SonarProjectSummary, SonarProjectView, SonarRiskFile, SonarType,
} from '../../shared/sonar.ts';
import { GATE_LABEL, SONAR_SEVERITY_LABEL, SONAR_TYPE_LABEL } from '../../shared/sonar.ts';
import {
  hotspots as fetchHotspots, measures, openIssues, projectInfo, projectUrl, qualityGate, worstFiles, type SonarConnection,
} from './client.ts';
import type { SonarStore } from './store.ts';

// ---------- sincronização ----------

export interface SyncResult {
  projetos: number;
  atualizados: number;
  avisos: string[];
}

/**
 * Atualiza a cópia local dos projetos da lista. Projeto cuja última análise não mudou não é
 * baixado de novo (a menos que `forcar`). Um projeto que falha não derruba os outros.
 */
export async function syncSonar(o: {
  con: SonarConnection;
  store: SonarStore;
  cfg: SonarConfig;
  forcar?: boolean;
  limiteIssues?: number;
  agora?: () => Date;
  progress?: (texto: string) => void;
  signal?: AbortSignal;
}): Promise<SyncResult> {
  const agora = o.agora ?? (() => new Date());
  const res: SyncResult = { projetos: o.cfg.projetos.length, atualizados: 0, avisos: [] };
  o.store.keepOnly(o.cfg.projetos.map((p) => p.chave));
  const fila = [...o.cfg.projetos];
  const falhas: string[] = [];
  const trabalhar = async () => {
    for (let p = fila.shift(); p; p = fila.shift()) {
      if (o.signal?.aborted) return;
      o.progress?.(`${p.nome}: conferindo a análise`);
      try {
        const info = await projectInfo(o.con, p.chave);
        const atual = o.store.project(p.chave);
        if (!o.forcar && atual && !atual.erro && info.analise && atual.analise === info.analise) {
          o.store.touch(p.chave, agora());
          continue;
        }
        o.progress?.(`${p.nome}: baixando apontamentos`);
        const opcional = <T>(pr: Promise<T[]>, oque: string) => pr.catch((e: Error) => {
          res.avisos.push(`${p.nome}: ${oque} não vieram (${e.message})`);
          return [] as T[];
        });
        const [g, m, issues, hs, arquivos] = await Promise.all([
          qualityGate(o.con, p.chave).catch(() => ({ gate: 'NONE' as const, condicoes: [] })),
          measures(o.con, p.chave),
          info.analise ? openIssues(o.con, p.chave, o.limiteIssues ?? 1500) : Promise.resolve([]),
          info.analise ? opcional(fetchHotspots(o.con, p.chave), 'os hotspots') : Promise.resolve([]),
          info.analise ? opcional(worstFiles(o.con, p.chave), 'os arquivos') : Promise.resolve([]),
        ]);
        if (o.signal?.aborted) return;
        if (!info.analise) res.avisos.push(`${p.nome}: ainda não tem análise no SonarQube.`);
        o.store.replaceProject({ chave: p.chave, nome: info.nome || p.nome, ...(info.analise ? { analise: info.analise } : {}), ...(info.versao ? { versao: info.versao } : {}),
          gate: g.gate, condicoes: g.condicoes, medidas: m, issues, hotspots: hs, arquivos }, agora());
        res.atualizados++;
      } catch (e) {
        const msg = (e as Error).message;
        o.store.setError(p.chave, p.nome, msg, agora());
        falhas.push(`${p.nome}: ${msg}`);
      }
    }
  };
  await Promise.all([trabalhar(), trabalhar()]);
  res.avisos.unshift(...falhas);
  if (o.cfg.projetos.length && falhas.length === o.cfg.projetos.length) throw new Error(falhas[0]);
  return res;
}

// ---------- risco combinado ----------

/** Ponto quente dos logs (ver LogStore.hotspots): arquivo do stack ou, sem ele, a classe. */
export interface LogHotspot {
  local: string;
  arquivo?: string;
  n: number;
  assinaturas: number;
  ambientes: number;
}

const partes = (p: string) => p.replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean);
const semExtensao = (nome: string) => nome.replace(/\.[^.]+$/, '');

/**
 * Acha o arquivo do Sonar de um ponto quente. O stack traz o caminho da máquina que compilou
 * (C:\agent\_work\1\s\src\Vendas\Pedido.cs) e o Sonar, o caminho no repositório (src/Vendas/Pedido.cs):
 * casa pelo fim do caminho. Com mais de um candidato, ganha o que casa mais pastas (precisa de pelo menos uma).
 * Sem arquivo no stack, casa a classe (Acme.Vendas.PedidoService) com o nome do arquivo, se for único.
 */
export function matchFile(h: Pick<LogHotspot, 'local' | 'arquivo'>, arquivos: string[]): string | undefined {
  const porNome = new Map<string, string[]>();
  for (const a of arquivos) {
    const nome = partes(a).at(-1);
    if (nome) porNome.set(nome, [...(porNome.get(nome) ?? []), a]);
  }
  return matchIn(h, porNome);
}

function matchIn(h: Pick<LogHotspot, 'local' | 'arquivo'>, porNome: Map<string, string[]>): string | undefined {
  if (h.arquivo) {
    const log = partes(h.arquivo);
    const candidatos = porNome.get(log.at(-1) ?? '') ?? [];
    if (candidatos.length === 1) return candidatos[0];
    let melhor: string | undefined;
    let melhorN = 1;
    let empate = false;
    for (const c of candidatos) {
      const s = partes(c);
      let n = 0;
      while (n < s.length && n < log.length && s[s.length - 1 - n] === log[log.length - 1 - n]) n++;
      if (n > melhorN) { melhor = c; melhorN = n; empate = false; } else if (n === melhorN) empate = true;
    }
    return empate ? undefined : melhor;
  }
  const classe = h.local.split('.').filter(Boolean).at(-1)?.toLowerCase();
  if (!classe) return undefined;
  const achados: string[] = [];
  for (const [nome, lista] of porNome) if (semExtensao(nome) === classe) achados.push(...lista);
  return achados.length === 1 ? achados[0] : undefined;
}

/**
 * Arquivos que quebram em produção e têm apontamento, hotspot ou pouca cobertura no Sonar.
 * Pontuação: erros em produção (escala log) + tipos de erro + ambientes + apontamentos graves + falta de teste.
 */
export function combinedRisk(store: SonarStore, projeto: string, pontos: LogHotspot[], limite = 30): SonarRiskFile[] {
  const idx = store.fileIndex(projeto);
  if (!idx.size || !pontos.length) return [];
  const porNome = new Map<string, string[]>();
  for (const a of idx.keys()) {
    const nome = partes(a).at(-1);
    if (nome) porNome.set(nome, [...(porNome.get(nome) ?? []), a]);
  }
  const out = new Map<string, SonarRiskFile>();
  for (const h of pontos) {
    const arquivo = matchIn(h, porNome);
    if (!arquivo) continue;
    const s = idx.get(arquivo)!;
    const poucoTeste = s.cobertura !== undefined && s.cobertura < 60;
    if (!s.bugs && !s.vulnerabilidades && !s.hotspots && !s.smells && !poucoTeste) continue;
    const r = out.get(arquivo) ?? { arquivo, sonar: { ...s }, producao: { erros: 0, tipos: 0, ambientes: 0 }, pontuacao: 0 };
    r.producao.erros += h.n;
    r.producao.tipos += h.assinaturas;
    r.producao.ambientes = Math.max(r.producao.ambientes, h.ambientes);
    out.set(arquivo, r);
  }
  for (const r of out.values()) {
    const s = r.sonar;
    const prod = Math.log10(1 + r.producao.erros) * 10 + r.producao.tipos * 6 + r.producao.ambientes * 2;
    const sonar = s.graves * 6 + s.bugs * 4 + s.vulnerabilidades * 4 + s.hotspots * 3 + Math.min(s.smells, 10)
      + (s.cobertura !== undefined && s.cobertura < 60 ? (60 - s.cobertura) / 4 : 0);
    r.pontuacao = Math.round(prod + sonar);
  }
  return [...out.values()].sort((a, b) => b.pontuacao - a.pontuacao).slice(0, limite);
}

// ---------- telas ----------

export function summaries(store: SonarStore, cfg: SonarConfig, risco?: (chave: string) => number): SonarProjectSummary[] {
  const guardados = new Map(store.projects().map((p) => [p.chave, p]));
  const contagens = store.issueCounts();
  const hs = store.hotspotCounts();
  return cfg.projetos.map((l) => {
    const p = guardados.get(l.chave);
    return {
      chave: l.chave,
      nome: p?.nome ?? l.nome,
      ...(l.pasta ? { pasta: l.pasta } : {}),
      gate: p?.gate ?? 'NONE',
      ...(p?.analise ? { analise: p.analise } : {}),
      ...(p?.versao ? { versao: p.versao } : {}),
      medidas: p?.medidas ?? {},
      issues: contagens.get(l.chave) ?? { BUG: 0, VULNERABILITY: 0, CODE_SMELL: 0 },
      hotspots: hs.get(l.chave) ?? 0,
      risco: p && risco ? risco(l.chave) : 0,
      ...(p?.sincronizado ? { sincronizado: p.sincronizado } : {}),
      ...(p?.erro ? { erro: p.erro } : {}),
    };
  });
}

export function projectView(store: SonarStore, cfg: SonarConfig, chave: string, filtro: SonarIssueFilter, pontos: LogHotspot[] | undefined): SonarProjectView | undefined {
  const link = cfg.projetos.find((p) => p.chave === chave);
  if (!link) return undefined;
  const risco = pontos ? combinedRisk(store, chave, pontos) : [];
  const resumo = summaries(store, cfg, () => risco.length).find((p) => p.chave === chave)!;
  const p = store.project(chave);
  const { lista, total } = store.issues(chave, filtro);
  const { porTipo, porSeveridade } = store.issueFacets(chave, filtro.texto);
  return {
    resumo,
    condicoes: p?.condicoes ?? [],
    issues: lista,
    totalIssues: total,
    porTipo,
    porSeveridade,
    hotspots: store.hotspots(chave),
    arquivos: store.files(chave, 100),
    risco,
    temLogs: !!pontos,
    regras: store.topRules(chave),
    ...(cfg.url ? { url: projectUrl(cfg, chave) } : {}),
  };
}

// ---------- ligação projeto do Sonar <-> pasta ----------

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

/** Pasta do AgentOps que parece ser o projeto: chave do sonar-project.properties, nome da pasta ou do repositório. */
export function suggestFolder(remoto: { chave: string; nome: string }, pastas: { caminho: string; nome: string; chaveSonar?: string; repositorio?: string }[]): string | undefined {
  const exata = pastas.find((p) => p.chaveSonar && p.chaveSonar === remoto.chave);
  if (exata) return exata.caminho;
  const alvos = new Set([norm(remoto.chave.split(':').at(-1) ?? remoto.chave), norm(remoto.nome)].filter(Boolean));
  const porNome = pastas.filter((p) => alvos.has(norm(p.nome)) || (p.repositorio && alvos.has(norm(p.repositorio))));
  return porNome.length === 1 ? porNome[0]!.caminho : undefined;
}

/** `sonar.projectKey` do sonar-project.properties. */
export function projectKeyFromProperties(texto: string): string | undefined {
  const m = /^[ \t]*sonar\.projectKey[ \t]*[=:][ \t]*(.+?)[ \t]*$/m.exec(texto);
  return m?.[1] || undefined;
}

// ---------- contexto dos agentes ----------

const NOTA = ['', 'A', 'B', 'C', 'D', 'E'];
export const ratingLetter = (n?: number) => (n ? NOTA[Math.min(5, Math.max(1, Math.round(n)))] ?? '' : '');
const pct = (n?: number) => (n === undefined ? 's/d' : `${n.toFixed(1).replace('.', ',')}%`);

const REGRAS_SONAR = `Como trabalhar com o SonarQube:
- Os apontamentos abaixo vêm da última análise do SonarQube deste projeto. Confira cada um no código antes de mexer: o arquivo pode ter mudado depois da análise.
- Comece pelo "risco combinado" (arquivos que já falham em produção) e pelos mais graves. Bug e vulnerabilidade antes de code smell.
- Para cada um que valer a pena: a causa, a correção (diff ou passos) e um teste que pegaria o problema. Se for falso positivo, diga por quê em uma linha.
- Arquivo com pouca cobertura no risco combinado: proponha os testes que faltam para os fluxos que aparecem nos erros.`;

/** Contexto do Sonar para o agente: quality gate, medidas, risco combinado e os apontamentos do filtro. */
export function sonarBrief(store: SonarStore, cfg: SonarConfig, link: SonarProjectLink, opcoes: AgentSonar, pontos?: LogHotspot[]): string {
  const p = store.project(link.chave);
  const titulo = `# Qualidade do código (SonarQube: ${link.nome}, chave ${link.chave})`;
  if (!p) return [titulo, 'O projeto ainda não foi sincronizado no AgentOps desta máquina (aba Qualidade). Avise isso e siga o pedido só com o código.'].join('\n\n');
  if (!p.analise) return [titulo, 'O SonarQube ainda não tem análise deste projeto. Avise isso e siga o pedido só com o código.'].join('\n\n');
  const m = p.medidas;
  const tipos: SonarType[] = opcoes.tipos?.length ? opcoes.tipos : ['BUG', 'VULNERABILITY'];
  const severidade = opcoes.severidade ?? 'MAJOR';
  const max = Math.min(Math.max(opcoes.max ?? 15, 1), 50);
  const falhas = p.condicoes.filter((c) => c.status === 'ERROR' || c.status === 'WARN');
  const blocos = [
    titulo,
    [
      `- Análise: ${p.analise.slice(0, 16).replace('T', ' ')}${p.versao ? `, versão ${p.versao}` : ''}`,
      `- Quality gate: ${GATE_LABEL[p.gate]}${falhas.length ? ` (${falhas.map((c) => `${c.metrica} ${c.valor ?? '?'}${c.limite ? `, limite ${c.limite}` : ''}`).join('; ')})` : ''}`,
      `- Confiabilidade ${ratingLetter(m.reliability_rating) || 's/d'} (${m.bugs ?? 0} bugs), segurança ${ratingLetter(m.security_rating) || 's/d'} (${m.vulnerabilities ?? 0} vulnerabilidades, ${m.security_hotspots ?? 0} hotspots), manutenibilidade ${ratingLetter(m.sqale_rating) || 's/d'} (${m.code_smells ?? 0} code smells)`,
      `- Cobertura ${pct(m.coverage)}, duplicação ${pct(m.duplicated_lines_density)}${m.ncloc ? `, ${m.ncloc.toLocaleString('pt-BR')} linhas` : ''}`,
    ].join('\n'),
    REGRAS_SONAR,
  ];
  const risco = pontos ? combinedRisk(store, link.chave, pontos, 10) : [];
  if (risco.length) {
    blocos.push(['## Risco combinado (falha em produção + apontamento no Sonar)', ...risco.map((r) => {
      const s = r.sonar;
      const sonar = [s.bugs ? `${s.bugs} bug(s)` : '', s.vulnerabilidades ? `${s.vulnerabilidades} vulnerabilidade(s)` : '', s.hotspots ? `${s.hotspots} hotspot(s)` : '',
        s.smells ? `${s.smells} smell(s)` : '', s.cobertura !== undefined ? `cobertura ${pct(s.cobertura)}` : ''].filter(Boolean).join(', ');
      return `- ${r.arquivo}: ${sonar}; em produção ${r.producao.erros.toLocaleString('pt-BR')} erros, ${r.producao.tipos} tipo(s), ${r.producao.ambientes} ambiente(s)`;
    })].join('\n'));
  }
  const { lista, total } = store.issues(link.chave, { severidade, limite: max }, tipos);
  const filtroTexto = `${tipos.map((t) => SONAR_TYPE_LABEL[t].toLowerCase()).join(', ')}; gravidade ${SONAR_SEVERITY_LABEL[severidade].toLowerCase()} ou maior`;
  if (lista.length) {
    blocos.push([`## Apontamentos abertos (${filtroTexto}; ${lista.length} de ${total})`, ...lista.map((i) =>
      `- [${SONAR_TYPE_LABEL[i.tipo]} · ${SONAR_SEVERITY_LABEL[i.severidade]}] ${i.arquivo ?? '(sem arquivo)'}${i.linha ? `:${i.linha}` : ''}: ${i.mensagem} (regra ${i.regra})`)].join('\n'));
  } else {
    blocos.push(`## Apontamentos abertos\nNenhum apontamento aberto com esse filtro (${filtroTexto}).`);
  }
  const hs = store.hotspots(link.chave, 8).filter((h) => h.probabilidade !== 'LOW');
  if (tipos.includes('VULNERABILITY') && hs.length) {
    blocos.push(['## Hotspots de segurança para revisar', ...hs.map((h) => `- [${h.probabilidade}] ${h.arquivo ?? ''}${h.linha ? `:${h.linha}` : ''}: ${h.mensagem}`)].join('\n'));
  }
  return blocos.join('\n\n');
}
