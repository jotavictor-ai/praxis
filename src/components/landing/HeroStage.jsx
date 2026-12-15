import React, { useEffect, useState } from 'react';
import { Check, Flame, Sparkles } from 'lucide-react';
import { useCountUp, useReducedMotionFlag } from './motionKit';

const DESKTOP_MQ = '(min-width: 1024px)';
const HIGH_PRIORITY = { fetchpriority: 'high' };

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(DESKTOP_MQ).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(DESKTOP_MQ);
    const onChange = (event) => setDesktop(event.matches);
    setDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return desktop;
}

export default function HeroStage() {
  const isDesktop = useIsDesktop();
  const reduced = useReducedMotionFlag();
  const habitsDone = useCountUp(2, { active: true, duration: 680, reduced });
  const streakDays = useCountUp(11, { active: true, duration: 760, reduced });

  if (isDesktop) {
    return (
      <div className="relative mx-auto w-full max-w-[680px] pb-20 pt-4 lg:mr-0">
        <div
          className="pointer-events-none absolute -inset-16 -z-10 bg-[radial-gradient(ellipse_55%_48%_at_34%_28%,hsl(var(--primary)/0.14),transparent_68%),radial-gradient(ellipse_48%_44%_at_76%_72%,hsl(var(--ai)/0.13),transparent_70%)]"
          aria-hidden
        />

        {/* Tela Hoje real no navegador (desktop) com fio de luz e sombra em 3 niveis */}
        <div className="landing-browser-frame">
          <div className="flex items-center justify-between border-b border-white/[0.06] bg-background/80 px-4 py-2.5">
            <div className="flex items-center gap-1.5" aria-hidden>
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
            </div>
            <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
              onepraxis.app
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ai-foreground">
              <span className="landing-ai-pulse-dot h-1.5 w-1.5 rounded-full bg-ai" aria-hidden />
              praxIA
            </span>
          </div>
          <picture>
            <source
              media="(min-width: 1024px)"
              srcSet="/landing/hoje-desktop-960.webp 1x, /landing/hoje-desktop-1920.webp 2x"
              width={960}
              height={600}
            />
            <img
              src="/landing/hoje-desktop-960.webp"
              srcSet="/landing/hoje-desktop-960.webp 1x, /landing/hoje-desktop-1920.webp 2x"
              alt="Tela Hoje do Praxis com dados de exemplo"
              width={960}
              height={600}
              {...HIGH_PRIORITY}
              className="block h-auto w-full"
            />
          </picture>
        </div>

        {/* Celular real sobreposto embaixo a direita */}
        <div className="landing-phone-frame absolute -bottom-3 right-3 z-20 w-[184px] p-1.5 xl:right-5 xl:w-[196px]">
          <div className="overflow-hidden rounded-[1.55rem] bg-background">
            <picture>
              <img
                src="/landing/hoje-mobile-390.webp"
                srcSet="/landing/hoje-mobile-390.webp 1x, /landing/hoje-mobile-780.webp 2x"
                alt="Tela Hoje do Praxis no celular com dados de exemplo"
                width={390}
                height={844}
                loading="lazy"
                decoding="async"
                className="block h-auto w-full"
              />
            </picture>
          </div>
        </div>

        {/* Selos flutuantes discretos com numeros reais da conta de exemplo da tela */}
        <div
          className="landing-float-badge absolute -left-3 -top-3 z-30 flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5"
          aria-label="Sequência de 11 dias na conta de exemplo"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-primary/35 bg-primary/[.14]">
            <Flame className="h-4 w-4 text-primary" aria-hidden />
          </span>
          <div className="leading-tight">
            <p className="font-display text-base font-bold tabular-nums text-foreground" data-testid="hero-stat-streak">
              {streakDays} dias
            </p>
            <p className="text-[11px] text-muted-foreground">sequência no exemplo</p>
          </div>
        </div>

        <div
          className="landing-float-badge landing-float-badge-alt absolute -bottom-4 left-4 z-30 flex items-center gap-3 rounded-2xl px-4 py-3 xl:left-2"
          aria-label="Hábitos e passos resolvidos na conta de exemplo"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-success/35 bg-success/[.14]">
            <Check className="h-4 w-4 text-success-foreground" aria-hidden />
          </span>
          <div className="leading-tight">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-base font-bold tabular-nums text-foreground" data-testid="hero-stat-habits">
                {habitsDone}/5
              </span>
              <span className="text-xs font-medium text-success-foreground">hábitos hoje</span>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              4 de 11 passos resolvidos · exemplo
            </p>
          </div>
        </div>
      </div>
    );
  }

  /* Celular: nunca monta nem baixa imagem de desktop; preserva h1 como LCP em 390 */
  return (
    <div className="relative mx-auto flex w-full max-w-[336px] flex-col items-center gap-4">
      <div className="grid w-full grid-cols-2 gap-2.5">
        <div className="landing-float-badge relative flex items-center gap-2.5 rounded-2xl px-3 py-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-success/30 bg-success/[.12]">
            <Check className="h-3.5 w-3.5 text-success-foreground" aria-hidden />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="font-display text-sm font-bold tabular-nums text-foreground" data-testid="hero-stat-habits">
              {habitsDone}/5
            </p>
            <p className="truncate text-[11px] text-muted-foreground">hábitos hoje</p>
          </div>
        </div>

        <div className="landing-float-badge landing-float-badge-alt relative flex items-center gap-2.5 rounded-2xl px-3 py-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/[.12]">
            <Flame className="h-3.5 w-3.5 text-primary" aria-hidden />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="font-display text-sm font-bold tabular-nums text-foreground" data-testid="hero-stat-streak">
              {streakDays} dias
            </p>
            <p className="truncate text-[11px] text-muted-foreground">sequência</p>
          </div>
        </div>
      </div>

      <div className="landing-phone-frame relative w-full max-w-[276px] p-2">
        <div className="overflow-hidden rounded-[1.55rem] bg-background">
          <picture>
            <img
              src="/landing/hoje-mobile-390.webp"
              srcSet="/landing/hoje-mobile-390.webp 1x, /landing/hoje-mobile-780.webp 2x"
              alt="Tela Hoje do Praxis com dados de exemplo"
              width={390}
              height={844}
              {...HIGH_PRIORITY}
              className="block h-auto w-full"
            />
          </picture>
        </div>
      </div>

      <p className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Sparkles className="h-3 w-3 text-ai-foreground" aria-hidden />
        Tela Hoje da conta de exemplo · 4 de 11 resolvidos
      </p>
    </div>
  );
}
