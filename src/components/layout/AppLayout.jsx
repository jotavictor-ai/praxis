import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { MotionConfig } from 'framer-motion';
import Sidebar from './Sidebar';
import MobileBottomNav from './MobileBottomNav';
import { DuplicateChoiceProvider } from '@/components/shared/DuplicateChoice';
import GlobalSearch from './GlobalSearch';
import MobileTopBar from './MobileTopBar';
import { titleForPath } from './MobileTopBar';
import DayStreakPill from './DayStreakPill';
import { RouteSkeleton } from './PageSkeletons';
import ParticleBackground from '@/components/shared/ParticleBackground';
import PraxisLevelUpListener from '@/components/gamification/PraxisLevelUpListener';
import OfflineBanner from '@/components/shared/OfflineBanner';
import DemoBanner from '@/components/shared/DemoBanner';
import WhatsNewDialog from '@/components/shared/WhatsNewDialog';
import PendingIntentPrompt from '@/components/shared/PendingIntentPrompt';
import PraxiaMascot from '@/components/praxia/PraxiaMascot';
import PraxiaDrawer from '@/components/praxia/PraxiaDrawer';
import PraxiaFab from '@/components/praxia/PraxiaFab';
import VoiceCaptureButton from '@/components/shared/VoiceCaptureButton';
import { usePraxiaAccess } from '@/hooks/usePraxiaAccess';
import { shouldShowPraxiaFab } from '@/lib/praxiaPresence';
import { motionCssVars, tweenFast } from '@/lib/motion';
import { mobileNavItems, primaryNavItems } from '@/lib/praxisNav';
import { prefetchWhenIdle } from '@/lib/routePrefetch';

// Porta de entrada: cada peça baixa só para quem precisa dela.
const OnboardingGate = React.lazy(() => import('@/components/onboarding/OnboardingGate'));
const DemoTour = React.lazy(() => import('@/components/tour/DemoTour'));

const IDLE_PREFETCH = [...new Set([...mobileNavItems, ...primaryNavItems].map((item) => item.path))];

