import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-accent-fg hover:bg-accent-hover',
        light: 'bg-light text-light-fg hover:bg-white',
        secondary: 'bg-surface text-text hover:bg-surface-hover',
        ghost: 'text-text-muted hover:bg-surface-hover hover:text-text',
        danger: 'bg-danger/15 text-danger-text hover:bg-danger/25',
      },
      size: {
        sm: 'h-7 rounded-md px-2.5 text-xs [&_svg]:size-3.5',
        md: 'h-8 rounded-md px-3 text-sm [&_svg]:size-4',
        lg: 'h-10 rounded-lg px-4 text-md [&_svg]:size-4',
        icon: 'size-8 rounded-md [&_svg]:size-4',
        'icon-sm': 'size-7 rounded-md [&_svg]:size-4',
        round: 'size-8 rounded-full [&_svg]:size-4',
        'round-sm': 'size-7 rounded-full [&_svg]:size-3.5',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = 'button', ...props }, ref) => (
  <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = 'Button';
