// Atualização do próprio app pelas releases do GitHub (Raikyr4/AgentOps).
// Sem acesso às releases (sem rede, por exemplo), a busca falha em silêncio e tenta de novo na próxima rodada.
// Só roda no app instalado: baixa em segundo plano e instala ao reiniciar (ou ao fechar).
// Agentes, skills e workflows não passam por aqui: chegam pelo botão "Carregar".

import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { AppUpdateInfo } from '../shared/api.ts';

const { autoUpdater } = electronUpdater;
const INTERVALO = 4 * 60 * 60 * 1000;

let atual: AppUpdateInfo = { estado: 'nada' };

export const appUpdate = (): AppUpdateInfo => atual;

export function startUpdater(send: (info: AppUpdateInfo) => void): void {
  if (!app.isPackaged) return;
  const set = (info: AppUpdateInfo) => {
    atual = info;
    send(info);
  };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (i) => set({ estado: 'baixando', versao: i.version }));
  autoUpdater.on('update-downloaded', (i) => set({ estado: 'pronta', versao: i.version }));
  autoUpdater.on('error', (err) => {
    // Sem internet ou GitHub fora: tenta de novo na próxima rodada, sem incomodar.
    console.error('Atualização do app falhou:', err);
    if (atual.estado === 'baixando') set({ estado: 'nada' });
  });
  const check = () => void autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, INTERVALO).unref();
}

export function installUpdate(): void {
  if (atual.estado === 'pronta') autoUpdater.quitAndInstall();
}
