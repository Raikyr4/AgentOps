// Hub de agentes e de skills, lado do app: monta o pacote de um agente (o arquivo dele e as skills que usa, com os arquivos
// de apoio) ou de uma skill sozinha, e instala um pacote baixado numa pasta de agentes, em dois tempos (plano e gravação),
// sem sobrescrever nada calado.
// O pacote baixado é conferido aqui de novo: o app não confia no servidor.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseAgent, readConfigFiles, splitFrontmatter, type Agent, type Config, type Skill } from './config.ts';
import { scopedConfig } from './library.ts';
import {
  HUB_LIMITES, isScript, packageBytes, packagePathProblem, packageProblems, recursosOf, scanSecrets, slugify,
  type HubAgentMeta, type HubFile, type HubInstallItem, type HubPublishPreview, type HubSkillMeta, type HubTipo,
} from '../shared/hub.ts';

const BINARIO = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|7z|gz|tar|rar|exe|dll|so|dylib|bin|pyc|class|jar|xlsx?|docx?|pptx?|mp[34]|wav|woff2?|ttf|otf|db|sqlite)$/i;
const SKILL_DIR_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

const slash = (p: string) => p.split(/[\\/]/).join('/');
const normText = (s: string) => s.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

export interface BuiltPackage<M extends HubAgentMeta | HubSkillMeta = HubAgentMeta | HubSkillMeta> {
  meta: M;
  arquivos: HubFile[];
  bloqueios: string[];
  avisos: string[];
}

/**
 * Pacote de um agente da configuração: o .md como está no disco e, de cada skill citada (da mesma pasta primeiro),
 * o SKILL.md e os arquivos de apoio de texto. Binários e arquivos grandes ficam de fora com aviso; segredo no texto bloqueia.
 */
export function buildPackage(cfg: Config, agent: Agent, read: (abs: string) => Buffer = (p) => readFileSync(p)): BuiltPackage<HubAgentMeta> {
  const avisos: string[] = [];
  const bloqueios: string[] = [];
  const arquivos: HubFile[] = [{ caminho: `agents/${agent.nome}.md`, conteudo: normText(read(agent.arquivo).toString('utf8')) }];
  const skills = scopedConfig(cfg, agent.origem).skills;
  const usadas: string[] = [];
  const pastas = new Set<string>();
  for (const nome of agent.skills) {
    const k = skills.find((s) => s.nome === nome);
    if (!k) { avisos.push(`A skill "${nome}" não foi encontrada: o agente vai sem ela.`); continue; }
    let dir = skillDir(k);
    while (pastas.has(dir.toLowerCase())) dir = `${dir}-2`;
    pastas.add(dir.toLowerCase());
    usadas.push(nome);
    arquivos.push(...packSkill(k, dir, read, avisos));
  }
  checkSecrets(arquivos, bloqueios, avisos);
  bloqueios.push(...packageProblems(arquivos, agent.nome));
  if (arquivos.length > 1 && arquivos.some((f) => isScript(f.caminho))) avisos.push('O pacote leva scripts: quem instalar vai poder rodá-los no nível Comandos.');
  const meta: HubAgentMeta = {
    nome: agent.nome,
    ...(agent.titulo ? { titulo: agent.titulo } : {}),
    motor: agent.motor,
    ...(agent.modelo ? { modelo: agent.modelo } : {}),
    ...(agent.esforco ? { esforco: agent.esforco } : {}),
    ...(agent.rosto ? { rosto: agent.rosto } : {}),
    ...(agent.cor ? { cor: agent.cor } : {}),
    ...(agent.humor ? { humor: agent.humor } : {}),
    skills: usadas,
    recursos: recursosOf(agent),
  };
  return { meta, arquivos, bloqueios: [...new Set(bloqueios)], avisos };
}

/** Pasta da skill dentro do pacote: a do disco, se for um nome aceito; senão, um slug. */
function skillDir(k: Skill): string {
  const dir = basename(k.pasta);
  return SKILL_DIR_RE.test(dir) ? dir : slugify(dir) || slugify(k.nome) || 'skill';
}

