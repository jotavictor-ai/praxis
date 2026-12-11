import React from 'react';
import { cn } from '@/lib/utils';
import { getClientInitial } from './consentLogic';

const SIZE_CLASSES = {
  sm: 'h-9 w-9 text-sm',
  lg: 'h-14 w-14 text-2xl',
};

/**
 * Círculo de identidade da IA externa (sem logo na V1, em roxo ametista).
 */
export default function AiInitialAvatar({ name, size = 'lg', className }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full border border-ai/40 bg-ai/15 font-display font-bold text-ai-foreground',
        size === 'lg' && 'shadow-[0_0_24px_-8px_hsl(var(--ai)/0.45)]',
        SIZE_CLASSES[size] || SIZE_CLASSES.lg,
        className,
      )}
    >
      {getClientInitial(name)}
    </span>
  );
}
