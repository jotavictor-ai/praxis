import React from 'react';
import { cn } from '@/lib/utils';

const STATE_META = {
  disponivel: {
    label: 'Disponível',
    ringColor: 'hsl(var(--ai) / 0.55)',
    coreFrom: 'hsl(258 88% 72%)',
    coreTo: 'hsl(40 58% 62%)',
    dotClass: 'bg-ai',
    orbitClass: 'praxia-orbit-slow',
    coreClass: 'praxia-breathe',
  },
  pensando: {
    label: 'Pensando',
    ringColor: 'hsl(var(--ai) / 0.85)',
    coreFrom: 'hsl(258 95% 74%)',
    coreTo: 'hsl(276 80% 66%)',
    dotClass: 'bg-ai',
    orbitClass: 'praxia-orbit-active',
    coreClass: 'praxia-breathe',
  },
  consultando: {
    label: 'Consultando seus dados',
    ringColor: 'hsl(var(--info) / 0.8)',
    coreFrom: 'hsl(213 94% 72%)',
    coreTo: 'hsl(258 90% 68%)',
    dotClass: 'bg-info',
    orbitClass: 'praxia-orbit-active',
    coreClass: 'praxia-breathe',
  },
  executando: {
    label: 'Executando',
    ringColor: 'hsl(var(--primary) / 0.85)',
    coreFrom: 'hsl(40 68% 68%)',
    coreTo: 'hsl(258 88% 68%)',
    dotClass: 'bg-primary',
    orbitClass: 'praxia-orbit-active',
    coreClass: 'praxia-breathe',
  },
  concluido: {
    label: 'Concluído',
    ringColor: 'hsl(var(--success) / 0.8)',
    coreFrom: 'hsl(158 66% 58%)',
    coreTo: 'hsl(40 58% 62%)',
    dotClass: 'bg-success',
    orbitClass: '',
    coreClass: '',
  },
  atencao: {
    label: 'Atenção',
    ringColor: 'hsl(var(--warning) / 0.85)',
    coreFrom: 'hsl(38 92% 62%)',
    coreTo: 'hsl(40 58% 62%)',
    dotClass: 'bg-warning',
    orbitClass: '',
    coreClass: 'praxia-breathe',
  },
  erro: {
    label: 'Indisponível',
    ringColor: 'hsl(var(--destructive) / 0.8)',
    coreFrom: 'hsl(0 82% 65%)',
    coreTo: 'hsl(258 40% 45%)',
    dotClass: 'bg-destructive',
    orbitClass: '',
    coreClass: '',
  },
};

export function praxiaStateLabel(state) {
  return (STATE_META[state] || STATE_META.disponivel).label;
}

/**
 * Identidade visual original da praxIA: emblema luminoso feminino em obsidian, dourado champanhe e ametista.
 * Respeita prefers-reduced-motion automaticamente via CSS.
 */
export default function PraxiaAvatar({ state = 'disponivel', size = 'md', showStatusDot = false, className }) {
  const meta = STATE_META[state] || STATE_META.disponivel;
  const dims = size === 'xs' ? 24 : size === 'sm' ? 32 : size === 'lg' ? 56 : size === 'xl' ? 72 : 42;
  const gradId = React.useId();

  return (
    <div
      className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full', className)}
      style={{ width: dims, height: dims }}
      data-praxia-state={state}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" width={dims} height={dims} className="overflow-visible">
        <defs>
          <radialGradient id={`${gradId}-bg`} cx="35%" cy="28%" r="72%">
            <stop offset="0%" stopColor="hsl(258 45% 24%)" />
            <stop offset="65%" stopColor="hsl(240 16% 11%)" />
            <stop offset="100%" stopColor="hsl(240 14% 7%)" />
          </radialGradient>
          <linearGradient id={`${gradId}-arc`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={meta.coreFrom} />
            <stop offset="100%" stopColor={meta.coreTo} />
          </linearGradient>
          <radialGradient id={`${gradId}-core`} cx="45%" cy="38%" r="60%">
            <stop offset="0%" stopColor="#FFF7E6" stopOpacity="0.95" />
            <stop offset="38%" stopColor={meta.coreFrom} stopOpacity="0.92" />
            <stop offset="100%" stopColor={meta.coreTo} stopOpacity="0.15" />
          </radialGradient>
        </defs>

        {/* Base obsidian */}
        <circle cx="32" cy="32" r="29" fill={`url(#${gradId}-bg)`} stroke={meta.ringColor} strokeWidth="1.4" />

        {/* Arco orbital refinado */}
        <g className={meta.orbitClass} style={{ transformOrigin: '32px 32px' }}>
          <circle
            cx="32"
            cy="32"
            r="23"
            fill="none"
            stroke={`url(#${gradId}-arc)`}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeDasharray="48 96"
          />
          <circle cx="32" cy="9" r="2.2" fill="hsl(40 62% 72%)" />
        </g>

        {/* Crescente interno e núcleo luminoso (assinatura praxIA) */}
        <g className={meta.coreClass} style={{ transformOrigin: '32px 32px' }}>
          <path
            d="M32 16 C34.2 25.4 38.6 29.8 48 32 C38.6 34.2 34.2 38.6 32 48 C29.8 38.6 25.4 34.2 16 32 C25.4 29.8 29.8 25.4 32 16 Z"
            fill={`url(#${gradId}-core)`}
          />
          <circle cx="32" cy="32" r="4.2" fill="#FDF8EC" opacity="0.95" />
        </g>
      </svg>

      {showStatusDot ? (
        <span
          className={cn(
            'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-background',
            meta.dotClass,
          )}
        />
      ) : null}
    </div>
  );
}
