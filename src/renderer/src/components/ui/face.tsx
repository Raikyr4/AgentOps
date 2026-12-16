import { useEffect, useRef, useState } from 'react';
import { PlushBot, PLUSH_SHAPES, type PlushShapeId, type PlushState } from '@norbert_bodziony/bloub/plush';
import { EXPRESSION_BY_ID, type BotExpression, type ExpressionId } from '@norbert_bodziony/bloub';
import { render } from '@solidjs/web';
import { createSignal } from 'solid-js';
import { cn } from '@/lib/utils';

// Rostos dos agentes: as pelúcias da biblioteca bloub (dependência do package.json).
// A bloub é escrita em Solid; aqui ela é montada dentro de um <span>
// e o React só repassa as props. Cada agente tem forma, cor e humor; sem nada no arquivo do
// agente, os três saem do nome, então o mesmo agente tem sempre a mesma cara.

export const ROSTO_NOME: Record<PlushShapeId, string> = {
  losange: 'Losango', squircle: 'Squircle', carre: 'Quadrado', cercle: 'Círculo', galet: 'Seixo', nuage: 'Nuvem',
  goutte: 'Gota', fantome: 'Fantasma', capsule: 'Cápsula', hexagone: 'Hexágono', pentagone: 'Pentágono',
  triangle: 'Triângulo', meduse: 'Água-viva', poulpe: 'Polvo',
};

const AUTO_ROSTOS: PlushShapeId[] = ['squircle', 'losange', 'nuage', 'hexagone', 'cercle', 'galet', 'triangle', 'capsule'];

/** Formas na ordem do seletor (as que saem no automático primeiro). */
export const ROSTOS: PlushShapeId[] = [...AUTO_ROSTOS, ...PLUSH_SHAPES.filter((s) => !AUTO_ROSTOS.includes(s))];

/**
 * Cores do corpo, na ordem do seletor. As seis primeiras são as tintas dos personagens prontos
 * da bloub (Nexo, Fred, Vita, Cloe, Malu, Yoshi); as outras, tons da mesma saturação.
 */
export const CORES: { hex: string; nome: string }[] = [
  { hex: '#e45206', nome: 'Laranja' },
  { hex: '#efb428', nome: 'Âmbar' },
  { hex: '#22c377', nome: 'Verde' },
  { hex: '#df2986', nome: 'Magenta' },
  { hex: '#9a55ef', nome: 'Roxo' },
  { hex: '#e94741', nome: 'Vermelho' },
  { hex: '#2f7fe6', nome: 'Azul' },
  { hex: '#17b3a3', nome: 'Turquesa' },
  { hex: '#d9cfbd', nome: 'Areia' },
];

/** Humores (expressões de repouso da bloub), na ordem do seletor. */
export const HUMORES: { id: ExpressionId; nome: string }[] = [
  { id: 'neutre', nome: 'Neutro' },
  { id: 'attentif', nome: 'Atento' },
  { id: 'heureux', nome: 'Feliz' },
  { id: 'curieux', nome: 'Curioso' },
  { id: 'fier', nome: 'Orgulhoso' },
  { id: 'excite', nome: 'Empolgado' },
  { id: 'hilare', nome: 'Rindo' },
  { id: 'timide', nome: 'Tímido' },
  { id: 'blase', nome: 'Blasé' },
  { id: 'somnolent', nome: 'Sonolento' },
  { id: 'surpris', nome: 'Surpreso' },
  { id: 'mefiant', nome: 'Desconfiado' },
  { id: 'confus', nome: 'Confuso' },
  { id: 'colere', nome: 'Bravo' },
  { id: 'triste', nome: 'Triste' },
  { id: 'effraye', nome: 'Assustado' },
];
/** Os que saem no automático: nada de bravo, triste ou assustado por acaso. */
const AUTO_HUMORES: ExpressionId[] = ['neutre', 'attentif', 'heureux', 'curieux', 'fier', 'excite', 'timide', 'blase'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h);
}

