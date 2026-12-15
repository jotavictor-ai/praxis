import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { LANDING_PLANS, PLANS_FOOTNOTE, landingPriceLines } from '@/content/landing/plans';
import { useBelowFoldReveal, useReducedMotionFlag } from './motionKit';

export default function PlansSection() {
  const reduced = useReducedMotionFlag();
  const gridRef = useRef(null);
  const revealState = useBelowFoldReveal(gridRef, reduced);

  return (
    <section
      id="planos"
      className="landing-section-deferred scroll-mt-24 border-t border-white/[0.06] px-4 py-20 sm:px-6 sm:py-28 lg:px-8"
    >
      <div className="mx-auto max-w-7xl">
        <div className="max-w-2xl">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] px-3 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
            Planos
          </div>
          <h2 className="praxis-title text-3xl font-bold sm:text-5xl lg:text-6xl">
            Comece no Free. Cresça no seu ritmo.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
            Três níveis claros, do dia a dia pessoal até quem toca um negócio.
          </p>
        </div>

        <div
          ref={gridRef}
          className="mt-12 grid grid-cols-1 items-stretch gap-5 lg:mt-14 lg:grid-cols-3 lg:gap-6"
        >
          {LANDING_PLANS.map((plan, index) => {
            const isPro = Boolean(plan.featured);
            const price = landingPriceLines(plan);
            return (
              <article
                key={plan.id}
                data-plan-id={plan.id}
                data-landing-reveal={revealState}
                style={{ '--reveal-delay': `${index * 65}ms` }}
                className={`landing-card-interactive flex flex-col justify-between rounded-[1.75rem] p-6 sm:p-7 ${
                  isPro ? 'landing-surface-gold' : 'landing-surface'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="praxis-title text-2xl font-bold text-foreground sm:text-3xl">
                      {plan.name}
                    </h3>
                    {isPro ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/45 bg-primary/[.16] px-3 py-1 text-[11px] font-semibold text-primary">
                        <Sparkles className="h-3 w-3" aria-hidden />
                        Em destaque
                      </span>
                    ) : null}
                  </div>

                  <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-base">
                    {plan.tagline}
                  </p>

                  {price ? (
                    <div className="mt-5" data-testid={`landing-price-${plan.id}`}>
                      <p className="flex flex-wrap items-baseline gap-1.5">
                        <span className="praxis-title text-4xl font-bold tabular-nums text-foreground sm:text-[2.6rem]">
                          {price.main}
                        </span>
                        {price.suffix ? (
                          <span className="text-sm font-medium text-muted-foreground">{price.suffix}</span>
                        ) : null}
                      </p>
                      <p className="mt-1 text-sm tabular-nums text-muted-foreground">{price.sub}</p>
                    </div>
                  ) : null}

                  <div className="my-6 h-px w-full bg-white/[0.08]" aria-hidden />

                  <ul className="space-y-3" aria-label={`Recursos do plano ${plan.name}`}>
                    {plan.highlights.map((item) => {
                      const isPraxiaLine = item.toLowerCase().includes('praxia');
                      return (
                        <li key={item} className="flex items-start gap-2.5 text-sm leading-relaxed text-foreground/90">
                          <span
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                              isPraxiaLine
                                ? 'border-ai/35 bg-ai/[.14] text-ai-foreground'
                                : isPro
                                  ? 'border-primary/40 bg-primary/[.14] text-primary'
                                  : 'border-success/30 bg-success/[.12] text-success-foreground'
                            }`}
                          >
                            {isPraxiaLine ? (
                              <Sparkles className="h-3 w-3" aria-hidden />
                            ) : (
                              <Check className="h-3 w-3" aria-hidden />
                            )}
                          </span>
                          <span>{item}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="mt-8 pt-2">
                  <Link
                    to="/pedir-acesso"
                    className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                      isPro
                        ? 'landing-cta-primary bg-primary text-primary-foreground hover:bg-primary/90'
                        : 'landing-pressable border border-white/[.14] bg-white/[0.03] text-foreground hover:border-primary/40 hover:bg-white/[0.07]'
                    }`}
                  >
                    {isPro ? <span className="landing-cta-sheen" aria-hidden /> : null}
                    <span>Pedir convite</span>
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>

        <p
          data-testid="plans-footnote"
          className="mt-8 text-center text-sm leading-relaxed text-muted-foreground"
        >
          {PLANS_FOOTNOTE}
        </p>
      </div>
    </section>
  );
}
