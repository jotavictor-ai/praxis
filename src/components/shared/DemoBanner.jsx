import React, { useState } from 'react';
import { Compass, LogOut, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/AuthContext';
import { cn } from '@/lib/utils';
import { isDemoUser } from '@/lib/demoUser';
import { fortalezaClock } from '@/lib/financeClock';
import { openDemoTour } from '@/lib/tour';

/**
 * Faixa discreta e honesta exibida apenas em contas de demonstração (user.is_demo).
 * Mostra validade da conta temporária (America/Fortaleza) e oferece rever o tour ou sair.
 */
export default function DemoBanner({ user, className }) {
  const { user: authUser, logout } = useAuth();
  const [leaving, setLeaving] = useState(false);
  const activeUser = user ?? authUser;

  if (!isDemoUser(activeUser)) return null;

  const expiresAtClock = fortalezaClock(activeUser?.demo_expires_at);

  const handleExit = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await logout();
    } finally {
      window.location.href = '/';
    }
  };

  return (
    <div
      role="status"
      data-testid="demo-mode-banner"
      className={cn(
        'mb-4 flex flex-col gap-3 rounded-2xl border border-ai/30 bg-ai/10 px-4 py-3 text-xs text-foreground/90 sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ai/20 text-ai-foreground sm:mt-0">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <p className="min-w-0 leading-relaxed [text-wrap:pretty]">
          <strong className="font-semibold text-ai-foreground">Modo Demonstração</strong>
          <span aria-hidden="true" className="mx-1.5 text-muted-foreground">·</span>
          <span className="text-secondary-foreground">
            Dados inventados. Nada do que você fizer aqui sai do app.
          </span>
          {expiresAtClock ? (
            <span className="text-secondary-foreground">
              {' '}Esta conta some às{' '}
              <span className="font-medium tabular-nums text-foreground">{expiresAtClock}</span>.
            </span>
          ) : null}
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ai"
          size="sm"
          shape="pill"
          className="min-h-11 px-3.5 text-xs font-medium"
          onClick={() => openDemoTour()}
        >
          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Ver o tour</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          shape="pill"
          disabled={leaving}
          className="min-h-11 border-white/15 px-3.5 text-xs font-medium text-foreground hover:bg-white/[0.08]"
          onClick={handleExit}
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{leaving ? 'Saindo…' : 'Sair da demonstração'}</span>
        </Button>
      </div>
    </div>
  );
}
