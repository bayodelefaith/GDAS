import { Slot } from '@radix-ui/react-slot';
import { type VariantProps, cva } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Neubrutalism harvest buttons (design-system/gdas-operations-platform/MASTER.md): 3px black border, hard offset shadow, square
 * corners. Pressed moves 2px into the shadow. Disabled is a dashed border with no shadow, so the label should say why.
 * Focus is the global 3px green outline (index.css).
 */
const solid =
  'border-[3px] border-ink shadow-[3px_3px_0_0_var(--nb-ink)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-[1px_1px_0_0_var(--nb-ink)] motion-reduce:transition-none disabled:cursor-not-allowed disabled:border-dashed disabled:bg-panel disabled:text-subtle disabled:opacity-100 disabled:shadow-none disabled:active:translate-x-0 disabled:active:translate-y-0';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-none text-sm font-extrabold transition-[transform,box-shadow,background-color] duration-150 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        /** The approve / done action: green, white text. */
        default: `${solid} bg-primary text-primary-foreground hover:bg-primary/90`,
        /** The one "do this next" action in an area: yellow, black text. */
        cta: `${solid} bg-cta text-cta-foreground hover:bg-cta/90`,
        outline: `${solid} bg-card text-card-foreground hover:bg-accent hover:text-accent-foreground`,
        secondary: `${solid} bg-card text-card-foreground hover:bg-accent hover:text-accent-foreground`,
        /** Reject, cancel, remove: white with red text. */
        'destructive-outline': `${solid} bg-card text-danger hover:bg-accent`,
        destructive: `${solid} bg-danger text-white hover:bg-danger/90`,
        ghost:
          'border-[3px] border-transparent text-foreground hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:text-muted-foreground',
        link: 'text-primary underline-offset-4 hover:underline disabled:text-muted-foreground',
      },
      // 48px by default, never under 44px; `xl` (60px) is for the counter tablet.
      size: {
        default: 'min-h-12 px-5 py-2',
        sm: 'min-h-11 px-3 py-1.5',
        lg: 'min-h-12 px-8 text-base',
        xl: 'min-h-[3.75rem] px-8 text-lg',
        icon: 'size-11',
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
