import React from 'react';
import { Link } from 'react-router-dom';
import { Checkbox } from '@/components/ui/checkbox';

/**
 * Caixa de aceite obrigatório dos Termos de uso e Política de privacidade.
 * Alvo amplo (>= 44px) e links que abrem em nova aba para não perder o formulário preenchido.
 */
export default function TermsCheckbox({ id = 'accept-terms', checked, onCheckedChange, disabled = false }) {
  return (
    <div className="rounded-xl border border-white/[0.09] bg-background/45 px-3.5 py-2.5">
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(value) => onCheckedChange(value === true)}
          disabled={disabled}
          className="h-5 w-5 rounded-[5px] border-white/30 data-[state=checked]:border-primary"
        />
        <label
          htmlFor={id}
          className="cursor-pointer select-none text-xs leading-relaxed text-secondary-foreground sm:text-sm"
        >
          Li e aceito os{' '}
          <Link
            to="/termos"
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="font-medium text-primary underline underline-offset-4 hover:text-primary/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Termos de uso
          </Link>{' '}
          e a{' '}
          <Link
            to="/privacidade"
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="font-medium text-primary underline underline-offset-4 hover:text-primary/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Política de privacidade
          </Link>
          .
        </label>
      </div>
    </div>
  );
}
