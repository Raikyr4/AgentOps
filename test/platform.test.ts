import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findOnPath, spawnable } from '../src/engine/platform.ts';

const win = process.platform === 'win32';
const dir = () => mkdtempSync(join(tmpdir(), 'agentops-plat-'));

// Atalho no formato que o npm instala no Windows.
const npmShim = (target: string) => [
  '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`, '',
].join('\r\n');

test('script .js/.mjs/.cjs roda com o Node atual', () => {
  for (const f of ['cli.js', 'cli.mjs', 'cli.cjs']) {
    const s = spawnable(join('x', f), ['--a']);
    assert.equal(s.file, process.execPath);
    assert.deepEqual(s.args, [join('x', f), '--a']);
    assert.deepEqual(s.env, { ELECTRON_RUN_AS_NODE: '1' });
  }
});

test('acha o programa no PATH; no Windows, só com extensão', () => {
  const a = dir();
  const b = dir();
  writeFileSync(join(a, 'ferramenta'), '#!/bin/sh');
  writeFileSync(join(b, win ? 'ferramenta.cmd' : 'ferramenta'), '');
  const env = { PATH: [a, b].join(win ? ';' : ':') };
  assert.equal(findOnPath('ferramenta', env), win ? join(b, 'ferramenta.cmd') : join(a, 'ferramenta'));
  assert.equal(findOnPath('nao-existe', env), undefined);
});

test('atalho .cmd do npm roda direto o script do pacote, sem cmd.exe', { skip: !win && 'só no Windows' }, () => {
  const d = dir();
  mkdirSync(join(d, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(d, 'node_modules', 'pkg', 'cli.js'), '');
  writeFileSync(join(d, 'tool.cmd'), npmShim('node_modules\\pkg\\cli.js'));

  // Sem node.exe ao lado: usa o "node" do PATH.
  let s = spawnable(join(d, 'tool.cmd'), ['--v', 'linha 1\nlinha 2']);
  assert.match(s.file, /node(\.exe)?$/i);
  assert.deepEqual(s.args, [join(d, 'node_modules', 'pkg', 'cli.js'), '--v', 'linha 1\nlinha 2']);

  // Com node.exe ao lado do atalho: usa esse.
  writeFileSync(join(d, 'node.exe'), '');
  s = spawnable(join(d, 'tool.cmd'), []);
  assert.equal(s.file, join(d, 'node.exe'));
});

test('atalho .cmd que aponta para um .exe roda o .exe; .cmd desconhecido é recusado', { skip: !win && 'só no Windows' }, () => {
  const d = dir();
  mkdirSync(join(d, 'node_modules', 'pkg', 'bin'), { recursive: true });
  writeFileSync(join(d, 'node_modules', 'pkg', 'bin', 'app.exe'), '');
  writeFileSync(join(d, 'app.cmd'), npmShim('node_modules\\pkg\\bin\\app.exe'));
  const s = spawnable(join(d, 'app.cmd'), ['x']);
  assert.equal(s.file, join(d, 'node_modules', 'pkg', 'bin', 'app.exe'));
  assert.deepEqual(s.args, ['x']);

  writeFileSync(join(d, 'outro.cmd'), '@echo off\r\necho oi %*\r\n');
  assert.throws(() => spawnable(join(d, 'outro.cmd'), []), (e: NodeJS.ErrnoException) => e.code === 'EFTYPE');
});
