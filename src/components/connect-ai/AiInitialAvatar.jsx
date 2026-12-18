import React from 'react';
import { Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getClientInitial } from './consentLogic';

const SIZE_CLASSES = {
  sm: 'h-9 w-9 text-sm',
  lg: 'h-14 w-14 text-2xl',
};

/**
 * Círculo de identidade da IA externa (preto e dourado Praxis, sem baixar logo externo).
 */
export default function AiInitialAvatar({ name, size = 'lg', className }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center rounded-full border border-primary/40 bg-primary/12 font-display font-bold text-primary',
        size === 'lg' && 'shadow-[0_0_28px_-8px_hsl(var(--primary)/0.45)]',
        SIZE_CLASSES[size] || SIZE_CLASSES.lg,
        className,
      )}
    >
      <span>{getClientInitial(name)}</span>
      {size === 'lg' ? (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-primary/45 bg-background text-primary">
          <Sparkles className="h-3 w-3" />
        </span>
      ) : null}
    </span>
  );
}
