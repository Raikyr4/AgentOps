import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeAdapter } from '../src/engine/claude.ts';
import { codexAdapter } from '../src/engine/codex.ts';
import { minPermission, type PermissionLevel, type RunOptions } from '../src/engine/types.ts';
import { parseAgent, serializeAgent } from '../src/core/config.ts';
import { Store } from '../src/core/db.ts';
import { Runner, agentExtras, skillDirs } from '../src/core/runner.ts';
import type { Config } from '../src/core/config.ts';

const base: RunOptions = { engine: 'claude', prompt: 'oi', cwd: '.' };
const args = (a: typeof claudeAdapter, o: Partial<RunOptions>) => a.buildCommand({ ...base, ...o }).args.join(' ');

test('permissão: flags do claude por nível', () => {
  // Trecho de uma lista de ferramentas (--allowedTools ou --disallowedTools) até a próxima opção.
  const lista = (a: string, flag: string) => a.split(`${flag} `)[1]?.split(' --')[0] ?? '';
  const editar = args(claudeAdapter, {});
  assert.match(editar, /--permission-mode acceptEdits/);
  // Editar: sem terminal. Bash e PowerShell saem do turno (o allowed-tools de uma skill não os traz de volta).
  assert.doesNotMatch(lista(editar, '--allowedTools'), /Bash|PowerShell/);
  assert.equal(lista(editar, '--disallowedTools'), 'Bash PowerShell');
  assert.match(editar, /Editar arquivos\..*nível Comandos/s);
  // Só leitura: dontAsk com as ferramentas de leitura (o modo plan recusava também o navegador e as ferramentas do AgentOps).
  const leitura = args(claudeAdapter, { permission: 'leitura', mcpServers: [{ name: 'agentops_navegador', url: 'http://127.0.0.1:1/mcp', token: 't' }] });
  assert.match(leitura, /--permission-mode dontAsk --allowedTools Read Glob Grep/);
  assert.match(leitura, /mcp__agentops_navegador/);
  assert.doesNotMatch(leitura, /--permission-mode plan/);
  // Skill entra (as skills rodam com /nome); gravar e rodar comandos saem do turno.
  assert.match(lista(leitura, '--allowedTools'), /\bSkill\b/);
  assert.doesNotMatch(lista(leitura, '--allowedTools'), /\b(Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell)\b/);
  assert.equal(lista(leitura, '--disallowedTools'), 'Write Edit MultiEdit NotebookEdit Bash PowerShell');
  assert.match(claudeAdapter.buildCommand({ ...base, permission: 'leitura', instructions: 'Seja breve.' }).args.join(' '), /Só leitura\..*\n\nSeja breve\./s);
  assert.match(args(claudeAdapter, { permission: 'comandos' }), /--permission-mode acceptEdits --allowedTools Bash PowerShell/);
  assert.doesNotMatch(args(claudeAdapter, { permission: 'comandos' }), /--disallowedTools/);
  const total = args(claudeAdapter, { permission: 'total' });
  assert.match(total, /--dangerously-skip-permissions/);
  assert.doesNotMatch(total, /--permission-mode/);
});

test('permissão: Editar e Comandos perguntam ao AgentOps; Só leitura e Total não', () => {
  for (const permission of ['editar', 'comandos'] as const) {
    const a = args(claudeAdapter, { permission });
    assert.match(a, /--input-format stream-json/, permission);
    assert.match(a, /--permission-prompts host --permission-prompt-tool stdio/, permission);
  }
  for (const permission of ['leitura', 'total'] as const) assert.doesNotMatch(args(claudeAdapter, { permission }), /--permission-prompt/, permission);
  // A lista de aprovação vira "perguntar" só no Comandos; no Editar, "negar".
  const editar = claudeAdapter.buildCommand({ ...base, approvalCommands: ['git push'] }).args;
  assert.match(editar[editar.indexOf('--settings') + 1]!, /"deny"/);
});

test('permissão: Claude in Chrome liga --chrome e libera as ferramentas (no Só leitura, só as de ler)', () => {
  assert.doesNotMatch(args(claudeAdapter, {}), /--chrome|claude-in-chrome/);
  const editar = args(claudeAdapter, { chrome: true });
  assert.match(editar, /--chrome/);
  assert.match(editar, /--allowedTools mcp__claude-in-chrome(\s|$)/);
  const leitura = args(claudeAdapter, { chrome: true, permission: 'leitura' });
  assert.match(leitura, /mcp__claude-in-chrome__read_page/);
  assert.doesNotMatch(leitura, /mcp__claude-in-chrome(\s|$)|mcp__claude-in-chrome__(computer|form_input|javascript_tool)/);
  assert.match(args(claudeAdapter, { chrome: true, permission: 'total' }), /--dangerously-skip-permissions.*--chrome/);
});

