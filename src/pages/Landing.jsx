import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BrainCircuit,
  CalendarDays,
  Check,
  Leaf,
  Loader2,
  Mic,
  MoveRight,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import PraxisBrand from '@/components/brand/PraxisBrand';
import HeroStage from '@/components/landing/HeroStage';
import AppInsideShowcase from '@/components/landing/AppInsideShowcase';
import FaqAccordion from '@/components/landing/FaqAccordion';
import {
  FLOW_STEPS,
  HERO_TRUST_BADGES,
  MODULES_LIST,
} from '@/components/landing/demoHelpers';
import { usePublicDemo } from '@/components/landing/usePublicDemo';
import '@/components/landing/landing.css';

// O painel de voz (framer-motion) fica fora do pedaco inicial da Landing e so carrega perto da dobra.
const PraxisVoiceFlowDemo = lazy(() =>
  import('@/components/landing/PraxisLivePreview').then((m) => ({ default: m.PraxisVoiceFlowDemo })),
);

const STEP_STYLE = {
  mic: {
    icon: Mic,
    accent: 'text-primary',
    shell: 'border-primary/25 bg-primary/10',
  },
  ai: {
    icon: BrainCircuit,
    accent: 'text-ai-foreground',
    shell: 'border-ai/30 bg-ai/12',
  },
  zap: {
    icon: Zap,
    accent: 'text-success-foreground',
    shell: 'border-success/25 bg-success/10',
  },
};

function WhenNearViewport({ children, placeholder }) {
  const ref = useRef(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);

  return (
    <div ref={ref}>
      {near ? <Suspense fallback={placeholder}>{children}</Suspense> : placeholder}
    </div>
  );
}

function VoiceDemoPlaceholder() {
  return (
    <div
      className="relative flex min-h-[340px] flex-col items-center justify-center rounded-3xl border border-ai/20 bg-background/60 p-6 text-center sm:p-8"
      aria-hidden
    >
      <span className="inline-flex items-center gap-2 rounded-full border border-ai/35 bg-ai/14 px-3 py-1.5 text-xs font-medium text-ai-foreground">
        <Mic className="h-3.5 w-3.5" aria-hidden />
        praxIA ouvindo
      </span>
      <div className="mt-6 flex h-16 w-16 items-center justify-center rounded-full border border-ai/30 bg-background/90 shadow-[0_0_40px_hsl(var(--ai)/0.18)]">
        <Mic className="h-6 w-6 text-primary" aria-hidden />
      </div>
      <p className="mt-5 max-w-md text-xs leading-relaxed text-foreground/80 sm:text-sm">
        &ldquo;Preciso revisar o orçamento, responder dois clientes, estudar 40 minutos e treinar às 19h.&rdquo;
      </p>
      <div className="mt-6 grid w-full grid-cols-3 gap-2 text-center text-xs text-muted-foreground">
        {[
          ['2', 'tarefas'],
          ['1', 'foco'],
          ['1', 'treino'],
        ].map(([value, label]) => (
          <div key={label} className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-2.5">
            <span className="block text-sm font-semibold tabular-nums text-foreground">{value}</span>
            {label}
          </div>
        ))}
      </div>
    </div>
  );
}

function SectionLabel({ children, tone = 'gold' }) {
  return (
    <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
      <span className={`h-1.5 w-1.5 rounded-full ${tone === 'ai' ? 'bg-ai' : 'bg-primary'}`} aria-hidden />
      {children}
    </div>
  );
}

