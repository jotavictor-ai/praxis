import React, { useEffect, useId, useMemo, useState } from 'react';
import raiaSvg from '@/assets/praxia/opcao-1.svg?raw';
import irisSvg from '@/assets/praxia/opcao-2.svg?raw';
import lumeSvg from '@/assets/praxia/opcao-3.svg?raw';
import { useAuth } from '@/lib/AuthContext';
import {
  normalizeMascotState,
  readPreferredMascotId,
  resolveMascotEntry,
  resolveMascotSize,
  scopeMascotSvg,
  subscribePreferredMascot,
} from '@/lib/praxiaMascots';
import { cn } from '@/lib/utils';

const MASCOT_SVGS = Object.freeze({
  'opcao-1': raiaSvg,
  'opcao-2': irisSvg,
  'opcao-3': lumeSvg,
});

export function usePreferredPraxiaMascot() {
  const { user } = useAuth();
  const accountKey = useMemo(() => String(user?.id || user?.username || ''), [user?.id, user?.username]);
  const [mascotId, setMascotId] = useState(() => readPreferredMascotId(accountKey || undefined));

  useEffect(() => {
    setMascotId(readPreferredMascotId(accountKey || undefined));
  }, [accountKey]);

  useEffect(() => subscribePreferredMascot(() => {
    setMascotId(readPreferredMascotId(accountKey || undefined));
  }), [accountKey]);

  return mascotId;
}

/**
 * Mascote inline da PraxIA lido do registro único `src/lib/praxiaMascots.js`.
 * Prefixa todos os IDs e referências url(#...) por instância para permitir múltiplos
 * mascotes simultâneos sem colisão e alterna o estado via `data-estado`.
 */
export default function PraxiaMascot({
  estado,
  state,
  tamanho,
  size,
  mascotId,
  decorative = false,
  label,
  className,
  ...rest
}) {
  const preferredId = usePreferredPraxiaMascot();
  const instanceId = useId();
  const resolvedEntry = resolveMascotEntry(mascotId || preferredId);
  const safeState = normalizeMascotState(estado ?? state);
  const sizePx = resolveMascotSize(tamanho ?? size);
  const rawSvg = MASCOT_SVGS[resolvedEntry.id] || raiaSvg;

  const svgMarkup = useMemo(
    () => scopeMascotSvg(rawSvg, {
      instanceId,
      state: safeState,
      size: sizePx,
      decorative,
      label: label || resolvedEntry.ariaLabel,
    }),
    [rawSvg, instanceId, safeState, sizePx, decorative, label, resolvedEntry.ariaLabel],
  );

  return (
    <span
      data-praxia-mascot={resolvedEntry.id}
      data-estado={safeState}
      style={{ width: sizePx, height: sizePx }}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center [&>svg]:block [&>svg]:h-full [&>svg]:w-full',
        className,
      )}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
      {...rest}
    />
  );
}
