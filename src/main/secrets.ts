// Segredos locais (token do GitHub, senha do Kibana), cifrados com o safeStorage do Electron:
// DPAPI do usuário no Windows, Keychain no macOS, libsecret no Linux. Ficam nos ajustes do banco local,
// só cifrados. Nenhum segredo volta para a interface, vai para log ou para o ambiente dos agentes.

import { safeStorage } from 'electron';
import type { Store } from '../core/db.ts';

const KEY = (nome: string) => `segredo:${nome}`;

export interface Secrets {
  get(nome: string): string | undefined;
  set(nome: string, valor: string): void;
  remove(nome: string): void;
  has(nome: string): boolean;
}

export function createSecrets(store: Store): Secrets {
  const memo = new Map<string, string>();
  return {
    get(nome) {
      if (memo.has(nome)) return memo.get(nome);
      const blob = store.getSetting<string>(KEY(nome));
      if (!blob) return undefined;
      try {
        const valor = safeStorage.decryptString(Buffer.from(blob, 'base64'));
        memo.set(nome, valor);
        return valor;
      } catch {
        // Cifrado por outro usuário ou outra máquina: não serve aqui.
        return undefined;
      }
    },
    set(nome, valor) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Este sistema não oferece cofre para guardar segredos com segurança.');
      store.setSetting(KEY(nome), safeStorage.encryptString(valor).toString('base64'));
      memo.set(nome, valor);
    },
    remove(nome) {
      store.setSetting(KEY(nome), undefined);
      memo.delete(nome);
    },
    has(nome) {
      return !!store.getSetting<string>(KEY(nome));
    },
  };
}