export default function Landing() {
  const { demoEnabled, demoLoading, demoError, demoOrigin, triggerDemo } = usePublicDemo();
  const [accountDeletedNotice, setAccountDeletedNotice] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('conta') === 'excluida';
  });

  useEffect(() => {
    if (!accountDeletedNotice || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('conta')) {
      url.searchParams.delete('conta');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, [accountDeletedNotice]);

  return (
    <div className="landing-page min-h-screen bg-background text-foreground selection:bg-primary/30 selection:text-white">
      <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.06] bg-background/85 backdrop-blur-2xl supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <a
            href="#topo"
            aria-label="Praxis, início"
            className="inline-flex min-h-11 items-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PraxisBrand taglineClassName="hidden sm:block" />
          </a>

          <nav className="hidden items-center gap-7 text-sm text-muted-foreground md:flex" aria-label="Navegação principal">
            <a className="inline-flex min-h-11 items-center transition-colors hover:text-foreground" href="#como-funciona">
              Como funciona
            </a>
            <a className="inline-flex min-h-11 items-center transition-colors hover:text-foreground" href="#por-dentro">
              O app por dentro
            </a>
            <a className="inline-flex min-h-11 items-center transition-colors hover:text-foreground" href="#perguntas">
              Perguntas
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              asChild
              variant="ghost"
              className={`${demoLoading ? 'hidden sm:inline-flex' : 'inline-flex'} min-h-11 rounded-full px-3 text-xs font-medium text-muted-foreground hover:bg-white/[0.06] hover:text-foreground sm:px-4 sm:text-sm`}
            >
              <Link to="/entrar">Entrar</Link>
            </Button>

            {demoEnabled ? (
              <Button
                type="button"
                disabled={demoLoading}
                aria-busy={demoLoading || undefined}
                onClick={() => triggerDemo('header')}
                className="min-h-11 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 sm:px-5 sm:text-sm"
              >
                {demoLoading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    <span>Abrindo a demonstração…</span>
                  </>
                ) : (
                  'Experimentar'
                )}
              </Button>
            ) : (
              <Button
                asChild
                className="min-h-11 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 sm:px-5 sm:text-sm"
              >
                <Link to="/pedir-acesso" data-primary="true">
                  Pedir convite
                </Link>
              </Button>
            )}
          </div>
        </div>
        {demoOrigin === 'header' && demoError ? (
          <div className="border-t border-destructive/25 bg-background/95 px-4 py-2 text-center">
            <p role="status" aria-live="polite" className="text-xs text-destructive">
              {demoError}
            </p>
          </div>
        ) : null}
        {accountDeletedNotice ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="account-deleted-notice"
            className="border-t border-success/30 bg-background/95 px-4 py-2"
          >
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 text-xs text-success-foreground sm:text-sm">
              <span className="min-w-0 font-medium">Sua conta foi excluída.</span>
              <button
                type="button"
                aria-label="Fechar aviso"
                onClick={() => setAccountDeletedNotice(false)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </header>

      <main>
        {/* 1. Topo */}
        <section id="topo" className="relative isolate overflow-hidden px-4 pb-20 pt-24 sm:px-6 sm:pb-28 sm:pt-32 lg:px-8 lg:pb-32 lg:pt-36">
          <div className="landing-grid absolute inset-0 -z-20 opacity-40" aria-hidden />
          <div
            className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[620px] w-[840px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,hsl(var(--primary)/0.11),transparent_63%)] blur-3xl"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute -right-[14%] top-[18%] -z-10 h-[520px] w-[520px] rounded-full bg-[radial-gradient(circle,hsl(var(--ai)/0.12),transparent_66%)] blur-3xl"
            aria-hidden
          />

          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)] lg:gap-10 xl:gap-14">
            <div className="relative z-10 min-w-0 max-w-2xl">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-ai/30 bg-ai/[0.1] px-3.5 py-1.5 text-xs font-medium text-ai-foreground sm:mb-6">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Tarefas, hábitos, foco e dinheiro
              </div>

              <h1 className="praxis-title text-[clamp(3.25rem,12.8vw,3.85rem)] font-extrabold leading-[1.04] tracking-[-0.04em] lg:text-[3rem] xl:text-[3.25rem]">
                Seu dia organizado.
                <span className="landing-hero-gradient mt-1.5 block">
                  Pela sua IA ou por você.
                </span>
              </h1>

              <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-muted-foreground sm:mt-6 sm:text-lg sm:leading-8">
                Fale o que está na cabeça e a praxIA monta o seu dia: tarefa com hora, hábito na rotina e conta para pagar. Prefere organizar na mão? Também funciona.
              </p>

              <div className="mt-7 sm:mt-8">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  {demoEnabled ? (
                    <>
                      <Button
                        type="button"
                        size="lg"
                        disabled={demoLoading}
                        aria-busy={demoLoading || undefined}
                        onClick={() => triggerDemo('hero')}
                        className="group min-h-12 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.22)] hover:bg-primary/90"
                      >
                        {demoLoading ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                            <span>Abrindo a demonstração…</span>
                          </>
                        ) : (
                          <>
                            <span>Experimentar agora</span>
                            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                          </>
                        )}
                      </Button>

                      <Button
                        asChild
                        size="lg"
                        variant="outline"
                        className="min-h-12 rounded-full border-white/15 bg-white/[0.03] px-6 text-sm font-medium text-foreground hover:bg-white/[0.07]"
                      >
                        <Link to="/pedir-acesso">Pedir convite</Link>
                      </Button>
                    </>
                  ) : (
                    <Button
                      asChild
                      size="lg"
                      className="group min-h-12 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.22)] hover:bg-primary/90"
                    >
                      <Link to="/pedir-acesso" data-primary="true">
                        <span>Pedir convite</span>
                        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                      </Link>
                    </Button>
                  )}
                </div>

                {demoEnabled ? (
                  <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                    Sem cadastro. Uma conta de exemplo só sua, com dados inventados.
                  </p>
                ) : null}

                {demoOrigin === 'hero' && demoError ? (
                  <p role="status" aria-live="polite" className="mt-3 text-sm font-medium text-destructive">
                    {demoError}
                  </p>
                ) : null}
              </div>

              <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2.5 text-xs text-muted-foreground sm:mt-8">
                {HERO_TRUST_BADGES.map((item) => (
                  <span key={item} className="flex items-center gap-2">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-success/30 bg-success/12">
                      <Check className="h-2.5 w-2.5 text-success-foreground" aria-hidden />
                    </span>
                    {item}
                  </span>
                ))}
              </div>
            </div>

            <div className="relative min-w-0 lg:pl-2">
              <HeroStage />
            </div>
          </div>
        </section>

        {/* 2. Faixa */}
        <section aria-label="Ritmo do Praxis" className="border-y border-white/[0.06] bg-white/[0.018] px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-6 gap-y-3 text-sm font-medium text-foreground/85 sm:gap-x-10">
            <span className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-primary" aria-hidden />
              Fale.
            </span>
            <MoveRight className="hidden h-4 w-4 text-white/20 sm:block" aria-hidden />
            <span className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-ai-foreground" aria-hidden />
              Organize.
            </span>
            <MoveRight className="hidden h-4 w-4 text-white/20 sm:block" aria-hidden />
            <span className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-success-foreground" aria-hidden />
              Execute.
            </span>
          </div>
        </section>

        {/* 3. Como funciona */}
        <section id="como-funciona" className="scroll-mt-24 px-4 py-20 sm:px-6 sm:py-28 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-3xl text-center">
              <SectionLabel tone="ai">Como funciona</SectionLabel>
              <h2 className="praxis-title text-3xl font-bold sm:text-5xl lg:text-6xl">
                Do áudio ao próximo passo.
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Você não precisa preencher formulário para organizar o dia.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-4 lg:mt-16 lg:grid-cols-3 lg:gap-5">
              {FLOW_STEPS.map((step) => {
                const visual = STEP_STYLE[step.iconKey];
                const Icon = visual.icon;
                return (
                  <article
                    key={step.number}
                    className="landing-card-interactive relative overflow-hidden rounded-3xl border border-white/[0.08] bg-card p-6 hover:border-white/[0.14] hover:bg-surface-elevated/70 sm:p-7"
                  >
                    <div className="mb-7 flex items-center justify-between gap-4">
                      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${visual.shell}`}>
                        <Icon className={`h-5 w-5 ${visual.accent}`} aria-hidden />
                      </div>
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {step.number}
                      </span>
                    </div>
                    <h3 className="praxis-title text-2xl font-semibold">{step.title}</h3>
                    <p className="mt-3 text-sm leading-7 text-muted-foreground">{step.description}</p>
                  </article>
                );
              })}
            </div>

            <div className="praxis-ai-panel relative mt-10 overflow-hidden rounded-[2rem] px-5 py-10 sm:px-10 sm:py-14 lg:px-14">
              <div className="landing-grid absolute inset-0 opacity-20" aria-hidden />
              <div className="relative grid grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:gap-14">
                <div className="text-center lg:text-left">
                  <p className="text-xs font-medium uppercase tracking-[0.16em] text-ai-foreground">
                    Do jeito que você fala
                  </p>
                  <h3 className="praxis-title mt-3 text-3xl font-bold sm:text-4xl">
                    Fale como quem manda um áudio.
                  </h3>
                  <p className="mt-4 text-sm leading-7 text-muted-foreground sm:text-base">
                    &ldquo;Preciso revisar o orçamento, responder dois clientes, estudar 40 minutos e treinar às 19h.&rdquo; A praxIA separa, coloca hora e manda para o seu dia.
                  </p>
                </div>
                <WhenNearViewport placeholder={<VoiceDemoPlaceholder />}>
                  <PraxisVoiceFlowDemo />
                </WhenNearViewport>
              </div>
            </div>
          </div>
        </section>

        {/* 4. O app por dentro */}
        <section
          id="por-dentro"
          className="scroll-mt-24 border-y border-white/[0.06] bg-white/[0.016] px-4 py-20 sm:px-6 sm:py-28 lg:px-8"
        >
          <div className="mx-auto max-w-7xl">
            <div className="max-w-2xl">
              <SectionLabel>O app por dentro</SectionLabel>
              <h2 className="praxis-title text-3xl font-bold sm:text-5xl lg:text-6xl">
                Uma tela para cada parte do dia.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
                Telas reais da conta de exemplo. Os dados são inventados, o app é o mesmo.
              </p>
            </div>

            <AppInsideShowcase />
          </div>
        </section>

        {/* 5. So o que voce usa */}
        <section id="modulos" className="scroll-mt-24 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
            <div>
              <h2 className="praxis-title text-3xl font-bold sm:text-5xl">
                Ligue só o que você usa.
              </h2>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Comece com tarefas e hábitos. Finanças, metas, ideias, compras e negócios entram quando fizer sentido e saem do menu quando não fizer.
              </p>
            </div>

            <ul className="flex flex-wrap gap-2.5 sm:gap-3" aria-label="Módulos disponíveis no Praxis">
              {MODULES_LIST.map((mod) => (
                <li
                  key={mod.label}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium ${
                    mod.fixed
                      ? 'border-primary/35 bg-primary/[0.1] text-foreground'
                      : 'border-white/[0.09] bg-card/85 text-foreground/90'
                  }`}
                >
                  <span>{mod.label}</span>
                  {mod.fixed ? (
                    <span className="rounded-full border border-primary/30 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                      fixo
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 6. Por que Praxis */}
        <section
          id="filosofia"
          className="scroll-mt-24 border-t border-white/[0.06] px-4 py-20 sm:px-6 sm:py-28 lg:px-8"
        >
          <div className="mx-auto max-w-7xl">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
              <div>
                <SectionLabel>Por que Praxis</SectionLabel>
                <h2 className="praxis-title text-3xl font-bold sm:text-5xl lg:text-6xl">
                  Porque saber o que fazer não é o mesmo que fazer.
                </h2>
                <p className="mt-5 max-w-xl text-base leading-8 text-muted-foreground sm:text-lg">
                  Praxis é ação consciente. O app existe para uma coisa: diminuir a distância entre a intenção e a prática.
                </p>
              </div>

              <div className="relative overflow-hidden rounded-[2rem] border border-white/[0.08] bg-card/75 p-5 sm:p-8 lg:p-9">
                <div
                  className="pointer-events-none absolute right-0 top-0 h-64 w-64 bg-[radial-gradient(circle,hsl(var(--ai)/0.11),transparent_68%)]"
                  aria-hidden
                />
                <div className="relative grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-white/[0.07] bg-background/55 p-5 sm:p-6">
                    <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.035]">
                      <CalendarDays className="h-5 w-5 text-muted-foreground" aria-hidden />
                    </div>
                    <p className="text-xs font-medium text-muted-foreground">Antes</p>
                    <p className="praxis-title mt-2 text-xl font-semibold">
                      Planejar para sentir que avançou.
                    </p>
                    <ul className="mt-5 space-y-3 text-sm text-muted-foreground">
                      <li className="flex gap-2.5">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-white/30" aria-hidden />
                        Anotações espalhadas
                      </li>
                      <li className="flex gap-2.5">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-white/30" aria-hidden />
                        Decidir a mesma coisa todo dia
                      </li>
                      <li className="flex gap-2.5">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-white/30" aria-hidden />
                        Culpa por não manter o sistema
                      </li>
                    </ul>
                  </div>

                  <div className="rounded-2xl border border-primary/25 bg-primary/[0.06] p-5 sm:p-6">
                    <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl border border-primary/30 bg-primary/12">
                      <ShieldCheck className="h-5 w-5 text-primary" aria-hidden />
                    </div>
                    <p className="text-xs font-medium text-primary">Com Praxis</p>
                    <p className="praxis-title mt-2 text-xl font-semibold">
                      Organizar para começar.
                    </p>
                    <ul className="mt-5 space-y-3 text-sm text-foreground/85">
                      <li className="flex gap-2.5">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-foreground" aria-hidden />
                        Um lugar para o dia inteiro
                      </li>
                      <li className="flex gap-2.5">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-foreground" aria-hidden />
                        A praxIA sugere, você decide
                      </li>
                      <li className="flex gap-2.5">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-foreground" aria-hidden />
                        Revisão curta e honesta
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 7. Perguntas */}
        <section
          id="perguntas"
          className="scroll-mt-24 border-t border-white/[0.06] bg-white/[0.014] px-4 py-20 sm:px-6 sm:py-28 lg:px-8"
        >
          <div className="mx-auto max-w-3xl">
            <h2 className="praxis-title text-3xl font-bold sm:text-5xl">
              Perguntas
            </h2>
            <FaqAccordion />
          </div>
        </section>

        {/* 8. Fechamento */}
        <section className="px-4 py-20 sm:px-6 sm:py-28 lg:px-8">
          <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[2.25rem] border border-primary/25 bg-[linear-gradient(135deg,hsl(var(--primary)/0.09),hsl(var(--card))_48%,hsl(var(--ai)/0.10))] px-6 py-14 text-center sm:px-10 sm:py-20 lg:px-16">
            <div className="landing-grid absolute inset-0 opacity-20" aria-hidden />
            <div
              className="pointer-events-none absolute left-1/2 top-0 h-[340px] w-[580px] -translate-x-1/2 bg-[radial-gradient(circle,hsl(var(--primary)/0.12),transparent_66%)] blur-2xl"
              aria-hidden
            />
            <div className="relative mx-auto max-w-3xl">
              <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10">
                <Leaf className="h-6 w-6 text-primary" aria-hidden />
              </div>
              <h2 className="praxis-title text-3xl font-bold sm:text-5xl lg:text-6xl">
                Menos plano. Mais prática.
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">
                Teste agora com a conta de exemplo, ou peça seu convite para usar com a sua rotina.
              </p>

              <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row sm:items-center">
                {demoEnabled ? (
                  <>
                    <Button
                      type="button"
                      size="lg"
                      disabled={demoLoading}
                      aria-busy={demoLoading || undefined}
                      onClick={() => triggerDemo('closing')}
                      className="group min-h-12 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.2)] hover:bg-primary/90"
                    >
                      {demoLoading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                          <span>Abrindo a demonstração…</span>
                        </>
                      ) : (
                        <>
                          <span>Experimentar agora</span>
                          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                        </>
                      )}
                    </Button>
                    <Button
                      asChild
                      size="lg"
                      variant="outline"
                      className="min-h-12 rounded-full border-white/15 bg-white/[0.03] px-7 text-sm font-medium text-foreground hover:bg-white/[0.07]"
                    >
                      <Link to="/pedir-acesso">Pedir convite</Link>
                    </Button>
                  </>
                ) : (
                  <Button
                    asChild
                    size="lg"
                    className="group min-h-12 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.2)] hover:bg-primary/90"
                  >
                    <Link to="/pedir-acesso" data-primary="true">
                      <span>Pedir convite</span>
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </Link>
                  </Button>
                )}
              </div>

              {demoOrigin === 'closing' && demoError ? (
                <p role="status" aria-live="polite" className="mt-4 text-sm font-medium text-destructive">
                  {demoError}
                </p>
              ) : null}
            </div>
          </div>
        </section>
      </main>

      {/* 9. Rodape */}
      <footer className="border-t border-white/[0.06] px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 text-center sm:flex-row sm:text-left">
          <PraxisBrand />
          <p className="text-xs text-muted-foreground">Fale. Organize. Execute.</p>
          <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
            <Link
              to="/entrar"
              className="inline-flex min-h-11 items-center px-2 transition-colors hover:text-foreground"
            >
              Entrar
            </Link>
            <Link
              to="/pedir-acesso"
              className="inline-flex min-h-11 items-center px-2 transition-colors hover:text-foreground"
            >
              Pedir convite
            </Link>
            <Link
              to="/termos"
              className="inline-flex min-h-11 items-center px-2 transition-colors hover:text-foreground"
            >
              Termos de uso
            </Link>
            <Link
              to="/privacidade"
              className="inline-flex min-h-11 items-center px-2 transition-colors hover:text-foreground"
            >
              Privacidade
            </Link>
            <span className="tabular-nums">Praxis {new Date().getFullYear()}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
