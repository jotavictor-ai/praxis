import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BrainCircuit,
  CalendarDays,
  Check,
  Leaf,
  Loader2,
  Mic,
  Play,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import PraxisBrand from '@/components/brand/PraxisBrand';
import HeroStage from '@/components/landing/HeroStage';
import PraxiaKeyMoment from '@/components/landing/PraxiaKeyMoment';
import AppInsideShowcase from '@/components/landing/AppInsideShowcase';
import PlansSection from '@/components/landing/PlansSection';
import FaqAccordion from '@/components/landing/FaqAccordion';
import {
  FLOW_STEPS,
  HERO_TRUST_BADGES,
  MODULES_LIST,
} from '@/components/landing/demoHelpers';
import {
  useBelowFoldReveal,
  useLandingJsClass,
  useMagnetic,
  useReducedMotionFlag,
} from '@/components/landing/motionKit';
import { usePublicDemo } from '@/components/landing/usePublicDemo';
import '@/components/landing/landing.css';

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

function SectionLabel({ children, tone = 'gold' }) {
  return (
    <div
      className={`mb-4 inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.14em] ${
        tone === 'ai'
          ? 'border-ai/30 bg-ai/[0.1] text-ai-foreground'
          : 'border-primary/25 bg-primary/[0.08] text-primary'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${tone === 'ai' ? 'bg-ai' : 'bg-primary'}`} aria-hidden />
      {children}
    </div>
  );
}

