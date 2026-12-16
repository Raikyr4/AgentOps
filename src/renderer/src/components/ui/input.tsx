import { forwardRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const field =
  'w-full rounded-md border border-border-strong bg-black/10 px-[11px] text-md text-text placeholder:text-text-dim outline-none transition-colors focus:border-text-muted/60 disabled:opacity-50';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(field, 'h-[38px]', className)} {...props} />
));
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(field, 'py-[10px] leading-[19px]', className)} {...props} />
));
Textarea.displayName = 'Textarea';

/** Campo de formulário: rótulo em cima, controle embaixo, dica opcional. */
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="px-0.5 text-sm text-text-secondary">{label}</span>
      {children}
      {hint && <span className="px-0.5 text-xs text-text-dim">{hint}</span>}
    </label>
  );
}
