// Teste manual do motor, sem interface.
//
//   node scripts/try-engine.ts --engine claude --cwd ~/projetos/api "explique este projeto"
//   node scripts/try-engine.ts --engine claude --resume <id> "agora liste os endpoints"
//   node scripts/try-engine.ts --engine codex --account pessoal --model gpt-5 "rode os testes"
//
// Usa sua assinatura de verdade: cada execução gasta cota.

import { parseArgs } from 'node:util';
import { loadAccounts, resolveAccountDir, runTurn } from '../src/engine/index.ts';
import type { EngineName } from '../src/engine/index.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    engine: { type: 'string', default: 'claude' },
    cwd: { type: 'string', default: process.cwd() },
    resume: { type: 'string' },
    model: { type: 'string' },
    account: { type: 'string' },
    instructions: { type: 'string' },
  },
});

const prompt = positionals.join(' ');
if (!prompt) {
  console.error('Uso: node scripts/try-engine.ts [--engine claude|codex] [--cwd pasta] [--resume id] [--model m] [--account nome] "mensagem"');
  process.exit(2);
}

const engine = values.engine as EngineName;
const accountDir = resolveAccountDir(await loadAccounts(), engine, values.account);
const controller = new AbortController();
process.on('SIGINT', () => controller.abort());

for await (const ev of runTurn({
  engine,
  prompt,
  cwd: values.cwd!,
  sessionId: values.resume,
  model: values.model,
  instructions: values.instructions,
  accountDir,
  signal: controller.signal,
})) {
  switch (ev.type) {
    case 'session': console.error(`[sessão ${ev.sessionId}]`); break;
    case 'text': process.stdout.write(ev.text); break;
    case 'tool': console.error(`\n[ferramenta: ${ev.name}]`); break;
    case 'done':
      console.error(`\n[fim · sessão ${ev.sessionId} · tokens ${ev.usage?.inputTokens ?? '?'}/${ev.usage?.outputTokens ?? '?'}]`);
      break;
    case 'error':
      console.error(`\n[erro] ${ev.message}`);
      process.exitCode = 1;
      break;
  }
}