/** SKILL.md e arquivos de apoio de texto de uma skill, em `skills/<dir>/`. Binários e grandes ficam de fora com aviso. */
function packSkill(k: Skill, dir: string, read: (abs: string) => Buffer, avisos: string[]): HubFile[] {
  const out: HubFile[] = [{ caminho: `skills/${dir}/SKILL.md`, conteudo: normText(read(join(k.pasta, 'SKILL.md')).toString('utf8')) }];
  for (const rel of k.apoio ?? []) {
    const caminho = `skills/${dir}/${slash(rel)}`;
    if (BINARIO.test(rel)) { avisos.push(`${caminho}: arquivo binário fica de fora.`); continue; }
    const problema = packagePathProblem(caminho);
    if (problema) { avisos.push(`${caminho}: fica de fora (${problema}).`); continue; }
    let buf: Buffer;
    try { buf = read(join(k.pasta, rel)); } catch { avisos.push(`${caminho}: não deu para ler.`); continue; }
    if (buf.length > HUB_LIMITES.arquivoBytes) { avisos.push(`${caminho}: maior que ${Math.round(HUB_LIMITES.arquivoBytes / 1024)} KB, fica de fora.`); continue; }
    if (buf.subarray(0, 8000).includes(0)) { avisos.push(`${caminho}: arquivo binário fica de fora.`); continue; }
    out.push({ caminho, conteudo: normText(buf.toString('utf8')) });
  }
  return out;
}

function checkSecrets(arquivos: HubFile[], bloqueios: string[], avisos: string[]): void {
  for (const h of scanSecrets(arquivos)) {
    const onde = `${h.caminho}, linha ${h.linha}`;
    if (h.tipo === 'segredo') bloqueios.push(`${onde}: parece ${h.rotulo}. Tire do arquivo antes de publicar (nada de contas, tokens ou senhas nas pastas de agentes).`);
    else avisos.push(`${onde}: tem ${h.rotulo}. Confira se é só um exemplo.`);
  }
}

