import React from 'react';
import { ArrowDown } from 'lucide-react';
import { moneyParts } from '@/lib/businessMoney';
import { cn } from '@/lib/utils';

export const LINK_BUTTON =
  'inline-flex min-h-9 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Leva até uma seção da aba, sem pular quando a pessoa pediu menos movimento. */
export function scrollToId(id) {
  const node = document.getElementById(id);
  if (!node) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  node.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/** Valor em reais com o "R$" menor e apagado. Texto lido: "R$ 1.500,00", "−R$ 300,00" ou "R$ •••••". */
export function Money({ cents, hidden, className, unitClassName }) {
  const parts = moneyParts(cents, hidden);
  if (!parts) return null;
  return (
    <span className={cn('whitespace-nowrap tabular-nums', className)}>
      {parts.sign}
      <span className={cn('mr-[0.2em] text-[0.7em] font-medium text-muted-foreground', unitClassName)}>R$</span>
      {/* espaço real entre o símbolo e o número: quem lê ou copia vê "R$ 1.500,00" */}
      <span className="sr-only"> </span>
      {parts.digits}
    </span>
  );
}

/** Sem dado: nunca R$ 0. O motivo vem logo abaixo, curto. */
export function NoData({ className }) {
  return <span className={cn('font-sans font-medium tracking-normal text-muted-foreground', className)}>sem dado</span>;
}

/**
 * Faixa de números no desenho da visão geral (linhas finas entre as células).
 * `items`: [{ key, label, cents, note, onPick?, pickLabel? }]. Célula com `onPick` vira botão inteiro.
 */
export function NumberStrip({ items, hidden, compact = false, support = false, testId }) {
  return (
    <dl
      className={cn(
        support ? 'grid grid-cols-1 overflow-hidden rounded-2xl border border-white/[0.07] bg-card/30 sm:grid-cols-3' : 'grid grid-cols-2 overflow-hidden rounded-2xl border border-white/[0.07] bg-card/30',
        !compact && !support && 'lg:grid-cols-4',
      )}
      data-testid={testId}
    >
      {items.map((item, index) => {
        const missing = item.cents === null || item.cents === undefined;
        return (
          <div
            key={item.key}
            className={cn(
              'relative flex min-w-0 flex-col px-4 py-3.5',
              support ? index > 0 && 'border-t border-white/[0.06] sm:border-l sm:border-t-0' : index % 2 === 1 && 'border-l border-white/[0.06]',
              !support && index >= 2 && 'border-t border-white/[0.06]',
              !compact && !support && index >= 2 && 'lg:border-t-0',
              !compact && !support && index === 2 && 'lg:border-l',
              item.onPick && 'transition-colors hover:bg-white/[0.025]',
            )}
            data-testid={`dinheiro-numero-${item.key}`}
            data-reading={missing ? 'none' : 'value'}
          >
            <dt
              className={cn(
                'praxis-stat-label flex items-start gap-1',
                compact ? 'min-h-8 xl:min-h-0' : 'min-h-8 lg:min-h-0',
              )}
            >
              <span className="min-w-0 [text-wrap:balance]">{item.label}</span>
              {item.onPick ? <ArrowDown className="mt-0.5 h-3 w-3 shrink-0 opacity-60" aria-hidden /> : null}
            </dt>
            <dd className="mt-1.5 min-w-0">
              {item.onPick ? (
                <button
                  type="button"
                  onClick={item.onPick}
                  className="text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                >
                  <NumberValue item={item} hidden={hidden} compact={compact} missing={missing} />
                  <span className="sr-only">{`. ${item.pickLabel}`}</span>
                </button>
              ) : (
                <NumberValue item={item} hidden={hidden} compact={compact} missing={missing} />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function NumberValue({ item, hidden, compact, missing }) {
  return (
    <>
      <span
        className="praxis-stat-value block text-stone-100"
      >
        {missing ? <NoData className={compact ? 'text-sm' : 'text-base'} /> : <Money cents={item.cents} hidden={hidden} />}
      </span>
      {item.note ? (
        <span className={cn('mt-1 block text-xs leading-snug [text-wrap:pretty]', missing ? 'text-stone-300/80' : 'text-muted-foreground')}>
          {item.note}
        </span>
      ) : null}
    </>
  );
}
