import React from 'react';
import PraxiaMascot from './PraxiaMascot';
import { cn } from '@/lib/utils';

/**
 * Botão flutuante da PraxIA em toda tela autenticada.
 * 48 px no celular (acima da barra inferior) e 56 px no desktop (canto inferior direito,
 * convivendo com o botão de voz sem sobreposição).
 */
export default function PraxiaFab({
  estado = 'parado',
  open = false,
  onClick,
  buttonRef = null,
}) {
  if (open) return null;

  return (
    <button
      ref={buttonRef}
      type="button"
      data-testid="praxia-fab"
      data-estado={estado}
      aria-label="Abrir PraxIA"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onClick}
      className={cn(
        'fixed z-40 flex items-center justify-center rounded-full border border-ai/45 bg-card/95 p-1 shadow-[0_8px_24px_-6px_rgba(0,0,0,0.65),0_0_0_1px_hsl(var(--ai)/0.18)] backdrop-blur-md',
        'right-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] h-12 w-12',
        'lg:right-6 lg:bottom-6 lg:h-14 lg:w-14',
        'transition-[transform,border-color,box-shadow] duration-150 ease-out active:scale-[0.96]',
        'hover:border-primary/60 hover:shadow-[0_10px_28px_-6px_rgba(0,0,0,0.7),0_0_0_1px_hsl(var(--primary)/0.35)]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        'motion-reduce:transition-none motion-reduce:active:scale-100',
      )}
    >
      <PraxiaMascot
        estado={estado}
        tamanho={40}
        decorative
        className="lg:hidden"
      />
      <PraxiaMascot
        estado={estado}
        tamanho={46}
        decorative
        className="hidden lg:inline-flex"
      />
    </button>
  );
}
