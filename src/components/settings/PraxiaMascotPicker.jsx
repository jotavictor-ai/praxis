import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/shared/StatusBadge';
import PraxiaMascot, { usePreferredPraxiaMascot } from '@/components/praxia/PraxiaMascot';
import { useAuth } from '@/lib/AuthContext';
import {
  PRAXIA_MASCOTS,
  PRAXIA_MASCOT_REGISTRY,
  writePreferredMascotId,
} from '@/lib/praxiaMascots';
import { cn } from '@/lib/utils';

export default function PraxiaMascotPicker() {
  const { user } = useAuth();
  const accountKey = useMemo(() => String(user?.id || user?.username || ''), [user?.id, user?.username]);
  const activeId = usePreferredPraxiaMascot();
  const [celebratingId, setCelebratingId] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  if (!PRAXIA_MASCOT_REGISTRY.provisional) return null;

  const handleSelect = (item) => {
    if (item.id === activeId) return;
    writePreferredMascotId(item.id, accountKey || undefined);
    setCelebratingId(item.id);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCelebratingId(null);
    }, 1500);
    toast.success(`${item.name} agora acompanha a PraxIA.`);
  };

  return (
    <Card className="praxis-panel mt-4 min-w-0" data-testid="praxia-mascot-picker">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-ai-foreground" aria-hidden="true" />
            Mascote da PraxIA
          </CardTitle>
          <StatusBadge tone="ai">Provisório</StatusBadge>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Escolha qual desenho aparece no botão e nas conversas com a PraxIA. A preferência fica salva na sua conta.
        </p>
      </CardHeader>
      <CardContent>
        <div
          role="radiogroup"
          aria-label="Mascote da PraxIA"
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          {PRAXIA_MASCOTS.map((item) => {
            const selected = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={selected}
                data-mascot-option={item.id}
                onClick={() => handleSelect(item)}
                className={cn(
                  'group flex min-h-11 min-w-0 items-center gap-3.5 rounded-xl border p-3.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:flex-col sm:items-center sm:text-center',
                  selected
                    ? 'border-primary/50 bg-primary/[0.07]'
                    : 'border-white/[0.08] bg-background/45 hover:border-ai/35 hover:bg-background/70',
                )}
              >
                <div
                  className={cn(
                    'flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border',
                    selected
                      ? 'border-primary/35 bg-card'
                      : 'border-white/[0.07] bg-card/80',
                  )}
                >
                  <PraxiaMascot
                    mascotId={item.id}
                    estado={celebratingId === item.id ? 'comemorando' : 'parado'}
                    tamanho={56}
                    decorative
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 sm:justify-center">
                    <span className="text-sm font-semibold text-foreground">{item.name}</span>
                    {selected ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Ativo
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                    {item.tagline}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
