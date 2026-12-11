import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  AudioLines,
  Bot,
  BrainCircuit,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDot,
  Layers,
  Leaf,
  LogOut,
  Mic,
  MoonStar,
  MoveRight,
  ShieldCheck,
  Timer,
  WandSparkles,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import PraxisBrand from '@/components/brand/PraxisBrand';
import { useAuth } from '@/lib/AuthContext';

const flowSteps = [
  {
    number: '01',
    icon: Mic,
    title: 'Fale ou conecte seus agentes',
    description: 'Mande um áudio rápido ou deixe seus agentes registrarem contexto, tarefas e pendências diretamente no seu painel.',
    accent: 'text-primary',
    shell: 'border-primary/25 bg-primary/10',
  },
  {
    number: '02',
    icon: BrainCircuit,
    title: 'A praxIA organiza o dia',
    description: 'Tudo vira tarefas, hábitos, blocos de foco e prioridades prontas para agir, sem formulários longos.',
    accent: 'text-ai-foreground',
    shell: 'border-ai/30 bg-ai/12',
  },
  {
    number: '03',
    icon: Zap,
    title: 'Execute no comando',
    description: 'Abra o Hoje, veja o próximo passo e aprove ações sensíveis antes de qualquer envio externo.',
    accent: 'text-success-foreground',
    shell: 'border-success/25 bg-success/10',
  },
];

const featureCards = [
  {
    icon: CircleDot,
    eyebrow: 'Hoje',
    title: 'Uma tela para saber o que fazer agora.',
    description: 'Prioridade, tarefas, hábitos, agenda e rotinas no lugar certo, sem transformar seu dia em um painel infinito.',
    accent: 'domain-gold',
  },
  {
    icon: AudioLines,
    eyebrow: 'Voz + praxIA',
    title: 'Pensamento bagunçado entra. Próximo passo claro sai.',
    description: 'Fale naturalmente. A praxIA interpreta, organiza e devolve estrutura sem te obrigar a alimentar o sistema manualmente.',
    accent: 'domain-focus',
  },
  {
    icon: Bot,
    eyebrow: 'Agentes sob seu controle',
    title: 'Automação transparente, decisão sua.',
    description: 'Conecte agentes para manter rotina, finanças e projetos em dia. Publicações, envios reais e exportações exigem sua aprovação.',
    accent: 'domain-focus',
  },
  {
    icon: Timer,
    eyebrow: 'Modo Foco',
    title: 'Um bloco de foco de cada vez.',
    description: 'Pomodoro conectado à tarefa do momento. Os minutos focados ficam no histórico e aparecem na revisão da semana.',
    accent: 'domain-wellness',
  },
  {
    icon: Layers,
    eyebrow: 'Módulos opcionais',
    title: 'Ative só o que faz sentido agora.',
    description: 'Finanças, compras, metas, ideias, CRM e negócios no mesmo lugar. Ligue ou oculte módulos no menu quando quiser.',
    accent: 'domain-ember',
  },
  {
    icon: MoonStar,
    eyebrow: 'Revisão',
    title: 'Feche o dia em minutos, não em páginas.',
    description: 'Veja o que avançou, o que travou e o que precisa mudar amanhã sem transformar reflexão em mais uma tarefa.',
    accent: 'domain-sky',
  },
];

// O preview animado (framer-motion) não entra no caminho crítico: baixa quando o bloco
// chega perto da tela. No celular ele fica abaixo da dobra; o título pinta sozinho, rápido.
const PraxisLivePreview = lazy(() =>
  import('@/components/landing/PraxisLivePreview').then((m) => ({ default: m.PraxisLivePreview })),
);
const PraxisVoiceFlowDemo = lazy(() =>
  import('@/components/landing/PraxisLivePreview').then((m) => ({ default: m.PraxisVoiceFlowDemo })),
);

// No celular o preview fica embaixo do título e as animações dele não param: só carrega depois
// do primeiro gesto (rolar, tocar, tecla). Assim a primeira tela pinta e assenta sem disputar CPU.
const INTERACTION_EVENTS = ['scroll', 'pointerdown', 'touchstart', 'keydown'];

function useFirstInteraction(skip) {
  const [interacted, setInteracted] = useState(skip);

  useEffect(() => {
    if (interacted) return undefined;
    const done = () => setInteracted(true);
    INTERACTION_EVENTS.forEach((type) => window.addEventListener(type, done, { passive: true, once: true }));
    return () => INTERACTION_EVENTS.forEach((type) => window.removeEventListener(type, done));
  }, [interacted]);

  return interacted;
}