// Rosto, cor e humor escolhidos no arquivo de cada agente; o App atualiza quando a configuração muda.
interface Look { rosto?: string; cor?: string; humor?: string }
const looks = new Map<string, Look>();
const titles = new Map<string, string>();
export function setAgentLooks(agents: ({ nome: string; titulo?: string } & Look)[]): void {
  looks.clear();
  titles.clear();
  for (const a of agents) {
    looks.set(a.nome, { rosto: a.rosto, cor: a.cor, humor: a.humor });
    if (a.titulo) titles.set(a.nome, a.titulo);
  }
}

/** Nome de exibição do agente ("Time · QA"); sem título no arquivo, o próprio nome. */
export function agentTitle(nome: string): string {
  return titles.get(nome) ?? nome;
}

export function faceOf(name: string, rosto?: string): PlushShapeId {
  const id = (rosto ?? looks.get(name)?.rosto) as PlushShapeId | undefined;
  if (id && PLUSH_SHAPES.includes(id)) return id;
  return AUTO_ROSTOS[hash(name) % AUTO_ROSTOS.length]!;
}

export function colorOf(name: string, cor?: string): string {
  // Sem escolha: só as cores vivas (Areia fica de fora).
  return cor ?? looks.get(name)?.cor ?? CORES[hash(name + '·cor') % (CORES.length - 1)]!.hex;
}

export function humorOf(name: string, humor?: string): ExpressionId {
  const id = (humor ?? looks.get(name)?.humor) as ExpressionId | undefined;
  if (id && EXPRESSION_BY_ID.has(id)) return id;
  return AUTO_HUMORES[hash(name + '·humor') % AUTO_HUMORES.length]!;
}

/**
 * O humor olhando de frente: a pose de repouso da bloub olha para cima e à direita; parado,
 * o rosto encara quem vê. Só o lacet e o tangage mudam: o roulis e os olhos são do humor.
 */
const frontCache = new Map<ExpressionId, BotExpression>();
function frontal(id: ExpressionId): BotExpression {
  let e = frontCache.get(id);
  if (!e) {
    const base = EXPRESSION_BY_ID.get(id)!;
    e = { ...base, gaze: { ...base.gaze, yaw: 0, pitch: 4 } };
    frontCache.set(id, e);
  }
  return e;
}

/**
 * O humor olhando para um ponto: yaw e pitch somados à pose de frente (yaw 0, pitch 4).
 * O `follow` da bloub mira a partir de yaw -26 (a pose do bot plano), o que na pelúcia deixa o
 * olhar torto para um lado mesmo com o mouse em cima e, na ponta, tira os olhos do rosto.
 */
const lookCache = new Map<string, BotExpression>();
function looking(id: ExpressionId, yaw: number, pitch: number): BotExpression {
  const key = `${id}|${yaw}|${pitch}`;
  let e = lookCache.get(key);
  if (!e) {
    const base = EXPRESSION_BY_ID.get(id)!;
    e = { ...base, gaze: { ...base.gaze, yaw, pitch } };
    if (lookCache.size > 2000) lookCache.clear();
    lookCache.set(key, e);
  }
  return e;
}

/** Mouse em relação ao centro do rosto, de -1 a 1 (meia janela = 1), em passos de 0,05. */
function usePointerLook(ref: React.RefObject<HTMLElement | null>, on: boolean): { nx: number; ny: number } | null {
  const [look, setLook] = useState<{ nx: number; ny: number } | null>(null);
  useEffect(() => {
    if (!on) { setLook(null); return; }
    let frame = 0;
    let last: PointerEvent | null = null;
    const step = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 20) / 20;
    const apply = () => {
      frame = 0;
      const r = ref.current?.getBoundingClientRect();
      if (!last || !r || r.width === 0) return;
      const nx = step((last.clientX - (r.left + r.width / 2)) / Math.max(1, window.innerWidth / 2));
      const ny = step((last.clientY - (r.top + r.height / 2)) / Math.max(1, window.innerHeight / 2));
      setLook((cur) => (cur && cur.nx === nx && cur.ny === ny ? cur : { nx, ny }));
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const leave = () => { last = null; setLook(null); };
    window.addEventListener('pointermove', move);
    document.addEventListener('pointerleave', leave);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', leave);
    };
  }, [on, ref]);
  return look;
}

