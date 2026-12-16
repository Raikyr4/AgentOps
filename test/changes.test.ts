import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../src/core/git.ts';
import { changesSince, fileDiff, snapshot } from '../src/core/changes.ts';

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agentops-changes-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: dir });
  g('init', '-q');
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  writeFileSync(join(dir, 'a.txt'), 'um\ndois\n');
  writeFileSync(join(dir, 'b.txt'), 'b\n');
  writeFileSync(join(dir, 'c.txt'), 'c\n');
  g('add', '.');
  g('commit', '-qm', 'base');
  return dir;
}

test('arquivos alterados: só o que mudou no turno, com +/-', async () => {
  const dir = repo();
  writeFileSync(join(dir, 'c.txt'), 'sujo antes\n'); // já sujo e não mexido no turno
  const antes = await snapshot(git, dir);
  assert.ok(antes);
  writeFileSync(join(dir, 'a.txt'), 'um\nDOIS\ntres\n');
  rmSync(join(dir, 'b.txt'));
  writeFileSync(join(dir, 'novo.txt'), 'x\ny\n');
  const ch = await changesSince(git, dir, antes);
  assert.deepEqual(ch, [
    { caminho: 'a.txt', status: 'M', mais: 2, menos: 1 },
    { caminho: 'b.txt', status: 'D', mais: 0, menos: 1 },
    { caminho: 'novo.txt', status: 'A', mais: 2, menos: 0 },
  ]);
  assert.match(await fileDiff(git, dir, 'a.txt'), /\+DOIS/);
  assert.match(await fileDiff(git, dir, 'novo.txt'), /\+x\n\+y/);
});

test('arquivos alterados: pasta fora do Git não tem resumo', async () => {
  assert.equal(await snapshot(git, mkdtempSync(join(tmpdir(), 'agentops-nogit-'))), undefined);
});
