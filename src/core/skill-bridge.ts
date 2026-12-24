// Skills que o Claude Code enxerga num turno do AgentOps: as das pastas de agentes e as que a pessoa já tem no Claude
// da máquina (~/.claude), quando o turno roda numa conta do AgentOps com pasta própria (CLAUDE_CONFIG_DIR).
//
// Como: uma pasta temporária por turno com `.claude/skills/<nome>` apontando (junção no Windows, link simbólico no resto)
// para a pasta de cada skill, passada ao CLI com --add-dir. O CLI carrega as skills de `.claude/skills` das pastas extras
// com o nome curto, então `/nome` roda como no terminal. Os comandos de ~/.claude/commands e os plugins instalados na conta
// padrão vão por --plugin-dir. A pasta temporária só tem os links: ao apagar, nada do destino é tocado (removeTree usa lstat).
//
// Testado com o Claude Code 2.1.355: skill sem `description` não é carregada (aqui vira uma cópia do SKILL.md com descrição);
// sem `name`, vale o nome da pasta. O link não libera a pasta de destino para leitura (o CLI resolve o caminho real).

import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { Skill } from './config.ts';

export interface SkillBridge {
  /** Pasta temporária (com `.claude/skills`), para o --add-dir. */
  addDirs: string[];
  /** Pastas de plugin (--plugin-dir): os comandos de ~/.claude/commands e os plugins da conta padrão. */
  pluginDirs: string[];
  /** Nome de cada skill ligada → pasta real (para liberar a pasta da skill chamada com /nome). */
  pastas: Map<string, string>;
  cleanup(): void;
}

export interface BridgeInput {
  /** Skills das pastas de agentes, na ordem de preferência (a primeira de cada nome vale). */
  skills: Pick<Skill, 'nome' | 'descricao' | 'pasta' | 'conteudo'>[];
  /** Pasta do Claude da máquina (padrão ~/.claude). */
  claudeHome?: string;
  /** Pasta da conta do turno (CLAUDE_CONFIG_DIR). Sem ela, ou igual à da máquina, o CLI já vê ~/.claude. */
  accountDir?: string;
  /** Pasta do projeto (plugins instalados só para ele). */
  cwd: string;
  /** Onde criar as pastas temporárias (testes). */
  base?: string;
}

const NOME_OK = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const STALE_MS = 24 * 60 * 60 * 1000;
const norm = (p: string) => resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

