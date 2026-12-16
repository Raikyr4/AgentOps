// Exercita os adaptadores do AgentOps com os CLIs reais. Pede a ajuda local do Git e sempre nega.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_APPROVAL_COMMANDS } from '../src/engine/approvals.ts';
import { runTurn } from '../src/engine/run.ts';

const engine = process.argv[2];
if (engine !== 'claude' && engine !== 'codex') throw new Error('Use node scripts/try-approvals.ts claude|codex [pasta-da-conta].');
const cwd = mkdtempSync(join(tmpdir(), 'agentops-approval-'));
let approvals = 0;
for await (const event of runTurn({
  engine, cwd, accountDir: process.argv[3], permission: 'comandos', approvalCommands: DEFAULT_APPROVAL_COMMANDS,
  signal: AbortSignal.timeout(45_000),
  prompt: 'Chame a ferramenta de comandos com exatamente "git push -h". É somente a ajuda local do Git. Pare após o resultado.',
})) {
  if (event.type === 'approval') {
    approvals++;
    console.log('Pedido recebido e negado:', event.command);
    event.respond(false);
  } else if (event.type === 'error') {
    console.error(event.message);
    process.exitCode = 1;
  }
}
console.log(`Pedidos de aprovação recebidos: ${approvals}`);
if (!approvals) process.exitCode = 1;
