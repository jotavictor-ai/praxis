import React, { useEffect, useState } from 'react';
import PraxiaHeroCard from './PraxiaHeroCard';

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

  if (isDesktop) {
    return (
      <div className="relative mx-auto w-full max-w-[680px] pb-24 lg:mr-0">
        <div
          className="pointer-events-none absolute -inset-6 -z-10 rounded-[2.5rem] bg-[radial-gradient(circle_at_30%_30%,hsl(var(--primary)/0.14),transparent_56%),radial-gradient(circle_at_78%_70%,hsl(var(--ai)/0.16),transparent_58%)] blur-2xl"
          aria-hidden
        />

        {/* Tela Hoje real no navegador (desktop) */}
        <div className="landing-browser-frame">
          <div className="flex items-center justify-between border-b border-white/[0.06] bg-background/70 px-4 py-2.5">
            <div className="flex items-center gap-1.5" aria-hidden>
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
            </div>
            <span className="rounded-full border border-white/[0.07] bg-white/[0.03] px-3 py-0.5 text-[11px] font-medium text-muted-foreground">
              dopraxis.vercel.app
            </span>
            <span className="w-10" aria-hidden />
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
              decoding="async"
              {...HIGH_PRIORITY}
              className="block h-auto w-full"
            />
          </picture>
        </div>

        {/* Celular real sobreposto embaixo e a frente */}
        <div className="landing-phone-frame absolute -bottom-2 right-3 z-20 w-[184px] p-1.5 xl:right-5 xl:w-[198px]">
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

        {/* Cartao animado da praxIA flutuando entre a tela de desktop e o celular */}
        <div className="absolute -bottom-6 left-2 z-30 w-[320px] xl:-left-4 xl:w-[340px]">
          <PraxiaHeroCard />
        </div>
      </div>
    );
  }

  /* Celular: nunca monta nem baixa imagem de desktop; mostra o celular real com o cartao da praxIA */
  return (
    <div className="relative mx-auto flex w-full max-w-[344px] flex-col items-center gap-4">
      <PraxiaHeroCard className="w-full" />

      <div className="landing-phone-frame w-full max-w-[276px] p-2">
        <div className="overflow-hidden rounded-[1.55rem] bg-background">
          <picture>
            <img
              src="/landing/hoje-mobile-390.webp"
              srcSet="/landing/hoje-mobile-390.webp 1x, /landing/hoje-mobile-780.webp 2x"
              alt="Tela Hoje do Praxis com dados de exemplo"
              width={390}
              height={844}
              decoding="async"
              {...HIGH_PRIORITY}
              className="block h-auto w-full"
            />
          </picture>
        </div>
      </div>
    </div>
  );
}