export default function Landing() {
  useLandingJsClass();
  const reduced = useReducedMotionFlag();
  const { demoEnabled, demoLoading, demoError, demoOrigin, triggerDemo } = usePublicDemo();
  const heroPrimaryRef = useRef(null);
  const stepsRef = useRef(null);
  const philosophyRef = useRef(null);
  useMagnetic(heroPrimaryRef, { strength: 6, reduced });
  const stepsReveal = useBelowFoldReveal(stepsRef, reduced);
  const philosophyReveal = useBelowFoldReveal(philosophyRef, reduced);

  const [enabledModules, setEnabledModules] = useState(() =>
    new Set(MODULES_LIST.map((mod) => mod.id)),
  );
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

  const toggleModule = (mod) => {
    if (mod.fixed) return;
    setEnabledModules((prev) => {
      const next = new Set(prev);
      if (next.has(mod.id)) {
        next.delete(mod.id);
      } else {
        next.add(mod.id);
      }
      return next;
    });
  };

  return (
    <div className="landing-page min-h-screen bg-background text-foreground selection:bg-primary/30 selection:text-white">
      <div className="landing-grain" aria-hidden />

      <header className="landing-header fixed inset-x-0 top-0 z-50 border-b border-white/[0.07] bg-background/92 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <a
            href="#topo"
            aria-label="Praxis, início"
            className="landing-pressable inline-flex min-h-11 items-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PraxisBrand taglineClassName="hidden sm:block" />
          </a>

          <nav className="hidden items-center gap-7 text-sm text-muted-foreground md:flex" aria-label="Navegação principal">
            <a className="landing-pressable inline-flex min-h-11 items-center hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href="#como-funciona">
              Como funciona
            </a>
            <a className="landing-pressable inline-flex min-h-11 items-center hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href="#por-dentro">
              O app por dentro
            </a>
            <a className="landing-pressable inline-flex min-h-11 items-center hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href="#planos">
              Planos
            </a>
            <a className="landing-pressable inline-flex min-h-11 items-center hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href="#perguntas">
              Perguntas
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              asChild
              variant="ghost"
              className="landing-pressable inline-flex min-h-11 rounded-full px-3 text-xs font-medium text-muted-foreground hover:bg-white/[0.06] hover:text-foreground sm:px-4 sm:text-sm"
            >
              <Link to="/entrar">Entrar</Link>
            </Button>

            <Link
              to="/pedir-acesso"
              data-primary="true"
              className="landing-cta-primary inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:px-5 sm:text-sm"
            >
              <span className="landing-cta-sheen" aria-hidden />
              <span>Pedir convite</span>
            </Link>
          </div>
        </div>

        <span className="landing-scroll-progress" aria-hidden />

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
                className="landing-pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </header>

      <main className="relative z-10">
        {/* 1. Topo */}
        <section id="topo" className="landing-aurora-hero relative isolate overflow-hidden px-4 pb-20 pt-24 sm:px-6 sm:pb-28 sm:pt-32 lg:px-8 lg:pb-32 lg:pt-36">
          <div className="landing-grid absolute inset-0 -z-20 opacity-45" aria-hidden />

          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:gap-10 xl:gap-14">
            <div className="relative z-10 min-w-0 max-w-2xl">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-primary/28 bg-primary/[0.09] px-3.5 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-primary sm:mb-6">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
                Tarefas, hábitos, foco e dinheiro
              </div>

              <h1
                aria-label="Seu dia organizado. Pela sua IA ou por você."
                className="praxis-title text-[clamp(3.2rem,12.6vw,3.85rem)] font-extrabold leading-[1.03] tracking-[-0.04em] lg:text-[3.15rem] xl:text-[3.6rem]"
              >
                <span className="landing-hero-line-mask">
                  <span className="landing-hero-line landing-hero-line-1">
                    Seu dia organizado.
                  </span>
                </span>
                <span className="landing-hero-line-mask mt-1.5">
                  <span className="landing-hero-line landing-hero-line-2 landing-hero-gradient">
                    Pela sua IA ou por você.
                  </span>
                </span>
              </h1>

              {/* Traco de acento sob a segunda linha do titulo */}
              <svg
                viewBox="0 0 320 14"
                fill="none"
                aria-hidden="true"
                className="mt-2 h-3 w-52 max-w-full sm:w-64"
              >
                <defs>
                  <linearGradient id="praxisHeroAccent" x1="0" y1="0" x2="320" y2="0" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="hsl(40 58% 62%)" />
                    <stop offset="56%" stopColor="hsl(40 52% 74%)" />
                    <stop offset="100%" stopColor="hsl(255 92% 77%)" />
                  </linearGradient>
                </defs>
                <path
                  d="M2 10.5C82 3.2 198 2.4 318 8.2"
                  stroke="url(#praxisHeroAccent)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  className="landing-hero-stroke-path"
                />
              </svg>

              <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-muted-foreground sm:mt-6 sm:text-lg sm:leading-8">
                Fale o que está na cabeça e a praxIA monta o seu dia: tarefa com hora, hábito na rotina e conta para pagar. Prefere organizar na mão? Também funciona.
              </p>

              <div className="mt-7 sm:mt-8">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Link
                    ref={heroPrimaryRef}
                    to="/pedir-acesso"
                    data-primary="true"
                    className="landing-cta-primary group inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    <span className="landing-cta-sheen" aria-hidden />
                    <span>Pedir convite</span>
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>

                  {demoEnabled ? (
                    <Button
                      type="button"
                      size="lg"
                      variant="outline"
                      disabled={demoLoading}
                      aria-busy={demoLoading || undefined}
                      onClick={() => triggerDemo('hero')}
                      className="landing-pressable min-h-12 rounded-full border-primary/40 bg-card/85 px-6 text-sm font-semibold text-foreground hover:border-primary/70 hover:bg-primary/[0.09] hover:text-foreground"
                    >
                      {demoLoading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
                          <span>Abrindo a demonstração…</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 fill-primary text-primary" aria-hidden />
                          <span>Experimentar agora</span>
                        </>
                      )}
                    </Button>
                  ) : null}
                </div>

                {demoEnabled ? (
                  <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                    Cadastro por convite. Para testar sem cadastro, abra uma conta de exemplo só sua com dados inventados.
                  </p>
                ) : (
                  <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                    Beta fechado por convite. Deixe seu contato para receber seu link quando abrir vaga.
                  </p>
                )}

                {demoOrigin === 'hero' && demoError ? (
                  <p role="status" aria-live="polite" className="mt-3 text-sm font-medium text-destructive">
                    {demoError}
                  </p>
                ) : null}
              </div>

              <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2.5 text-xs text-muted-foreground sm:mt-8">
                {HERO_TRUST_BADGES.map((item) => (
                  <span key={item} className="flex items-center gap-2">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-success/35 bg-success/12">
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
        <section aria-label="Ritmo do Praxis" className="border-y border-white/[0.07] bg-card/45 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-5 gap-y-3 text-sm font-semibold text-foreground/90 sm:gap-x-8">
            <span className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-primary" aria-hidden />
              Fale.
            </span>
            <span className="landing-rhythm-beam hidden sm:inline-block" aria-hidden />
            <span className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-ai-foreground" aria-hidden />
              Organize.
            </span>
            <span className="landing-rhythm-beam landing-rhythm-beam-2 hidden sm:inline-block" aria-hidden />
            <span className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-success-foreground" aria-hidden />
              Execute.
            </span>
          </div>
        </section>

        {/* 3. Como funciona + Momento-chave roteirizado */}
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

            <div ref={stepsRef} className="mt-12 grid grid-cols-1 gap-4 lg:mt-16 lg:grid-cols-3 lg:gap-5">
              {FLOW_STEPS.map((step, index) => {
                const visual = STEP_STYLE[step.iconKey];
                const Icon = visual.icon;
                return (
                  <article
                    key={step.number}
                    data-landing-reveal={stepsReveal}
                    style={{ '--reveal-delay': `${index * 60}ms` }}
                    className="landing-surface landing-card-interactive overflow-hidden rounded-3xl p-6 sm:p-7"
                  >
                    <div className="mb-7 flex items-center justify-between gap-4">
                      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${visual.shell}`}>
                        <Icon className={`h-5 w-5 ${visual.accent}`} aria-hidden />
                      </div>
                      <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                        {step.number}
                      </span>
                    </div>
                    <h3 className="praxis-title text-2xl font-semibold">{step.title}</h3>
                    <p className="mt-3 text-sm leading-7 text-muted-foreground">{step.description}</p>
                  </article>
                );
              })}
            </div>

            <PraxiaKeyMoment />
          </div>
        </section>

        {/* 4. O app por dentro */}
        <section
          id="por-dentro"
          className="landing-section-deferred scroll-mt-24 border-y border-white/[0.06] bg-white/[0.014] px-4 py-20 sm:px-6 sm:py-28 lg:px-8"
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
        <section id="modulos" className="landing-section-deferred scroll-mt-24 px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
            <div>
              <h2 className="praxis-title text-3xl font-bold sm:text-5xl">
                Ligue só o que você usa.
              </h2>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Comece com tarefas e hábitos. Finanças, metas, ideias, compras e negócios entram quando fizer sentido e saem do menu quando não fizer.
              </p>
              <p className="mt-4 font-mono text-xs tabular-nums text-primary" data-testid="modules-active-count">
                {enabledModules.size} de {MODULES_LIST.length} ativos na simulação do menu
              </p>
            </div>

            <ul className="flex flex-wrap gap-2.5 sm:gap-3" aria-label="Módulos disponíveis no Praxis">
              {MODULES_LIST.map((mod) => {
                const isOn = enabledModules.has(mod.id);
                if (mod.fixed) {
                  return (
                    <li key={mod.id}>
                      <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-primary/40 bg-primary/[0.12] px-4 py-2 text-sm font-medium text-foreground">
                        <span>{mod.label}</span>
                        <span className="rounded-full border border-primary/35 bg-primary/15 px-2 py-0.5 font-mono text-[11px] font-medium text-primary">
                          fixo
                        </span>
                      </span>
                    </li>
                  );
                }
                return (
                  <li key={mod.id}>
                    <button
                      type="button"
                      aria-pressed={isOn}
                      onClick={() => toggleModule(mod)}
                      className={`landing-pressable inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        isOn
                          ? 'border-white/16 bg-card text-foreground hover:border-primary/40'
                          : 'border-white/[0.07] bg-background/60 text-muted-foreground line-through decoration-white/30 hover:border-white/15 hover:text-foreground/80'
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full transition-colors ${
                          isOn ? 'bg-success' : 'bg-white/20'
                        }`}
                        aria-hidden
                      />
                      <span>{mod.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* 6. Planos (depois de So o que voce usa, sem preco) */}
        <PlansSection />

        {/* 7. Por que Praxis (sem cartao dentro de cartao) */}
        <section
          id="filosofia"
          className="landing-section-deferred scroll-mt-24 border-t border-white/[0.06] px-4 py-20 sm:px-6 sm:py-28 lg:px-8"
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

              <div ref={philosophyRef} className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
                <article
                  data-landing-reveal={philosophyReveal}
                  style={{ '--reveal-delay': '0ms' }}
                  className="landing-surface landing-card-interactive rounded-3xl p-6 sm:p-7"
                >
                  <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.035]">
                    <CalendarDays className="h-5 w-5 text-muted-foreground" aria-hidden />
                  </div>
                  <p className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                    Antes
                  </p>
                  <p className="praxis-title mt-2 text-xl font-semibold text-foreground">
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
                </article>

                <article
                  data-landing-reveal={philosophyReveal}
                  style={{ '--reveal-delay': '70ms' }}
                  className="landing-surface-gold landing-card-interactive rounded-3xl p-6 sm:p-7"
                >
                  <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl border border-primary/35 bg-primary/14">
                    <ShieldCheck className="h-5 w-5 text-primary" aria-hidden />
                  </div>
                  <p className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-primary">
                    Com Praxis
                  </p>
                  <p className="praxis-title mt-2 text-xl font-semibold text-foreground">
                    Organizar para começar.
                  </p>
                  <ul className="mt-5 space-y-3 text-sm text-foreground/90">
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
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* 8. Perguntas */}
        <section
          id="perguntas"
          className="landing-section-deferred scroll-mt-24 border-t border-white/[0.06] bg-white/[0.014] px-4 py-20 sm:px-6 sm:py-28 lg:px-8"
        >
          <div className="mx-auto max-w-3xl">
            <h2 className="praxis-title text-3xl font-bold sm:text-5xl">
              Perguntas
            </h2>
            <FaqAccordion />
          </div>
        </section>

        {/* 9. Fechamento */}
        <section className="landing-section-deferred px-4 py-20 sm:px-6 sm:py-28 lg:px-8">
          <div className="landing-aurora-closing landing-surface-gold relative mx-auto max-w-7xl overflow-hidden rounded-[2.25rem] px-6 py-14 text-center sm:px-10 sm:py-20 lg:px-16">
            <div className="landing-grid absolute inset-0 opacity-20" aria-hidden />
            <div className="relative mx-auto max-w-3xl">
              <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/35 bg-primary/14">
                <Leaf className="h-6 w-6 text-primary" aria-hidden />
              </div>
              <h2 className="praxis-title text-3xl font-bold sm:text-5xl lg:text-6xl">
                Menos plano. Mais prática.
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">
                {demoEnabled
                  ? 'Peça seu convite para usar com a sua rotina, ou teste agora com a conta de exemplo.'
                  : 'Peça seu convite para usar o Praxis com a sua rotina.'}
              </p>

              <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row sm:items-center">
                <Link
                  to="/pedir-acesso"
                  data-primary="true"
                  className="landing-cta-primary group inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <span className="landing-cta-sheen" aria-hidden />
                  <span>Pedir convite</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </Link>

                {demoEnabled ? (
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    disabled={demoLoading}
                    aria-busy={demoLoading || undefined}
                    onClick={() => triggerDemo('closing')}
                    className="landing-pressable min-h-12 rounded-full border-primary/40 bg-background/75 px-7 text-sm font-semibold text-foreground hover:border-primary/70 hover:bg-primary/[0.09] hover:text-foreground"
                  >
                    {demoLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
                        <span>Abrindo a demonstração…</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-primary text-primary" aria-hidden />
                        <span>Experimentar agora</span>
                      </>
                    )}
                  </Button>
                ) : null}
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

      {/* 10. Rodape */}
      <footer className="relative z-10 border-t border-white/[0.06] px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 text-center sm:flex-row sm:text-left">
          <PraxisBrand />
          <p className="text-xs text-muted-foreground">Fale. Organize. Execute.</p>
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground sm:gap-4">
            <Link
              to="/entrar"
              className="landing-pressable inline-flex min-h-11 items-center px-2 hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Entrar
            </Link>
            <Link
              to="/pedir-acesso"
              className="landing-pressable inline-flex min-h-11 items-center px-2 hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Pedir convite
            </Link>
            <Link
              to="/termos"
              className="landing-pressable inline-flex min-h-11 items-center px-2 hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Termos de uso
            </Link>
            <Link
              to="/privacidade"
              className="landing-pressable inline-flex min-h-11 items-center px-2 hover:text-foreground focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
