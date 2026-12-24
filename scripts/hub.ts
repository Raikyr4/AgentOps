// Sobe o servidor do hub de agentes nesta máquina ou num servidor do time.
//
//   npm run hub
//
// Variáveis (todas opcionais):
//   HUB_PORTA  porta (padrão 4317)
//   HUB_HOST   endereço de escuta (padrão 127.0.0.1; 0.0.0.0 abre para a rede)
//   HUB_DADOS  pasta do banco (padrão ~/.agentops-hub)
//   HUB_TOKEN  token exigido em todo pedido (cada pessoa cadastra em Hub do time > Servidor do hub)

import { homedir } from 'node:os';
import { join } from 'node:path';
import { startHubServer } from '../src/hub/server.ts';
import { HUB_PORTA_PADRAO } from '../src/shared/hub.ts';

const env = process.env;
const porta = Number(env.HUB_PORTA) || HUB_PORTA_PADRAO;
const host = env.HUB_HOST?.trim() || '127.0.0.1';
const dados = env.HUB_DADOS?.trim() || join(homedir(), '.agentops-hub');

const hub = await startHubServer({ dados, porta, host, token: env.HUB_TOKEN?.trim() || undefined, log: (l) => console.log(l) });
console.log(`Hub de agentes no ar em ${hub.url}`);
console.log(`Dados em ${join(dados, 'hub.db')}${env.HUB_TOKEN ? ' · token exigido' : ''}`);
if (host === '0.0.0.0') console.log('Aberto para a rede: os colegas usam o endereço desta máquina na porta', porta);

const sair = () => {
  void hub.close().then(() => process.exit(0));
};
process.on('SIGINT', sair);
process.on('SIGTERM', sair);
