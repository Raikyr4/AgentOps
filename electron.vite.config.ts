import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

export default defineConfig({
  main: {
    // logs-worker: a coleta dos logs roda numa thread à parte (src/main/logs-worker.ts)
    build: { rolldownOptions: { input: { index: 'src/main/index.ts', 'logs-worker': 'src/main/logs-worker.ts' } } },
  },
  // Preload com sandbox precisa ser CommonJS.
  preload: {
    build: {
      rolldownOptions: {
        input: { index: 'src/preload/index.ts' },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    build: { rolldownOptions: { input: { index: resolve('src/renderer/index.html') } } },
    resolve: { alias: { '@': resolve('src/renderer/src') } },
    plugins: [react(), tailwindcss()],
  },
});