test('permissão: flags do codex por nível, inclusive ao retomar', () => {
  assert.match(args(codexAdapter, {}), /--sandbox workspace-write/);
  assert.match(args(codexAdapter, { permission: 'leitura' }), /--sandbox read-only/);
  assert.match(args(codexAdapter, { permission: 'comandos', sessionId: 's1' }), /-c sandbox_mode="workspace-write"/);
  assert.match(args(codexAdapter, { permission: 'total', sessionId: 's1' }), /--dangerously-bypass-approvals-and-sandbox/);
  assert.doesNotMatch(args(codexAdapter, { permission: 'total' }), /--sandbox/);
});

test('permissão: não é campo do agente; permissao no arquivo antigo é ignorado', () => {
  const a = parseAgent('---\nnome: qa\nmotor: claude\npermissao: root\n---\nTeste.', 'agents/qa.md');
  assert.equal('permissao' in a, false);
  assert.doesNotMatch(serializeAgent(a), /permissao/);
  assert.equal(minPermission('total', 'editar'), 'editar');
  assert.equal(minPermission('leitura', 'total'), 'leitura');
});

test('permissão: todo agente segue o teto da máquina', async () => {
  const config: Config = {
    agents: [
      { nome: 'a', motor: 'claude', skills: [], instrucoes: '', arquivo: 'agents/a.md' },
      { nome: 'b', motor: 'claude', skills: [], instrucoes: '', arquivo: 'agents/b.md' },
    ],
    skills: [], workflows: [], problemas: [],
  };
  const run = async (teto: PermissionLevel, agente: string) => {
    const store = new Store(':memory:');
    const calls: RunOptions[] = [];
    const runner = new Runner({
      store, config: () => config, accountDir: async () => undefined, emit: () => {}, permissionCeiling: () => teto,
      runTurn: async function* (o) { calls.push(o); yield { type: 'done', text: 'ok' }; },
    });
    const p = store.addProject('p', mkdtempSync(join(tmpdir(), 'agentops-perm-')));
    const c = store.createChat(p.id, { tipo: 'agente', nome: agente });
    await runner.send(c.id, 'oi');
    return [calls[0]!.permission, store.listMessages(c.id).at(-1)!.permissao];
  };
  assert.deepEqual(await run('total', 'a'), ['total', 'total']);
  assert.deepEqual(await run('total', 'b'), ['total', 'total']);
  assert.deepEqual(await run('comandos', 'a'), ['comandos', 'comandos']);
  assert.deepEqual(await run('leitura', 'b'), ['leitura', 'leitura']);
});

test('agente: chrome: sim vai e volta do arquivo e chega ao turno', () => {
  const a = parseAgent('---\nnome: zendesk\nmotor: claude\nchrome: sim\n---\nLê chamados.', 'agents/zendesk.md');
  assert.equal(a.chrome, true);
  assert.match(serializeAgent(a), /^chrome: sim$/m);
  assert.equal(parseAgent('---\nnome: x\nmotor: claude\n---\nOi.', 'agents/x.md').chrome, undefined);
  assert.deepEqual(agentExtras({ ...a, skills: [] }), { chrome: true });
});

test('agente: a pasta skills/ da pasta do agente vai junto com as das skills (para criar skill nova)', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'agentops-skilldirs-'));
  const usada = join(pasta, '.agentops', 'skills', 'usada');
  mkdirSync(usada, { recursive: true });
  writeFileSync(join(usada, 'SKILL.md'), '# usada');
  const skills = [{ nome: 'usada', conteudo: '', arquivo: 'skills/usada/SKILL.md', pasta: usada, origem: pasta }] as never;
  assert.deepEqual(skillDirs({ skills: ['usada'], origem: pasta }, skills), [usada, join(pasta, '.agentops', 'skills')]);
  // Pasta sem skills/: nada a mais.
  const vazia = mkdtempSync(join(tmpdir(), 'agentops-skilldirs-'));
  assert.deepEqual(skillDirs({ skills: [], origem: vazia }, []), []);
});
