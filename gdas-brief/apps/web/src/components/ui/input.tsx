import * as React from 'react';
import { cn } from '@/lib/utils';

/** Leaf field style: shared by Input, Select and Textarea. 44px tall, 16px text on touch screens so iPhones do not zoom. */
export const fieldClass =
  'flex w-full rounded-[10px] border border-line bg-surface-2 px-3 text-base text-ink outline-none transition-[border-color,box-shadow,background-color] duration-150 placeholder:text-ink-3 focus:border-brand-bright focus:bg-surface focus:shadow-[0_0_0_3px_rgba(76,174,27,.28)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-bad-fg md:text-[13.5px]';

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input type={type} ref={ref} className={cn(fieldClass, 'h-11', className)} {...props} />
  ),
);
Input.displayName = 'Input';

export { Input };
