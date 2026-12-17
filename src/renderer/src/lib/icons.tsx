import { useEffect, useState } from 'react';
import {
  Ban, BellRing, Braces, Briefcase, Bug, Building, BuildingComplex, CalendarX, CircleExclamationPoint, CircleQuestionMark, CircleSlash, CircleX, ClipboardX, Clock, Megaphone, Settings, Shuffle,
  Cpu, CreditCard, Database, DatabaseZap, Factory, FileBraces, FileExclamationPoint, FingerprintPattern, Flame, Gauge, HardDrive, Hash,
  Banknote, Hospital, Info, KeyRound, Landmark, LinkHorizontalOff, Lock, Mail, MemoryStick, Network, OctagonX, Package, Pill, PlugZap, Receipt,
  Scale, School, Server, ServerCrash, ShieldExclamationPoint, ShoppingCart, Siren, Skull, Store, Table, Timer, Tractor, TriangleExclamationPoint,
  Truck, Users, UserX, Utensils, Warehouse, WifiOff, Zap,
  type LucideIcon, type LucideProps,
} from 'lucide-react';
import { emptyIconPrefs, isIconName, type ClientIcon, type IconName, type IconPrefs, type Severity } from '../../../shared/icons';

// Ícones escolhidos pelo usuário (por erro, por tipo de erro e por cliente), lidos do processo principal.
// O nome gravado é o id do conjunto curado (src/shared/icons.ts); só aqui ele vira componente.

/** Componente de cada nome do conjunto curado. O tipo obriga a ter exatamente os nomes da lista. */
export const ICON_COMPONENTS: Record<IconName, LucideIcon> = {
  bug: Bug,
  'octagon-x': OctagonX,
  'triangle-alert': TriangleExclamationPoint,
  'circle-alert': CircleExclamationPoint,
  info: Info,
  'circle-x': CircleX,
  'circle-help': CircleQuestionMark,
  flame: Flame,
  zap: Zap,
  skull: Skull,
  siren: Siren,
  ban: Ban,
  server: Server,
  'server-crash': ServerCrash,
  database: Database,
  'database-zap': DatabaseZap,
  'hard-drive': HardDrive,
  cpu: Cpu,
  'memory-stick': MemoryStick,
  network: Network,
  'wifi-off': WifiOff,
  'plug-zap': PlugZap,
  'link-2-off': LinkHorizontalOff,
  timer: Timer,
  gauge: Gauge,
  clock: Clock,
  'file-json': FileBraces,
  'file-warning': FileExclamationPoint,
  braces: Braces,
  hash: Hash,
  table: Table,
  'calendar-x': CalendarX,
  lock: Lock,
  'key-round': KeyRound,
  'shield-alert': ShieldExclamationPoint,
  fingerprint: FingerprintPattern,
  'user-x': UserX,
  'credit-card': CreditCard,
  banknote: Banknote,
  receipt: Receipt,
  'shopping-cart': ShoppingCart,
  package: Package,
  truck: Truck,
  mail: Mail,
  'bell-ring': BellRing,
  scale: Scale,
  users: Users,
  'building-2': BuildingComplex,
  building: Building,
  store: Store,
  factory: Factory,
  warehouse: Warehouse,
  landmark: Landmark,
  hospital: Hospital,
  pill: Pill,
  school: School,
  tractor: Tractor,
  utensils: Utensils,
  briefcase: Briefcase,
  'circle-slash': CircleSlash,
  megaphone: Megaphone,
  settings: Settings,
  shuffle: Shuffle,
  'clipboard-x': ClipboardX,
};

/** Componente do nome, ou undefined se o nome não é do conjunto. */
export const iconComponent = (nome?: string | null): LucideIcon | undefined => (isIconName(nome) ? ICON_COMPONENTS[nome] : undefined);

