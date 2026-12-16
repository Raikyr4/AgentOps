// Gerenciar contas pelo terminal, enquanto a interface não existe.
//
//   node scripts/accounts.ts list
//   node scripts/accounts.ts add claude conta-1 --dir ~/.claude   # reaproveita o login que você já tem
//   node scripts/accounts.ts add claude conta-2                   # cria ~/.agentops/accounts/claude/conta-2
//   node scripts/accounts.ts login claude conta-2                 # abre o login oficial no navegador
//   node scripts/accounts.ts add codex pessoal --dir ~/.codex
//   node scripts/accounts.ts default claude conta-2
//   node scripts/accounts.ts remove claude conta-2

import { parseArgs } from 'node:util';
import {
  accountStatus, addAccount, loadAccounts, loginAccount, removeAccount,
  resolveAccountDir, setDefaultAccount,
} from '../src/engine/index.ts';
import type { EngineName } from '../src/engine/index.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { dir: { type: 'string' } },
});
const [command, engineArg, name] = positionals;
const engines: EngineName[] = ['claude', 'codex'];

function engine(): EngineName {
  if (!engines.includes(engineArg as EngineName)) fail('Informe o motor: claude ou codex.');
  return engineArg as EngineName;
}
function accountName(): string {
  if (!name) fail('Informe o nome da conta.');
  return name;
}
function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

try {
  switch (command) {
    case 'list': {
      const data = await loadAccounts();
      for (const e of engines) {
        const entry = data[e];
        console.log(`${e}:`);
        if (!entry || !Object.keys(entry.accounts).length) { console.log('  (nenhuma conta)'); continue; }
        for (const n of Object.keys(entry.accounts)) {
          const dir = resolveAccountDir(data, e, n)!;
          const st = await accountStatus(e, dir).catch((err) => ({ loggedIn: false, detail: err.message }));
          const mark = entry.default === n ? '*' : ' ';
          console.log(`  ${mark} ${n.padEnd(14)} ${st.loggedIn ? 'logada' : 'NÃO logada'} · ${st.detail}`);
        }
      }
      break;
    }
    case 'add': {
      const e = engine();
      const n = accountName();
      await addAccount(e, n, values.dir);
      console.log(`Conta "${n}" cadastrada para ${e}.`);
      if (!values.dir) console.log(`Agora faça o login: node scripts/accounts.ts login ${e} ${n}`);
      break;
    }
    case 'login': {
      const e = engine();
      const dir = resolveAccountDir(await loadAccounts(), e, accountName())!;
      await loginAccount(e, dir);
      const st = await accountStatus(e, dir);
      console.log(st.loggedIn ? `Pronto: ${st.detail}` : `Login não confirmado: ${st.detail}`);
      break;
    }
    case 'default':
      await setDefaultAccount(engine(), accountName());
      console.log('Conta padrão atualizada.');
      break;
    case 'remove':
      await removeAccount(engine(), accountName());
      console.log('Conta removida do AgentOps. A pasta de login continua no disco.');
      break;
    default:
      fail('Comandos: list | add <motor> <nome> [--dir pasta] | login <motor> <nome> | default <motor> <nome> | remove <motor> <nome>');
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
