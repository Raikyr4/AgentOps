import { Workflow as WorkflowIcon } from 'lucide-react';
import type { EngineName } from '../../../../shared/api';
import { cn } from '@/lib/utils';
import { EngineIcon } from '../EngineDot';
import { AgentFace, colorOf, type FaceState } from './face';

export { colorOf };

/**
 * Avatar de quem responde: o rosto do agente, ou um quadrado escuro com a marca
 * do motor (modo direto) ou com o ícone de workflow.
 */
export function Avatar({ name, size = 40, kind = 'agent', state, live, follow, className }: {
  name: string;
  size?: number;
  kind?: 'agent' | 'workflow' | 'engine';
  state?: FaceState;
  live?: boolean;
  follow?: boolean;
  className?: string;
}) {
  if (kind === 'agent') return <AgentFace name={name} size={size} state={state} live={live} follow={follow} className={className} />;
  const radius = Math.round(size * 0.3);
  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center text-text-secondary', className)}
      style={{
        width: size, height: size, borderRadius: radius,
        background: 'linear-gradient(145deg,#353535,#242424)',
        boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.1)',
      }}
    >
      {kind === 'workflow'
        ? <WorkflowIcon style={{ width: size * 0.46, height: size * 0.46 }} strokeWidth={2} />
        : <EngineIcon motor={name as EngineName} className={size >= 48 ? 'size-7' : size >= 32 ? 'size-5' : size >= 24 ? 'size-4' : 'size-3'} />}
    </span>
  );
}

export function Tag({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-[18px] shrink-0 items-center rounded-xs bg-white/6 px-1 text-xs text-text-faint', className)}>
      {children}
    </span>
  );
}