function WhenNearViewport({ children, placeholder }) {
  const ref = useRef(null);
  const [near, setNear] = useState(false);
  // No desktop o preview divide a dobra com o título: carrega na hora.
  const [wide] = useState(() => window.matchMedia?.('(min-width: 1024px)').matches === true);
  const armed = useFirstInteraction(wide);

  useEffect(() => {
    const el = ref.current;
    if (!el || near || !armed) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: '200px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near, armed]);

  return (
    <div ref={ref}>
      {near ? <Suspense fallback={placeholder}>{children}</Suspense> : placeholder}
    </div>
  );
}

/** Moldura vazia com a mesma altura do preview, para nada pular quando ele chega. */
function AppPreviewPlaceholder() {
  return (
    <div className="relative mx-auto w-full max-w-[720px] lg:mr-0" aria-hidden>
      <div className="landing-app-frame min-h-[620px] rounded-[1.9rem] border border-white/[0.09] bg-card/95 shadow-[0_35px_120px_rgba(0,0,0,0.58)] sm:min-h-[512px]" />
    </div>
  );
}

function VoiceDemoPlaceholder() {
  return <div className="min-h-[414px] rounded-3xl border border-white/[0.06] bg-white/[0.03] sm:min-h-[431px]" aria-hidden />;
}

function AppPreview() {
  return (
    <WhenNearViewport placeholder={<AppPreviewPlaceholder />}>
      <PraxisLivePreview />
    </WhenNearViewport>
  );
}

function SectionLabel({ children, tone = 'gold' }) {
  return (
    <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
      <span className={`h-1.5 w-1.5 rounded-full ${tone === 'ai' ? 'bg-ai' : 'bg-primary'}`} />
      {children}
    </div>
  );
}

export default function Landing() {
  const { isAuthenticated, user, logout } = useAuth();

  const handleSignOut = async () => {
    await logout();
    window.location.href = '/';
  };

  const scrollToHowItWorks = () => {
    document.getElementById('como-funciona')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const firstName = (user?.display_name || user?.username || '').split(' ')[0] || 'de volta';
  const heroTitle = isAuthenticated
    ? { line1: `Bem-vindo de volta, ${firstName}.`, line2: 'Seu dia está esperando.' }
    : { line1: 'Sua vida organizada.', line2: 'Pela sua inteligência artificial ou por você.' };
  const heroSubtitle = isAuthenticated
    ? 'Abra o Praxis e vá direto pro próximo passo. Sua rotina, hábitos, foco e revisão continuam exatamente onde você parou.'
    : 'Conecte seus agentes, organize sua rotina e acompanhe tudo em um único lugar. Você continua no comando.';

  return (
    <div className="landing-page min-h-screen overflow-x-hidden bg-background text-foreground selection:bg-primary/30 selection:text-white">
      <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.06] bg-background/80 backdrop-blur-2xl supports-[backdrop-filter]:bg-background/65">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <a href="#topo" aria-label="Praxis, início">
            <PraxisBrand />
          </a>
          <nav className="hidden items-center gap-7 text-sm text-muted-foreground md:flex" aria-label="Navegação principal">
            <a className="transition-colors hover:text-foreground" href="#como-funciona">Como funciona</a>
            <a className="transition-colors hover:text-foreground" href="#recursos">Recursos</a>
            <a className="transition-colors hover:text-foreground" href="#filosofia">Por que Praxis</a>
          </nav>
          {isAuthenticated ? (
            <div className="flex items-center gap-2">
              <Button
                asChild
                size="sm"
                className="h-9 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
              >
                <Link to="/">
                  Abrir app
                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" aria-hidden />
                </Link>
              </Button>
              <Button
                type="button"
                onClick={handleSignOut}
                variant="ghost"
                size="sm"
                className="h-9 rounded-full px-3 text-xs text-muted-foreground hover:bg-white/[0.04] hover:text-foreground"
              >
                <LogOut className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                Sair
              </Button>
            </div>
          ) : (
            <Button asChild variant="outline" className="h-9 rounded-full border-white/10 bg-white/[0.035] px-4 text-xs hover:bg-white/[0.07]">
              <Link to="/entrar">Entrar</Link>
            </Button>
          )}
        </div>
      </header>

      <main>
        <section id="topo" className="relative isolate overflow-hidden px-4 pb-24 pt-32 sm:px-6 sm:pb-32 sm:pt-40 lg:px-8 lg:pb-40 lg:pt-44">
          <div className="landing-grid absolute inset-0 -z-20 opacity-40" />
          <div className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[700px] w-[900px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,hsl(var(--primary)/0.11),transparent_63%)] blur-3xl" />
          <div className="pointer-events-none absolute -right-[15%] top-[18%] -z-10 h-[560px] w-[560px] rounded-full bg-[radial-gradient(circle,hsl(var(--ai)/0.12),transparent_66%)] blur-3xl" />

          <div className="mx-auto grid max-w-7xl items-center gap-16 lg:grid-cols-[0.88fr_1.12fr] lg:gap-12 xl:gap-20">
            <div className="relative z-10 max-w-2xl">
              <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-ai/25 bg-ai/[0.08] px-3.5 py-2 text-xs font-medium text-ai-foreground">
                <WandSparkles className="h-3.5 w-3.5" aria-hidden />
                Rotina, finanças e agentes no mesmo lugar
              </div>

              <h1 className="praxis-title text-[clamp(2.65rem,6.4vw,4.85rem)] font-extrabold leading-[1.04] tracking-[-0.04em]">
                {heroTitle.line1}
                <span className="mt-2 block bg-[linear-gradient(100deg,hsl(var(--primary)),hsl(var(--gold-soft)),hsl(var(--ai-foreground)))] bg-clip-text text-transparent">
                  {heroTitle.line2}
                </span>
              </h1>

              <p className="mt-7 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg sm:leading-8">
                {heroSubtitle}
              </p>

              <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                {isAuthenticated ? (
                  <Button asChild size="lg" className="group h-12 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.22)] hover:bg-primary/90">
                    <Link to="/">
                      Abrir o app
                      <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </Link>
                  </Button>
                ) : (
                  <Button asChild size="lg" className="group h-12 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.22)] hover:bg-primary/90">
                    <Link to="/entrar">
                      Entrar no Praxis
                      <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </Link>
                  </Button>
                )}
                <Button type="button" onClick={scrollToHowItWorks} size="lg" variant="ghost" className="group h-12 rounded-full px-5 text-sm text-muted-foreground hover:bg-white/[0.04] hover:text-foreground">
                  Ver como funciona
                  <ChevronDown className="ml-2 h-4 w-4 transition-transform group-hover:translate-y-0.5" aria-hidden />
                </Button>
              </div>

              <div className="mt-10 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
                {['Uso manual ou por agentes', 'Aprovação humana no que importa', 'Sem planilhas espalhadas'].map((item) => (
                  <span key={item} className="flex items-center gap-2">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full border border-success/30 bg-success/12">
                      <Check className="h-2.5 w-2.5 text-success-foreground" aria-hidden />
                    </span>
                    {item}
                  </span>
                ))}
              </div>
            </div>

            <div className="relative lg:pl-2">
              <AppPreview />
            </div>
          </div>
        </section>

        <section className="border-y border-white/[0.06] bg-white/[0.018] px-4 py-7 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 md:flex-row">
            <p className="text-center text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground md:text-left">
              Um sistema para transformar intenção em prática
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-7 gap-y-3 text-sm font-medium text-foreground/75">
              <span className="flex items-center gap-2"><Mic className="h-4 w-4 text-primary" /> Fale ou conecte</span>
              <MoveRight className="hidden h-4 w-4 text-white/15 sm:block" aria-hidden />
              <span className="flex items-center gap-2"><BrainCircuit className="h-4 w-4 text-ai-foreground" /> Organize</span>
              <MoveRight className="hidden h-4 w-4 text-white/15 sm:block" aria-hidden />
              <span className="flex items-center gap-2"><Zap className="h-4 w-4 text-success-foreground" /> Execute</span>
            </div>
          </div>
        </section>

        <section id="como-funciona" className="scroll-mt-24 px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-3xl text-center">
              <SectionLabel tone="ai">Como funciona</SectionLabel>
              <h2 className="praxis-title text-4xl font-bold sm:text-5xl lg:text-6xl">Menos interface. Mais movimento.</h2>
              <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                O Praxis encurta a distância entre pensar em fazer e realmente começar, seja na sua mão ou com seus agentes.
              </p>
            </div>

            <div className="mt-16 grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-5">
              {flowSteps.map((step) => {
                const Icon = step.icon;
                return (
                  <article
                    key={step.number}
                    className="landing-lift group relative overflow-hidden rounded-3xl border border-white/[0.07] bg-card p-6 hover:border-white/[0.12] hover:bg-surface-elevated/70 sm:p-7"
                  >
                    <div className="mb-8 flex items-center justify-between gap-4">
                      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${step.shell}`}>
                        <Icon className={`h-5 w-5 ${step.accent}`} aria-hidden />
                      </div>
                      <span className="text-[10px] font-medium tabular-nums text-muted-foreground/55">{step.number}</span>
                    </div>
                    <h3 className="praxis-title text-2xl font-semibold">{step.title}</h3>
                    <p className="mt-3 text-sm leading-7 text-muted-foreground">{step.description}</p>
                  </article>
                );
              })}
            </div>

            <div className="praxis-ai-panel relative mt-10 overflow-hidden rounded-[2rem] px-5 py-12 sm:px-10 sm:py-16 lg:px-14">
              <div className="landing-grid absolute inset-0 opacity-20" />
              <div className="relative grid items-center gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
                <div className="text-center lg:text-left">
                  <p className="text-xs font-medium uppercase tracking-[0.16em] text-ai-foreground">Input primário: você</p>
                  <h3 className="praxis-title mt-4 text-3xl font-bold sm:text-4xl">Fale como quem manda um áudio para um amigo.</h3>
                  <p className="mt-5 text-sm leading-7 text-muted-foreground sm:text-base">
                    “Hoje eu preciso revisar o orçamento, responder os clientes, estudar 40 minutos e treinar às 19h.” A praxIA entende a bagunça e devolve clareza.
                  </p>
                </div>
                <WhenNearViewport placeholder={<VoiceDemoPlaceholder />}>
                  <PraxisVoiceFlowDemo />
                </WhenNearViewport>
              </div>
            </div>
          </div>
        </section>

        <section id="recursos" className="landing-defer [contain-intrinsic-size:auto_2620px] md:[contain-intrinsic-size:auto_1600px] lg:[contain-intrinsic-size:auto_1220px] scroll-mt-24 border-y border-white/[0.06] bg-white/[0.016] px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="grid items-end gap-8 lg:grid-cols-[0.9fr_1.1fr]">
              <div>
                <SectionLabel>Um sistema só</SectionLabel>
                <h2 className="praxis-title max-w-2xl text-4xl font-bold sm:text-5xl lg:text-6xl">Sua vida inteira não precisa morar em seis aplicativos.</h2>
              </div>
              <p className="max-w-2xl text-base leading-8 text-muted-foreground lg:justify-self-end lg:text-lg">
                Tarefas, foco, hábitos, finanças, metas e revisão compartilham o mesmo contexto. Menos troca de ferramenta. Menos recomeço. Mais continuidade.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {featureCards.map((feature) => {
                const Icon = feature.icon;
                return (
                  <article
                    key={feature.eyebrow}
                    className={`landing-lift card-domain ${feature.accent} group rounded-3xl border border-white/[0.065] bg-card/75 p-6 hover:border-white/[0.12] hover:bg-card sm:p-7`}
                  >
                    <div className="mb-10 flex items-center justify-between">
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.04]">
                        <Icon className="h-5 w-5 text-domain" aria-hidden />
                      </div>
                      <ArrowRight className="h-4 w-4 -translate-x-1 text-muted-foreground/30 opacity-0 transition-[opacity,transform] duration-200 ease-out group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
                    </div>
                    <p className="text-xs font-medium text-domain">{feature.eyebrow}</p>
                    <h3 className="praxis-title mt-3 text-2xl font-semibold leading-tight">{feature.title}</h3>
                    <p className="mt-4 text-sm leading-7 text-muted-foreground">{feature.description}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="filosofia" className="landing-defer [contain-intrinsic-size:auto_1250px] md:[contain-intrinsic-size:auto_965px] lg:[contain-intrinsic-size:auto_640px] scroll-mt-24 px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="grid items-center gap-14 lg:grid-cols-[0.85fr_1.15fr] lg:gap-20">
              <div>
                <SectionLabel>Por que Praxis</SectionLabel>
                <h2 className="praxis-title text-4xl font-bold sm:text-5xl lg:text-6xl">Porque saber o que fazer não é o mesmo que fazer.</h2>
                <p className="mt-6 max-w-xl text-base leading-8 text-muted-foreground sm:text-lg">
                  Praxis é ação consciente. O produto existe para uma coisa simples: reduzir o espaço entre a intenção e a prática.
                </p>
                <div className="mt-8 flex items-center gap-3 text-sm font-medium text-foreground/85">
                  <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl border border-primary/25 bg-card">
                    <img src="/praxis-logo-112.png?v=8" alt="" width={36} height={36} loading="lazy" decoding="async" className="h-[86%] w-[86%] object-contain" />
                  </span>
                  <span>Fale. Organize. Execute.</span>
                </div>
              </div>

              <div className="relative overflow-hidden rounded-[2rem] border border-white/[0.07] bg-card/70 p-6 sm:p-8 lg:p-10">
                <div className="pointer-events-none absolute right-0 top-0 h-72 w-72 bg-[radial-gradient(circle,hsl(var(--ai)/0.11),transparent_68%)]" />
                <div className="relative grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-white/[0.06] bg-background/50 p-5 sm:p-6">
                    <div className="mb-6 flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.07] bg-white/[0.035]">
                      <CalendarDays className="h-5 w-5 text-muted-foreground" aria-hidden />
                    </div>
                    <p className="text-xs font-medium text-muted-foreground">Antes</p>
                    <p className="praxis-title mt-2 text-xl font-semibold">Planejar para sentir que avançou.</p>
                    <ul className="mt-5 space-y-3 text-sm text-muted-foreground">
                      <li className="flex gap-2.5"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-white/25" /> Anotações espalhadas</li>
                      <li className="flex gap-2.5"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-white/25" /> Decidir a mesma coisa todo dia</li>
                      <li className="flex gap-2.5"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-white/25" /> Culpa por não manter o sistema</li>
                    </ul>
                  </div>

                  <div className="rounded-2xl border border-primary/20 bg-primary/[0.06] p-5 sm:p-6">
                    <div className="mb-6 flex h-10 w-10 items-center justify-center rounded-xl border border-primary/25 bg-primary/10">
                      <ShieldCheck className="h-5 w-5 text-primary" aria-hidden />
                    </div>
                    <p className="text-xs font-medium text-primary">Com Praxis</p>
                    <p className="praxis-title mt-2 text-xl font-semibold">Organizar para começar a executar.</p>
                    <ul className="mt-5 space-y-3 text-sm text-foreground/80">
                      <li className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success-foreground" /> Um lugar para o dia inteiro</li>
                      <li className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success-foreground" /> Agentes ajudam sem tirar seu controle</li>
                      <li className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success-foreground" /> Revisão curta e honesta</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-defer [contain-intrinsic-size:auto_590px] lg:[contain-intrinsic-size:auto_626px] px-4 pb-24 sm:px-6 sm:pb-32 lg:px-8">
          <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[2.25rem] border border-primary/20 bg-[linear-gradient(135deg,hsl(var(--primary)/0.09),hsl(var(--card))_48%,hsl(var(--ai)/0.10))] px-6 py-16 text-center sm:px-10 sm:py-20 lg:px-16 lg:py-24">
            <div className="landing-grid absolute inset-0 opacity-20" />
            <div className="pointer-events-none absolute left-1/2 top-0 h-[360px] w-[600px] -translate-x-1/2 bg-[radial-gradient(circle,hsl(var(--primary)/0.12),transparent_66%)] blur-2xl" />
            <div className="relative mx-auto max-w-3xl">
              <div className="mx-auto mb-7 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10">
                <Leaf className="h-6 w-6 text-primary" aria-hidden />
              </div>
              <h2 className="praxis-title text-4xl font-bold sm:text-5xl lg:text-6xl">Menos plano. Mais prática.</h2>
              <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">
                Abra o Praxis, organize o que está na cabeça e comece pelo próximo passo que realmente importa.
              </p>
              {isAuthenticated ? (
                <Button asChild size="lg" className="group mt-9 h-12 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.2)] hover:bg-primary/90">
                  <Link to="/">
                    Abrir o app
                    <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                </Button>
              ) : (
                <Button asChild size="lg" className="group mt-9 h-12 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-[0_14px_45px_hsl(var(--primary)/0.2)] hover:bg-primary/90">
                  <Link to="/entrar">
                    Entrar no Praxis
                    <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.06] px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 text-center sm:flex-row sm:text-left">
          <PraxisBrand />
          <p className="text-xs text-muted-foreground">Fale. Organize. Execute. · Praxis {new Date().getFullYear()}</p>
        </div>
      </footer>
    </div>
  );
}