/** Título da skill: o primeiro `# ` do SKILL.md, se for diferente do nome. */
function skillTitle(k: Skill): string | undefined {
  const t = splitFrontmatter(k.conteudo).body.split('\n').find((l) => /^#\s+\S/.test(l))?.replace(/^#\s+/, '').trim();
  return t && t.toLowerCase() !== k.nome.toLowerCase() ? t.slice(0, 80) : undefined;
}

/** Pacote de uma skill sozinha: a pasta dela (SKILL.md e arquivos de apoio de texto). */
export function buildSkillPackage(skill: Skill, read: (abs: string) => Buffer = (p) => readFileSync(p)): BuiltPackage<HubSkillMeta> {
  const avisos: string[] = [];
  const bloqueios: string[] = [];
  const arquivos = packSkill(skill, skillDir(skill), read, avisos);
  checkSecrets(arquivos, bloqueios, avisos);
  bloqueios.push(...packageProblems(arquivos, skill.nome, 'skill'));
  if (arquivos.some((f) => isScript(f.caminho))) avisos.push('O pacote leva scripts: quem instalar vai poder rodá-los no nível Comandos.');
  const titulo = skillTitle(skill);
  const meta: HubSkillMeta = {
    nome: skill.nome,
    ...(titulo ? { titulo } : {}),
    ...(skill.descricao ? { descricao: skill.descricao.slice(0, 400) } : {}),
    ...(skill.grupo ? { grupo: skill.grupo } : {}),
  };
  return { meta, arquivos, bloqueios: [...new Set(bloqueios)], avisos };
}

/** Prévia que a janela de publicar mostra (sem o conteúdo dos arquivos). */
export function previewOf(p: BuiltPackage): Omit<HubPublishPreview, 'existente'> {
  return {
    meta: p.meta,
    arquivos: p.arquivos.map((f) => ({ caminho: f.caminho, bytes: Buffer.byteLength(f.conteudo), script: isScript(f.caminho) })),
    bytes: packageBytes(p.arquivos),
    bloqueios: p.bloqueios,
    avisos: p.avisos,
  };
}

// ---------- instalar ----------

interface PlanEntry extends HubInstallItem {
  chave: string;
  /** Pasta (absoluta) onde os arquivos vão; para o agente, o arquivo. */
  destino: string;
  /** Arquivos do pacote desta entrada, com o caminho relativo ao destino. */
  arquivosDoItem: { rel: string; conteudo: string }[];
}

/** Nome da skill pelo SKILL.md (frontmatter `name` ou `nome`), senão a pasta. */
function skillNameOf(conteudo: string, dir: string): string {
  const { data } = splitFrontmatter(conteudo);
  return (typeof data.name === 'string' && data.name.trim()) || (typeof data.nome === 'string' && data.nome.trim()) || dir;
}

/** Confere o pacote baixado antes de qualquer gravação: caminhos, limites e o agente (ou a skill) que ele diz ser. */
export function checkDownloaded(arquivos: HubFile[], nome: string, tipo: HubTipo = 'agente'): void {
  const problemas = packageProblems(arquivos, nome, tipo);
  if (problemas.length) throw new Error(`Pacote recusado: ${problemas.slice(0, 3).join('; ')}`);
  if (tipo === 'skill') {
    const md = arquivos.find((f) => /^skills\/[^/]+\/SKILL\.md$/.test(f.caminho))!;
    const dito = skillNameOf(md.conteudo, md.caminho.split('/')[1]!);
    if (dito !== nome) throw new Error(`O SKILL.md diz outro nome ("${dito}").`);
    return;
  }
  const md = arquivos.find((f) => f.caminho === `agents/${nome}.md`)!;
  const agente = parseAgent(md.conteudo, md.caminho);
  if (agente.nome !== nome) throw new Error(`O arquivo do agente diz outro nome ("${agente.nome}").`);
}

const sameText = (abs: string, conteudo: string) => {
  try {
    return normText(readFileSync(abs, 'utf8')) === normText(conteudo);
  } catch {
    return false;
  }
};

function plan(root: string, arquivos: HubFile[], nome: string, tipo: HubTipo): PlanEntry[] {
  checkDownloaded(arquivos, nome, tipo);
  const atual = readConfigFiles(root);
  const out: PlanEntry[] = [];
  if (tipo === 'agente') {
    const md = arquivos.find((f) => f.caminho === `agents/${nome}.md`)!;
    const existente = atual.agents.find((a) => a.nome === nome);
    const arquivoAgente = existente ? join(root, existente.arquivo) : join(root, 'agents', `${nome}.md`);
    out.push({
      chave: `agente:${nome}`, tipo: 'agente', nome,
      estado: !existsSync(arquivoAgente) ? 'novo' : sameText(arquivoAgente, md.conteudo) ? 'igual' : 'difere',
      local: slash(relative(root, arquivoAgente)), arquivos: 1, scripts: 0,
      destino: arquivoAgente, arquivosDoItem: [{ rel: '', conteudo: md.conteudo }],
    });
  }
  const grupos = new Map<string, { rel: string; conteudo: string }[]>();
  for (const f of arquivos) {
    const partes = f.caminho.split('/');
    if (partes[0] !== 'skills') continue;
    grupos.set(partes[1]!, [...(grupos.get(partes[1]!) ?? []), { rel: partes.slice(2).join('/'), conteudo: f.conteudo }]);
  }
  for (const [dir, itens] of grupos) {
    const skillNome = skillNameOf(itens.find((i) => i.rel === 'SKILL.md')!.conteudo, dir);
    const ja = atual.skills.find((k) => k.nome === skillNome);
    const destino = ja ? ja.pasta : join(root, 'skills', dir);
    const existe = existsSync(join(destino, 'SKILL.md'));
    out.push({
      chave: `skill:${skillNome}`, tipo: 'skill', nome: skillNome,
      estado: !existe ? 'novo' : itens.every((i) => sameText(join(destino, i.rel), i.conteudo)) ? 'igual' : 'difere',
      local: slash(relative(root, destino)), arquivos: itens.length, scripts: itens.filter((i) => isScript(i.rel)).length,
      destino, arquivosDoItem: itens,
    });
  }
  return out;
}

/** O que instalar faria na pasta (raiz de configuração), sem gravar nada. Skill: `nome` é o do SKILL.md. */
export function installPlan(root: string, arquivos: HubFile[], nome: string, tipo: HubTipo = 'agente'): (HubInstallItem & { chave: string })[] {
  return plan(root, arquivos, nome, tipo).map(({ destino: _d, arquivosDoItem: _a, ...item }) => item);
}

/**
 * Grava o pacote: itens novos sempre; os que diferem só se a chave estiver em `substituir` (`agente:<nome>`, `skill:<nome>`);
 * iguais ficam. Nunca escreve fora da raiz. Devolve os arquivos gravados (absolutos, barras normais).
 */
export function applyInstall(root: string, arquivos: HubFile[], nome: string, substituir: string[] = [], tipo: HubTipo = 'agente'): string[] {
  const base = resolve(root);
  const dentro = (abs: string) => {
    const rel = relative(base, resolve(abs));
    return !!rel && !rel.startsWith('..') && !/^[a-z]:/i.test(rel) && !rel.startsWith('/') && !rel.startsWith('\\');
  };
  const gravados: string[] = [];
  for (const e of plan(root, arquivos, nome, tipo)) {
    if (e.estado === 'igual' || (e.estado === 'difere' && !substituir.includes(e.chave))) continue;
    for (const f of e.arquivosDoItem) {
      const alvo = f.rel ? join(e.destino, ...f.rel.split('/')) : e.destino;
      if (!dentro(alvo)) throw new Error(`Caminho fora da pasta de agentes: ${f.rel || e.local}`);
      mkdirSync(dirname(alvo), { recursive: true });
      writeFileSync(alvo, f.conteudo, 'utf8');
      gravados.push(slash(alvo));
    }
  }
  return gravados;
}
