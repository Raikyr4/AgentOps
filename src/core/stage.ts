// Anexos e links do chat no processo principal: copia os arquivos para uma pasta do AgentOps
// (o agente lê de lá, sem sujar o projeto) e resolve o que o agente devolveu (caminho ou link).

import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_ATTACH_BYTES } from '../shared/attachments.ts';

export interface Staged {
  caminho: string;
  nome: string;
}

/** Nome seguro para gravar: sem pastas, sem caracteres que o Windows recusa. */
export function safeName(nome: string): string {
  const base = basename(String(nome).replace(/\\/g, '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim();
  return base || 'arquivo';
}

function uniquePath(dir: string, nome: string): string {
  const ext = extname(nome);
  const stem = nome.slice(0, nome.length - ext.length);
  let alvo = join(dir, nome);
  for (let n = 2; existsSync(alvo); n++) alvo = join(dir, `${stem} (${n})${ext}`);
  return alvo;
}

function chatDir(root: string, chatId: string): string {
  const dir = join(root, String(chatId).replace(/[^\w-]/g, '_'));
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Copia um arquivo do computador para a pasta de anexos da conversa. */
export function stageFile(root: string, chatId: string, origem: string): Staged {
  const rootAbs = resolve(root) + sep;
  if (resolve(origem).startsWith(rootAbs)) return { caminho: resolve(origem), nome: basename(origem) };
  const info = statSync(origem);
  if (info.isDirectory()) throw new Error('Pastas não podem ser anexadas: anexe os arquivos.');
  if (info.size > MAX_ATTACH_BYTES) throw new Error(`“${basename(origem)}” passa de ${MAX_ATTACH_BYTES / 1024 / 1024} MB.`);
  const alvo = uniquePath(chatDir(root, chatId), safeName(basename(origem)));
  copyFileSync(origem, alvo);
  return { caminho: alvo, nome: basename(alvo) };
}

/** Grava bytes colados (print, imagem da área de transferência). */
export function stageBytes(root: string, chatId: string, nome: string, bytes: Uint8Array): Staged {
  if (bytes.byteLength > MAX_ATTACH_BYTES) throw new Error(`O arquivo passa de ${MAX_ATTACH_BYTES / 1024 / 1024} MB.`);
  const alvo = uniquePath(chatDir(root, chatId), safeName(nome));
  writeFileSync(alvo, bytes);
  return { caminho: alvo, nome: basename(alvo) };
}

/** Arquivos que o sistema executa ao abrir: o AgentOps só mostra onde estão. */
const RISKY = /\.(exe|bat|cmd|com|scr|msi|msp|lnk|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|jar|reg|cpl|pif|appx|msix|sh|command|app|dmg|pkg|apk|url|scf|inf|dll|gadget)$/i;
export const isRiskyFile = (caminho: string): boolean => RISKY.test(caminho);

export type Target = { tipo: 'url'; url: string } | { tipo: 'arquivo'; candidatos: string[] };

/** Entende o que o agente escreveu: link web, file:// ou caminho (com :linha ou #L12 no fim). */
export function parseTarget(alvo: string): Target {
  const bruto = String(alvo ?? '').trim();
  if (!bruto) throw new Error('Link vazio.');
  if (/^(https?:|mailto:)/i.test(bruto)) return { tipo: 'url', url: bruto };
  let caminho = bruto;
  if (/^file:/i.test(bruto)) {
    try { caminho = fileURLToPath(bruto); } catch { throw new Error('Link de arquivo inválido.'); }
  } else if (/^[a-z][a-z0-9+.-]+:/i.test(bruto) && !/^[a-z]:[\\/]/i.test(bruto)) {
    throw new Error('Esse tipo de link não abre pelo AgentOps.');
  }
  caminho = caminho.replace(/#L?\d+(-L?\d+)?$/i, '').replace(/(\.[A-Za-z0-9]+):\d+(:\d+)?$/, '$1');
  if (caminho === '~' || caminho.startsWith('~/') || caminho.startsWith('~\\')) caminho = join(homedir(), caminho.slice(1));
  const candidatos = [caminho];
  if (/%[0-9a-f]{2}/i.test(caminho)) {
    try { candidatos.push(decodeURIComponent(caminho)); } catch { /* % solto */ }
  }
  return { tipo: 'arquivo', candidatos };
}

/** O primeiro candidato que existe (relativo à pasta do chat). */
export function findTarget(cwd: string | undefined, candidatos: string[]): string | undefined {
  for (const c of candidatos) {
    const abs = isAbsolute(c) ? c : cwd ? resolve(cwd, c) : undefined;
    if (abs && existsSync(abs)) return abs;
  }
  return undefined;
}
