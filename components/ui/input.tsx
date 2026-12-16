import * as React from 'react';
import { Input as InputPrimitive } from '@base-ui/react/input';

import { cn } from '@/lib/utils';
import { toEnglishDigits } from '@/lib/format';

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  const numeric = type === 'number' || props.inputMode === 'numeric' || props.inputMode === 'decimal';
  const displayNumber = (value: string) => toEnglishDigits(value).replaceAll('٫', '.').replaceAll('٬', ',');
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40',
        className,
      )}
      {...props}
      value={numeric && typeof props.value === 'string' ? displayNumber(props.value) : props.value}
      defaultValue={numeric && typeof props.defaultValue === 'string' ? displayNumber(props.defaultValue) : props.defaultValue}
      onChange={numeric && props.onChange ? (event) => {
        event.currentTarget.value = displayNumber(event.currentTarget.value);
        props.onChange?.(event);
      } : props.onChange}
    />
  );
}

export { Input };
