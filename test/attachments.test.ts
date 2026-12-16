import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileName, looksLikePath, splitAttachments, withAttachments } from '../src/shared/attachments.ts';
import { findTarget, isRiskyFile, parseTarget, safeName, stageBytes, stageFile } from '../src/core/stage.ts';
import { getAdapter } from '../src/engine/run.ts';

test('anexos viajam no fim do texto e voltam em fichas', () => {
  const texto = withAttachments('Resuma', ['C:\\a\\x.pdf', '/tmp/y.png']);
  assert.deepEqual(splitAttachments(texto), { texto: 'Resuma', anexos: ['C:\\a\\x.pdf', '/tmp/y.png'] });
  assert.deepEqual(splitAttachments('oi'), { texto: 'oi', anexos: [] });
  assert.equal(withAttachments('oi', []), 'oi');
  assert.deepEqual(splitAttachments('a\n\n[Arquivos anexados]\nsolto'), { texto: 'a\n\n[Arquivos anexados]\nsolto', anexos: [] });
  assert.equal(fileName('C:\\a\\b\\x.pdf'), 'x.pdf');
});

test('reconhece caminhos no código inline', () => {
  for (const ok of ['src/app.ts', 'C:\\x\\y.txt', 'relatorio.xlsx', 'src/app.ts:42']) assert.ok(looksLikePath(ok), ok);
  for (const no of ['npm run dev', 'https://x.com/a', 'foo', 'a b.txt']) assert.ok(!looksLikePath(no), no);
});

test('copia anexos para a pasta do AgentOps sem sobrescrever', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentops-stage-'));
  const origem = join(dir, 'doc.txt');
  writeFileSync(origem, 'oi');
  const root = join(dir, 'anexos');
  const a = stageFile(root, 'chat-1', origem);
  const b = stageFile(root, 'chat-1', origem);
  assert.notEqual(a.caminho, b.caminho);
  assert.equal(readFileSync(a.caminho, 'utf8'), 'oi');
  assert.equal(stageFile(root, 'chat-1', a.caminho).caminho, a.caminho);
  assert.equal(readFileSync(stageBytes(root, 'chat-1', '../../x.png', new Uint8Array([1, 2])).caminho).length, 2);
  assert.throws(() => stageFile(root, 'chat-1', dir), /Pastas/);
  assert.equal(safeName('a/b\\c:d.txt'), 'c_d.txt');
});

test('links do agente: web, file://, caminho relativo, com linha', () => {
  assert.deepEqual(parseTarget('https://x.com/a'), { tipo: 'url', url: 'https://x.com/a' });
  assert.throws(() => parseTarget('javascript:alert(1)'), /não abre/);
  const dir = mkdtempSync(join(tmpdir(), 'agentops-link-'));
  writeFileSync(join(dir, 'a b.txt'), 'x');
  const rel = parseTarget('a%20b.txt:12');
  assert.equal(rel.tipo, 'arquivo');
  assert.equal(findTarget(dir, rel.tipo === 'arquivo' ? rel.candidatos : []), join(dir, 'a b.txt'));
  assert.equal(findTarget(dir, ['nao-existe.txt']), undefined);
  assert.ok(isRiskyFile('x.BAT') && isRiskyFile('a.ps1') && !isRiskyFile('a.pdf'));
});

test('Claude libera a pasta dos anexos', () => {
  const c = getAdapter('claude').buildCommand({ engine: 'claude', prompt: 'oi', cwd: '.', addDirs: ['/x/anexos'] });
  assert.deepEqual(c.args.slice(c.args.indexOf('--add-dir'), c.args.indexOf('--add-dir') + 2), ['--add-dir', '/x/anexos']);
  assert.ok(!getAdapter('claude').buildCommand({ engine: 'claude', prompt: 'oi', cwd: '.' }).args.includes('--add-dir'));
});