export default function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [praxiaOpen, setPraxiaOpen] = useState(false);
  const [praxiaMascotState, setPraxiaMascotState] = useState('parado');
  const praxiaFabRef = useRef(null);
  const desktopSearchRef = useRef(null);
  const mobileSearchRef = useRef(null);
  const mobileMenuRef = useRef(null);
  const location = useLocation();
  const { user, isAuthenticated } = useAuth();
  const praxiaAccess = usePraxiaAccess();
  const isLogin = location.pathname === '/login';
  const isPraxiaPage = location.pathname === '/praxis-ia';
  const onboardingPending = user?.onboarding?.status === 'pending';
  const isDemo = Boolean(user?.is_demo);
  const showPraxiaFab = shouldShowPraxiaFab({
    pathname: location.pathname,
    isAuthenticated,
    user,
    enabledModules: praxiaAccess.enabledModules,
    onboardingPending,
  });
  const today = useFortalezaToday();
  const streakQuery = useQuery({ queryKey: ['dayStreak', today], queryFn: praxisApi.insights.dayStreak, staleTime: 60_000 });

  useEffect(() => {
    document.title = 'Praxis';
  }, [location.pathname]);

  useEffect(() => {
    setSidebarOpen(false);
    setPraxiaOpen(false);
  }, [location.pathname]);

  useEffect(() => prefetchWhenIdle(IDLE_PREFETCH), []);

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    let lastFocused = document.activeElement;
    const rememberFocus = (event) => { lastFocused = event.target; };
    const moveFocus = (event) => {
      const focused = document.activeElement === document.body ? lastFocused : document.activeElement;
      if (event.matches) {
        const inIsland = document.querySelector('nav[aria-label="Navegação principal"]')?.contains(focused);
        if (focused === mobileSearchRef.current || focused === mobileMenuRef.current || inIsland) {
          desktopSearchRef.current?.focus({ preventScroll: true });
        }
      } else if (focused === desktopSearchRef.current) {
        mobileSearchRef.current?.focus({ preventScroll: true });
      } else if (document.getElementById('praxis-menu')?.contains(focused)) {
        mobileMenuRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('focusin', rememberFocus);
    media.addEventListener('change', moveFocus);
    return () => {
      document.removeEventListener('focusin', rememberFocus);
      media.removeEventListener('change', moveFocus);
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user" transition={tweenFast}>
      <DuplicateChoiceProvider>
      <div className="praxis-app min-h-screen bg-background relative" style={motionCssVars}>
        <PraxisLevelUpListener />
        <ParticleBackground />
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        <div className="lg:pl-72 relative z-10">
          {!isLogin ? (
            <MobileTopBar
              onSearch={() => setSearchOpen(true)}
              menuOpen={sidebarOpen}
              onOpenMenu={() => setSidebarOpen(true)}
              streakQuery={streakQuery}
              menuRef={mobileMenuRef}
              searchRef={mobileSearchRef}
            />
          ) : null}
          {!isLogin ? (
            <header className="sticky top-0 z-30 hidden h-16 border-b border-border/90 bg-background/88 backdrop-blur-xl lg:block">
              <div className="mx-auto flex h-full max-w-[1480px] items-center justify-between gap-6 px-6">
                <p className="min-w-0 truncate text-sm text-muted-foreground">
                  Praxis <span aria-hidden className="mx-2 text-border">/</span>
                  <span className="font-semibold text-foreground">{titleForPath(location.pathname)}</span>
                </p>
                <div className="flex shrink-0 items-center gap-2.5">
                  {praxiaAccess.allowed ? (
                    <button
                      type="button"
                      onClick={() => setPraxiaOpen(true)}
                      aria-label="Atalho da PraxIA no topo"
                      className="praxis-interactive flex h-11 items-center gap-2 rounded-full border border-ai/30 bg-ai/10 pl-2 pr-3.5 text-sm font-medium text-ai-foreground transition-[border-color,background-color,box-shadow] duration-200 hover:border-ai/50 hover:bg-ai/18 motion-reduce:transition-none"
                    >
                      <PraxiaMascot estado={praxiaMascotState} tamanho={24} decorative />
                      <span>PraxIA</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    ref={desktopSearchRef}
                    aria-label="Buscar na Praxis, Ctrl K"
                    aria-keyshortcuts="Control+K Meta+K"
                    className="flex h-11 min-w-60 items-center gap-3 rounded-xl border border-border bg-card px-3.5 text-sm text-muted-foreground transition-[border-color,background-color,color] duration-200 hover:border-ai/40 hover:bg-secondary hover:text-foreground motion-reduce:transition-none"
                  >
                    <Search className="size-4 shrink-0" aria-hidden />
                    <span className="flex-1 text-left">Buscar na Praxis</span>
                    <kbd className="rounded-md border border-border bg-background px-1.5 py-1 text-[11px] font-medium text-muted-foreground">Ctrl K</kbd>
                  </button>
                  <DayStreakPill query={streakQuery} />
                </div>
              </div>
            </header>
          ) : null}
          <main
            className={
              isLogin
                ? 'p-4 max-w-[1480px] mx-auto'
                : isPraxiaPage
                  ? 'mx-auto max-w-[1480px] p-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:p-5 md:pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:p-6 lg:pb-10'
                  : 'mx-auto max-w-[1480px] p-4 pb-[calc(9.5rem+env(safe-area-inset-bottom))] md:p-5 md:pb-[calc(9.5rem+env(safe-area-inset-bottom))] lg:p-6 lg:pb-24'
            }
          >
            {!isLogin ? <DemoBanner user={user} /> : null}
            {!isLogin ? <OfflineBanner /> : null}
            <div key={location.pathname} className="praxis-route-fade">
              <Suspense fallback={<RouteSkeleton pathname={location.pathname} />}>
                <Outlet context={{ streakQuery, today, openPraxia: () => setPraxiaOpen(true) }} />
              </Suspense>
            </div>
          </main>
        </div>

        {!isLogin ? <MobileBottomNav /> : null}
        {!isLogin && !onboardingPending && !isPraxiaPage ? <VoiceCaptureButton /> : null}
        {showPraxiaFab ? (
          <PraxiaFab
            estado={praxiaMascotState}
            open={praxiaOpen}
            onClick={() => setPraxiaOpen(true)}
            buttonRef={praxiaFabRef}
          />
        ) : null}
        <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
        <PraxiaDrawer
          open={praxiaOpen}
          onClose={() => setPraxiaOpen(false)}
          onMascotStateChange={setPraxiaMascotState}
          openerRef={praxiaFabRef}
        />
        {/* Conta nova (onboarding) e demonstração (tour) não recebem o aviso de primeira visita por cima. */}
        {!onboardingPending && !isDemo ? <WhatsNewDialog /> : null}
        {onboardingPending ? (
          <Suspense fallback={null}>
            <OnboardingGate />
          </Suspense>
        ) : null}
        {isDemo && !onboardingPending ? (
          <Suspense fallback={null}>
            <DemoTour />
          </Suspense>
        ) : null}
        <PendingIntentPrompt />
      </div>
      </DuplicateChoiceProvider>
    </MotionConfig>
  );
}
