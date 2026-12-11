import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isDemoUser } from '@/lib/demoUser';

/**
 * Faixa discreta e honesta exibida apenas em contas de demonstração (user.is_demo).
 * Deixa explícito que os dados são sintéticos e que ações externas estão bloqueadas no servidor.
 */
export default function DemoBanner({ user, className }) {
  const isDemo = isDemoUser(user);
  if (!isDemo) return null;

  return (
    <div
      role="status"
      data-testid="demo-mode-banner"
      className={cn(
        'mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-ai/30 bg-ai/10 px-4 py-2.5 text-xs text-foreground/90',
        className,
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ai/20 text-ai-foreground">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
        </span>
        <p className="min-w-0 leading-relaxed">
          <strong className="font-semibold text-ai-foreground">Modo Demonstração</strong>
          <span className="mx-1.5 text-muted-foreground">·</span>
          <span className="text-muted-foreground">
            Dados sintéticos isolados. Envios de WhatsApp, agenda, sincronizações e publicações reais estão desativados no servidor.
          </span>
        </p>
      </div>
    </div>
  );
}
