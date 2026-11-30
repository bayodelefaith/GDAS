import { Slot } from '@radix-ui/react-slot';
import { type VariantProps, cva } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Leaf buttons (templates/assets/css/gdas.css `.btn`): rounded, borderless fills.
 *
 *   default      dark: the main action in an area ("New purchase order", "Save changes", "Sign in")
 *   cta, primary green: money and finishing moments ("Pay", "Complete sale", "Approve", "Send to vendor")
 *   outline      white with a hairline border: secondary actions
 *   soft         pale green
 *   destructive  pale red with red text ("Reject", "Void")
 *
 * Never under 44px tall on touch screens. Disabled is faded, so the label should say why.
 */
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-transparent text-[13.5px] font-medium transition-[background-color,border-color,color] duration-150 disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-dark text-on-dark hover:bg-black dark:hover:bg-white',
        dark: 'bg-dark text-on-dark hover:bg-black dark:hover:bg-white',
        cta: 'bg-brand text-white hover:bg-brand-hover',
        primary: 'bg-brand text-white hover:bg-brand-hover',
        outline: 'border-line-2 bg-surface text-ink hover:bg-surface-2',
        secondary: 'bg-surface-2 text-ink hover:bg-surface-3',
        soft: 'bg-brand-soft text-brand-text hover:bg-brand-pale',
        'destructive-outline': 'border-line-2 bg-surface text-bad-fg hover:bg-bad-bg',
        destructive: 'bg-bad-bg text-bad-fg hover:brightness-[.97]',
        ghost: 'bg-transparent text-ink hover:bg-surface-2',
        link: 'h-auto min-h-0 px-0 text-brand-text underline-offset-4 hover:underline',
      },
      size: {
        default: 'min-h-11 px-4 py-2',
        sm: 'min-h-10 rounded-[9px] px-3 py-1.5 text-[12.5px] lg:min-h-8',
        lg: 'min-h-[52px] rounded-[13px] px-5 text-[15px]',
        xl: 'min-h-[3.75rem] rounded-[13px] px-6 text-base',
        icon: 'size-11 rounded-full',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