/** Ícone do conjunto curado pelo nome. Nome desconhecido: `fallback` (ou nada). */
export function LucideByName({ nome, fallback, ...props }: LucideProps & { nome?: string | null; fallback?: IconName }) {
  const Icon = iconComponent(nome) ?? (fallback ? ICON_COMPONENTS[fallback] : undefined);
  return Icon ? <Icon {...props} /> : null;
}

/** Cor do ícone de um erro pela severidade (tokens do tema). */
export const SEVERITY_TINT: Record<Severity, string> = {
  critica: 'text-danger-text',
  alta: 'text-warning',
  media: 'text-accent-text',
  baixa: 'text-text-muted',
};

// Lista compartilhada: carrega uma vez e toda tela lê daqui; cada mudança publica a lista que o processo principal gravou.
let prefs: IconPrefs = emptyIconPrefs();
let loading: Promise<void> | null = null;
const listeners = new Set<(p: IconPrefs) => void>();

function publish(p: IconPrefs) {
  prefs = p;
  listeners.forEach((fn) => fn(p));
}

export function loadIconPrefs(atualizar = false): Promise<void> {
  if (loading && !atualizar) return loading;
  loading = window.agentops.iconPrefs().then(publish, () => { loading = null; });
  return loading;
}

export function useIconPrefs(): IconPrefs {
  const [p, setP] = useState(prefs);
  useEffect(() => {
    listeners.add(setP);
    setP(prefs);
    void loadIconPrefs();
    return () => void listeners.delete(setP);
  }, []);
  return p;
}

/** Escolhe (ou, com null, volta ao padrão) o ícone de um erro: só desta assinatura ou de todo o tipo. */
export async function setErrorIcon(alvo: { assinatura: string } | { tipo: string } | { categoria: string }, icone: IconName | null): Promise<void> {
  publish(await window.agentops.setErrorIcon(alvo, icone));
}

/** Escolhe o ícone ou a imagem de um cliente (chave de `clientIconKey`); null volta às iniciais. */
export async function setClientIcon(cliente: string, escolha: ClientIcon | null): Promise<void> {
  publish(await window.agentops.setClientIcon(cliente, escolha));
}

// Imagem de cliente: só PNG, JPEG e WebP de até 2 MB; vira um quadrado de 96 px antes de ir para o processo principal.
export const CLIENT_IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp';
const TIPOS_IMAGEM = CLIENT_IMAGE_ACCEPT.split(',');
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const CLIENT_IMAGE_SIZE = 96;

/** Erro em português para um arquivo que não serve, ou undefined. */
export function checkUploadFile(file: File): string | undefined {
  if (!TIPOS_IMAGEM.includes(file.type)) return 'Use uma imagem PNG, JPEG ou WebP.';
  if (file.size > MAX_UPLOAD_BYTES) return 'A imagem passa de 2 MB. Escolha um arquivo menor.';
  return undefined;
}

/**
 * Reduz a imagem para um quadrado de `lado` px (preenchendo, centralizada) e devolve a data URL em WebP
 * (PNG se o WebP não sair). Lança Error com a mensagem para a tela.
 */
export async function imageFileToDataUrl(file: File, lado = CLIENT_IMAGE_SIZE): Promise<string> {
  const erro = checkUploadFile(file);
  if (erro) throw new Error(erro);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('Não deu para ler a imagem. O arquivo pode estar corrompido.');
  }
  try {
    if (!bmp.width || !bmp.height) throw new Error('A imagem está vazia.');
    const canvas = document.createElement('canvas');
    canvas.width = lado;
    canvas.height = lado;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Não deu para preparar a imagem.');
    const escala = Math.max(lado / bmp.width, lado / bmp.height);
    const w = bmp.width * escala;
    const h = bmp.height * escala;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, (lado - w) / 2, (lado - h) / 2, w, h);
    const webp = canvas.toDataURL('image/webp', 0.85);
    return webp.startsWith('data:image/webp;') ? webp : canvas.toDataURL('image/png');
  } finally {
    bmp.close();
  }
}
