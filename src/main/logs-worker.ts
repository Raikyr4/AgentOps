// Coleta dos logs numa thread à parte. Baixar, converter (JSON.parse de páginas grandes), calcular a
// assinatura e gravar no SQLite custa segundos por hora de logs num cluster cheio: na thread principal
// isso travava a janela. Aqui a thread principal só recebe o andamento.
//
// A thread abre a própria conexão com o logs.db (WAL: a interface continua lendo enquanto ela grava).
// A senha chega pela memória do processo (workerData), nunca por disco, linha de comando ou log.

import { parentPort, workerData } from 'node:worker_threads';
import { collect, type CollectProgress } from '../core/logs/collect.ts';
import { connection } from '../core/logs/kibana.ts';
import { Noise } from '../core/logs/noise.ts';
import { LogStore } from '../core/logs/store.ts';
import type { LogsConfig } from '../core/logs/types.ts';

export type WorkerMessage =
  | { tipo: 'progresso'; p: CollectProgress }
  | { tipo: 'medida'; m: { fonte: string; de: string; documentos: number; baixarMs: number; gravarMs: number } }
  | { tipo: 'fim'; r: Awaited<ReturnType<typeof collect>> }
  | { tipo: 'erro'; erro: string };

const { arquivo, cfg, senha } = workerData as { arquivo: string; cfg: LogsConfig; senha?: string };
const porta = parentPort!;
const enviar = (m: WorkerMessage) => porta.postMessage(m);
const ctrl = new AbortController();
porta.on('message', (m) => { if (m === 'parar') ctrl.abort(); });

const store = new LogStore(arquivo);
// o banco fecha antes do aviso de fim: a thread principal grava logo em seguida (fim da coleta, achados)
let final: WorkerMessage;
try {
  const r = await collect({
    store, cfg, noise: new Noise(cfg.ruido), con: connection(cfg, senha), signal: ctrl.signal,
    progresso: (p) => enviar({ tipo: 'progresso', p }),
    medida: (m) => enviar({ tipo: 'medida', m }),
  });
  final = { tipo: 'fim', r };
} catch (e) {
  final = { tipo: 'erro', erro: (e as Error).message };
} finally {
  store.close();
}
enviar(final);
porta.close();
