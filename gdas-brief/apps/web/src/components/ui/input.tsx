import * as React from 'react';
import { cn } from '@/lib/utils';

/** 48px tall, 3px black border, square corners. Focus is the global 3px green outline. */
const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        'flex h-12 w-full rounded-none border-[3px] border-ink bg-card px-3 py-2 text-base text-card-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:border-dashed disabled:bg-panel disabled:text-subtle md:text-sm',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export { Input };