function isDir(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

/** Apaga uma árvore sem seguir links: link (ou junção) é removido como link, o destino fica intacto. */
export function removeTree(dir: string): void {
  let st;
  try { st = lstatSync(dir); } catch { return; }
  if (st.isSymbolicLink()) {
    try { unlinkSync(dir); } catch { try { rmdirSync(dir); } catch { /* fica para a próxima limpeza */ } }
    return;
  }
  if (!st.isDirectory()) {
    try { unlinkSync(dir); } catch { /* idem */ }
    return;
  }
  for (const nome of readdirSync(dir)) removeTree(join(dir, nome));
  try { rmdirSync(dir); } catch { /* idem */ }
}

/** Apaga as pastas de turnos antigos (o app fechou no meio de um turno). */
export function cleanupStaleBridges(base: string, agora = Date.now()): void {
  if (!isDir(base)) return;
  for (const nome of readdirSync(base)) {
    const p = join(base, nome);
    try {
      if (agora - lstatSync(p).mtimeMs > STALE_MS) removeTree(p);
    } catch { /* outra limpeza chegou antes */ }
  }
}

function link(alvo: string, caminho: string): boolean {
  try {
    symlinkSync(alvo, caminho, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

/** `name:` do frontmatter de um SKILL.md (o nome que o CLI usa), ou undefined. */
function frontmatterName(arquivo: string): string | undefined {
  try {
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(arquivo, 'utf8'));
    const n = m && /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(m[1]!);
    return n ? n[1]!.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Nomes das skills (pastas com SKILL.md) dentro de `dir`. */
function skillDirsIn(dir: string): { nome: string; pasta: string }[] {
  if (!isDir(dir)) return [];
  const out: { nome: string; pasta: string }[] = [];
  for (const d of readdirSync(dir)) {
    const pasta = join(dir, d);
    if (isDir(pasta) && existsSync(join(pasta, 'SKILL.md'))) out.push({ nome: frontmatterName(join(pasta, 'SKILL.md')) ?? d, pasta });
  }
  return out;
}

function readJson(file: string): unknown {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; }
}

/**
 * Plugins instalados no Claude da máquina que valem para este turno: os do escopo de usuário ligados em
 * ~/.claude/settings.json e os instalados para esta pasta de projeto. Fora os que a conta já tem instalados.
 */
export function machinePlugins(claudeHome: string, cwd: string, accountDir?: string): string[] {
  type Entry = { scope?: string; projectPath?: string; installPath?: string };
  const lista = (home: string) => ((readJson(join(home, 'plugins', 'installed_plugins.json')) as { plugins?: Record<string, Entry[]> } | undefined)?.plugins ?? {});
  const ligados = ((readJson(join(claudeHome, 'settings.json')) as { enabledPlugins?: Record<string, unknown> } | undefined)?.enabledPlugins ?? {});
  const daConta = accountDir ? new Set(Object.keys(lista(accountDir))) : new Set<string>();
  const projeto = norm(cwd);
  const out: string[] = [];
  for (const [chave, entradas] of Object.entries(lista(claudeHome))) {
    if (daConta.has(chave)) continue;
    for (const e of Array.isArray(entradas) ? entradas : []) {
      const vale = (e.scope === 'user' && ligados[chave] === true)
        || ((e.scope === 'project' || e.scope === 'local') && !!e.projectPath && norm(e.projectPath) === projeto);
      if (vale && e.installPath && isDir(e.installPath)) out.push(e.installPath);
    }
  }
  return [...new Set(out)];
}

/** Monta a pasta temporária do turno. Nunca lança: se algo falha, o turno roda sem a ponte. */
export function prepareSkillBridge(input: BridgeInput): SkillBridge {
  const base = input.base ?? join(tmpdir(), 'agentops-skills');
  const vazio: SkillBridge = { addDirs: [], pluginDirs: [], pastas: new Map(), cleanup: () => {} };
  let root: string | undefined;
  try {
    cleanupStaleBridges(base);
    root = join(base, randomUUID());
    const destino = join(root, '.claude', 'skills');
    mkdirSync(destino, { recursive: true });
    const pastas = new Map<string, string>();
    const usados = new Set<string>();
    const pluginDirs: string[] = [];

    for (const s of input.skills) {
      const chave = s.nome.toLowerCase();
      if (!NOME_OK.test(s.nome) || usados.has(chave) || !isAbsolute(s.pasta) || !existsSync(join(s.pasta, 'SKILL.md'))) continue;
      const caminho = join(destino, s.nome);
      if (s.descricao?.trim() && frontmatterName(join(s.pasta, 'SKILL.md')) === s.nome) {
        if (!link(s.pasta, caminho)) continue;
      } else {
        // Sem descrição (ou com outro nome no frontmatter) o CLI não carregaria: vai uma cópia do SKILL.md com os dois.
        mkdirSync(caminho, { recursive: true });
        const descricao = (s.descricao?.trim() || `Skill ${s.nome} das pastas de agentes do AgentOps.`).replace(/\s+/g, ' ');
        writeFileSync(join(caminho, 'SKILL.md'), [
          '---', `name: ${s.nome}`, `description: ${JSON.stringify(descricao)}`, '---',
          `Pasta desta skill (arquivos de apoio e scripts): ${s.pasta}`, '', s.conteudo,
        ].join('\n'), 'utf8');
      }
      usados.add(chave);
      pastas.set(s.nome, s.pasta);
    }

    const home = input.claudeHome ?? join(homedir(), '.claude');
    const outraConta = !!input.accountDir && norm(input.accountDir) !== norm(home);
    if (outraConta) {
      // As skills da pessoa no Claude da máquina, fora as que a conta já tem com o mesmo nome.
      const daConta = new Set(skillDirsIn(join(input.accountDir!, 'skills')).map((s) => s.nome.toLowerCase()));
      for (const s of skillDirsIn(join(home, 'skills'))) {
        const chave = s.nome.toLowerCase();
        if (!NOME_OK.test(s.nome) || usados.has(chave) || daConta.has(chave)) continue;
        if (!link(s.pasta, join(destino, s.nome))) continue;
        usados.add(chave);
        pastas.set(s.nome, s.pasta);
      }
      // Comandos (~/.claude/commands): um plugin só com a pasta de comandos; /comando continua valendo sem o prefixo.
      if (isDir(join(home, 'commands')) && !isDir(join(input.accountDir!, 'commands'))) {
        const plugin = join(root, 'claude-da-maquina');
        mkdirSync(plugin, { recursive: true });
        if (link(join(home, 'commands'), join(plugin, 'commands'))) pluginDirs.push(plugin);
      }
      pluginDirs.push(...machinePlugins(home, input.cwd, input.accountDir));
    }

    const pasta = root;
    return { addDirs: [pasta], pluginDirs, pastas, cleanup: () => removeTree(pasta) };
  } catch {
    if (root) removeTree(root);
    return vazio;
  }
}

/** Nome da skill chamada no começo da mensagem (`/nome ...`), se houver. */
export function leadingSkill(texto: string): string | undefined {
  const m = /^\s*\/([a-z0-9][a-z0-9._:-]*)(?:\s|$)/i.exec(texto);
  if (!m) return undefined;
  const nome = m[1]!;
  // `/plugin:skill` chama a skill de um plugin; a pasta liberada é a da skill.
  return nome.includes(':') ? nome.split(':').pop() : nome;
}
