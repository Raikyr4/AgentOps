#!/usr/bin/env node
// CLI falso para os testes: grava os argumentos recebidos e imprime uma saída gravada.
import { readFileSync, writeFileSync } from 'node:fs';

const record = process.env.FAKE_RECORD;
if (record) {
  // Prompt pela entrada padrão: `-p` sem texto (Claude) ou `-` no fim (Codex). Só aí lê o stdin,
  // senão um teste que deixa o stdin aberto travaria aqui.
  const argv = process.argv.slice(2);
  const p = argv.indexOf('-p');
  const viaStdin = (p >= 0 && (argv[p + 1] ?? '--').startsWith('--')) || argv.at(-1) === '-';
  let stdin = null;
  if (viaStdin) try { stdin = readFileSync(0, 'utf8') || null; } catch { /* stdin ignorado */ }
  writeFileSync(record, JSON.stringify({
    args: process.argv.slice(2),
    stdin,
    cwd: process.cwd(),
    claudeConfigDir: process.env.CLAUDE_CONFIG_DIR ?? null,
    codexHome: process.env.CODEX_HOME ?? null,
  }));
}

if (process.env.FAKE_STDERR) process.stderr.write(process.env.FAKE_STDERR);
if (process.env.FAKE_OUTPUT) process.stdout.write(readFileSync(process.env.FAKE_OUTPUT, 'utf8'));
process.exit(Number(process.env.FAKE_EXIT ?? 0));