/** O que o agente está fazendo: trabalhando, terminou sem você ver, ou falhou. */
export type FaceState = 'idle' | 'working' | 'notify' | 'failed';

const PLUSH_STATE: Record<FaceState, PlushState> = { idle: 'idle', working: 'thinking', notify: 'notify', failed: 'failed' };

// O corpo da pelúcia ocupa só 63% do quadrado (o resto é margem para os anéis do bot plano).
// Ampliado, o corpo preenche a caixa; os pontinhos e a pastilha vazam um pouco, como um selo.
const zoomOf = (size: number) => (size <= 48 ? 1.48 : 1.25);
// Avatar pequeno lê melhor o olhar com olhos maiores.
const eyeOf = (size: number) => (size <= 25 ? 1.3 : size <= 48 ? 1.1 : 1);

interface FaceProps {
  shape: PlushShapeId;
  color: string;
  state: PlushState;
  expression: ExpressionId | BotExpression;
  paused: boolean;
  follow: boolean;
  size: number;
  eye: number;
}

/**
 * Rosto de um agente. Parado e olhando de frente por padrão (listas); anima ao passar o mouse
 * (com uma piscada), ou sempre com `live` (formulário do agente, tela inicial do chat).
 * Os estados (trabalhando, avisando, falhou) também animam.
 */
export function AgentFace({ name, size = 40, rosto, cor, humor, state = 'idle', live, follow, className }: {
  name: string;
  size?: number;
  rosto?: string;
  cor?: string;
  humor?: string;
  state?: FaceState;
  live?: boolean;
  /** Os olhos seguem o mouse. */
  follow?: boolean;
  className?: string;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const setter = useRef<((p: FaceProps) => void) | null>(null);
  const [hover, setHover] = useState(false);
  const [wink, setWink] = useState(false);
  const animated = !!live || hover || state !== 'idle';
  const mood = humorOf(name, humor);
  // Segue o mouse só em repouso (trabalhando ou com erro, o rosto é do estado).
  const look = usePointerLook(box, !!follow && state === 'idle');
  const big = Math.round(size * zoomOf(size));
  const props: FaceProps = {
    shape: faceOf(name, rosto),
    color: colorOf(name, cor),
    state: wink && state === 'idle' ? 'wink' : PLUSH_STATE[state],
    expression: look ? looking(mood, Math.round(look.nx * 22), Math.round(4 - look.ny * 14)) : animated ? mood : frontal(mood),
    paused: !animated,
    follow: false,
    size: big,
    eye: eyeOf(size),
  };

  useEffect(() => {
    if (!wink) return;
    const t = setTimeout(() => setWink(false), 420);
    return () => clearTimeout(t);
  }, [wink]);

  useEffect(() => {
    const [get, set] = createSignal<FaceProps>(props);
    setter.current = set;
    const dispose = render(() => PlushBot({
      get shape() { return get().shape; },
      get color() { return get().color; },
      get state() { return get().state; },
      get expression() { return get().expression; },
      get paused() { return get().paused; },
      get follow() { return get().follow; },
      get size() { return get().size; },
      get eyeScale() { return get().eye; },
      ariaLabel: '',
    }), host.current!);
    return () => {
      setter.current = null;
      dispose();
    };
    // Monta uma vez; as mudanças vão pelo sinal abaixo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setter.current?.(props);
  });

  const margin = -(big - size) / 2;
  return (
    <span
      ref={box}
      onMouseEnter={() => { setHover(true); if (!live) setWink(true); }}
      onMouseLeave={() => setHover(false)}
      className={cn('relative inline-flex shrink-0', className)}
      style={{ width: size, height: size }}
    >
      <span ref={host} className="pointer-events-none inline-flex shrink-0 [&>*]:size-full" style={{ width: big, height: big, margin }} />
    </span>
  );
}
