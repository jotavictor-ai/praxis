import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, X } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { isDemoUser } from '@/lib/demoUser';
import { Button } from '@/components/ui/button';
import { tweenFast } from '@/lib/motion';
import {
  TOUR_END,
  TOUR_MOBILE_CARD_FALLBACK_OFFSET,
  TOUR_MOBILE_CARD_MARGIN,
  TOUR_MOBILE_HEADER_MARGIN,
  TOUR_OPEN_EVENT,
  TOUR_STEPS,
  TOUR_TARGET_TIMEOUT_MS,
  completeTour,
  computeSpotlightBox,
  computeTourScrollTarget,
  getTourStep,
  isLastTourStep,
  isRectOutsideViewport,
  loadTourState,
  nextTourStep,
  prevTourStep,
  reopenTourForAccount,
  saveTourState,
  shouldAutoOpenTour,
  tourAccountId,
} from '@/lib/tour';

const MANUAL_SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

function measureFixedHeaderBottom() {
  let maxBottom = 0;
  for (const el of document.querySelectorAll('header')) {
    if (el.closest('main')) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (style.position !== 'sticky' && style.position !== 'fixed') continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.top <= 8 && rect.bottom > maxBottom) {
      maxBottom = rect.bottom;
    }
  }
  return maxBottom;
}

function measureMobileFreeArea(cardRootEl, viewportHeight) {
  const headerBottom = measureFixedHeaderBottom();
  const cardRect = cardRootEl?.getBoundingClientRect() || null;
  const hasRealCard = Boolean(cardRect && cardRect.height > 0);
  const cardTop = hasRealCard
    ? cardRect.top
    : Math.max(headerBottom, viewportHeight - TOUR_MOBILE_CARD_FALLBACK_OFFSET);
  return {
    freeArea: {
      top: headerBottom + TOUR_MOBILE_HEADER_MARGIN,
      bottom: cardTop - TOUR_MOBILE_CARD_MARGIN,
    },
    hasRealCard,
  };
}

/**
 * Tour de 1 minuto para contas de demonstração.
 * Cartão flutuante não-modal: nunca prende o foco, não bloqueia toques fora e não trava se um alvo faltar.
 */
export default function DemoTour() {
  const { user } = useAuth();
  const isDemo = isDemoUser(user);
  const accountId = tourAccountId(user);
  const navigate = useNavigate();
  const location = useLocation();
  const titleId = useId();
  const rawMaskId = useId();
  const maskId = `tour-mask-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const cardRootRef = useRef(null);

  const [tourState, setTourState] = useState(() => loadTourState(accountId));
  const [open, setOpen] = useState(() => isDemo && shouldAutoOpenTour(loadTourState(accountId)));
  const [spotlight, setSpotlight] = useState(null);

  // Recarrega o progresso quando a conta muda.
  useEffect(() => {
    if (!isDemo) {
      setOpen(false);
      setSpotlight(null);
      return;
    }
    const loaded = loadTourState(accountId);
    setTourState(loaded);
    setOpen(shouldAutoOpenTour(loaded));
  }, [isDemo, accountId]);

  // Evento de janela "praxis:tour-open" (botão Ver o tour na faixa da demo) reabre do passo 1.
  useEffect(() => {
    if (!isDemo) return undefined;
    const handleReopen = () => {
      const reopened = reopenTourForAccount(accountId);
      setTourState(reopened);
      setOpen(true);
      const firstRoute = TOUR_STEPS[0]?.route || '/';
      if (location.pathname !== firstRoute) {
        navigate(firstRoute);
      }
    };
    window.addEventListener(TOUR_OPEN_EVENT, handleReopen);
    return () => window.removeEventListener(TOUR_OPEN_EVENT, handleReopen);
  }, [isDemo, accountId, location.pathname, navigate]);

  const currentStep = !tourState.showEnd ? getTourStep(tourState.step) : null;
  const isLast = isLastTourStep(tourState.step);

  const handleClose = useCallback(() => {
    setTourState((prev) => {
      const closed = completeTour(prev);
      saveTourState(accountId, closed);
      return closed;
    });
    setOpen(false);
    setSpotlight(null);
  }, [accountId]);

  const handlePrev = useCallback(() => {
    const prev = prevTourStep(tourState);
    saveTourState(accountId, prev);
    setTourState(prev);
    const targetStep = getTourStep(prev.step);
    if (targetStep && location.pathname !== targetStep.route) {
      navigate(targetStep.route);
    }
  }, [accountId, location.pathname, navigate, tourState]);

  const handleNext = useCallback(() => {
    const next = nextTourStep(tourState);
    saveTourState(accountId, next);
    setTourState(next);
    if (!next.showEnd) {
      const targetStep = getTourStep(next.step);
      if (targetStep && location.pathname !== targetStep.route) {
        navigate(targetStep.route);
      }
    } else {
      setSpotlight(null);
    }
  }, [accountId, location.pathname, navigate, tourState]);

  const handleRequestInvite = useCallback(() => {
    const closed = completeTour(tourState);
    saveTourState(accountId, closed);
    setTourState(closed);
    setOpen(false);
    setSpotlight(null);
    navigate(TOUR_END.ctaRoute);
  }, [accountId, navigate, tourState]);

  // Esc fecha o tour sem interferir em diálogos modais abertos por cima.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"][aria-modal="true"]')) return;
      handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose]);

  // Observa o elemento data-tour do passo atual, acompanha rolagem/redimensionamento e respeita o limite de 3 s.
  useEffect(() => {
    if (!open || !isDemo || tourState.showEnd || !currentStep?.target) {
      setSpotlight(null);
      return undefined;
    }

    const selector = `[data-tour="${currentStep.target}"]`;
    let cancelled = false;
    let timedOut = false;
    let desktopScrolledOnce = false;
    let userInteracted = false;
    let lastMobileLayout = null;
    let fallbackRetries = 0;
    let currentEl = null;
    let observedCard = null;
    let rafId = null;
    let timeoutId = null;
    let resizeObserver = null;
    let mutationObserver = null;

    setSpotlight(null);

    const scheduleMeasure = () => {
      if (cancelled || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measure();
      });
    };

    const detachTarget = () => {
      if (!currentEl) return;
      resizeObserver?.unobserve(currentEl);
      currentEl.removeEventListener('animationend', scheduleMeasure);
      currentEl = null;
    };

    const attachTarget = (el) => {
      if (el === currentEl) return;
      detachTarget();
      currentEl = el;
      resizeObserver?.observe(currentEl);
      currentEl.addEventListener('animationend', scheduleMeasure);
    };

    const syncObservedCard = () => {
      const nextCard = cardRootRef.current;
      if (nextCard === observedCard) return;
      if (observedCard) resizeObserver?.unobserve(observedCard);
      observedCard = nextCard;
      if (observedCard) resizeObserver?.observe(observedCard);
    };

    function measure() {
      if (cancelled) return;
      syncObservedCard();
      if (!currentEl || !currentEl.isConnected) {
        const refound = document.querySelector(selector);
        if (!refound) {
          detachTarget();
          setSpotlight(null);
          return;
        }
        attachTarget(refound);
      }

      const rect = currentEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }

      const isDesktop = window.innerWidth >= 1024;
      if (isDesktop) {
        if (!desktopScrolledOnce) {
          desktopScrolledOnce = true;
          const outside = isRectOutsideViewport(rect, window.innerHeight, {
            topOffset: 76,
            bottomOffset: 24,
          });
          if (outside) {
            const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
            const block = rect.height > window.innerHeight * 0.55 ? 'start' : 'center';
            currentEl.scrollIntoView({
              behavior: reduceMotion ? 'auto' : 'smooth',
              block,
              inline: 'nearest',
            });
          }
        }
      } else if (!userInteracted) {
        const { freeArea, hasRealCard } = measureMobileFreeArea(cardRootRef.current, window.innerHeight);
        const docTop = Math.round(rect.top + window.scrollY);
        const height = Math.round(rect.height);
        const freeTop = Math.round(freeArea.top);
        const freeBottom = Math.round(freeArea.bottom);
        const layoutChanged = !lastMobileLayout
          || (!lastMobileLayout.hasRealCard && hasRealCard)
          || Math.abs(lastMobileLayout.docTop - docTop) > 2
          || Math.abs(lastMobileLayout.height - height) > 2
          || Math.abs(lastMobileLayout.freeTop - freeTop) > 2
          || Math.abs(lastMobileLayout.freeBottom - freeBottom) > 2;

        if (layoutChanged) {
          lastMobileLayout = { docTop, height, freeTop, freeBottom, hasRealCard };
          const targetScrollY = computeTourScrollTarget(rect, window.scrollY, freeArea);
          if (targetScrollY !== null) {
            const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
            window.scrollTo({
              top: targetScrollY,
              behavior: reduceMotion ? 'auto' : 'smooth',
            });
          }
        }
        if (!hasRealCard && fallbackRetries < 8) {
          fallbackRetries += 1;
          scheduleMeasure();
        }
      }

      const box = computeSpotlightBox(rect, window.innerWidth, window.innerHeight, 6);
      setSpotlight((prev) =>
        prev
        && prev.x === box.x
        && prev.y === box.y
        && prev.width === box.width
        && prev.height === box.height
          ? prev
          : box,
      );
    }

    const tryAcquire = () => {
      if (cancelled || timedOut) return;
      const found = document.querySelector(selector);
      if (!found) return;
      attachTarget(found);
      scheduleMeasure();
    };

    const markUserInteracted = (event) => {
      if (cardRootRef.current?.contains(event.target)) return;
      userInteracted = true;
    };

    const markUserScrollKey = (event) => {
      if (!MANUAL_SCROLL_KEYS.has(event.key)) return;
      if (cardRootRef.current?.contains(event.target)) return;
      userInteracted = true;
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => scheduleMeasure());
    }
    syncObservedCard();

    const observeRoot = document.querySelector('main') || document.body;
    if (observeRoot && typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        if (!currentEl || !currentEl.isConnected) {
          tryAcquire();
        } else {
          scheduleMeasure();
        }
      });
      mutationObserver.observe(observeRoot, { childList: true, subtree: true });
    }

    timeoutId = window.setTimeout(() => {
      timeoutId = null;
      if (!currentEl || !currentEl.isConnected) {
        timedOut = true;
        mutationObserver?.disconnect();
        setSpotlight(null);
      }
    }, TOUR_TARGET_TIMEOUT_MS);

    window.addEventListener('scroll', scheduleMeasure, { capture: true, passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    window.addEventListener('wheel', markUserInteracted, { passive: true });
    window.addEventListener('touchmove', markUserInteracted, { passive: true });
    window.addEventListener('keydown', markUserScrollKey, { passive: true });
    tryAcquire();

    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      detachTarget();
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('scroll', scheduleMeasure, { capture: true });
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('wheel', markUserInteracted);
      window.removeEventListener('touchmove', markUserInteracted);
      window.removeEventListener('keydown', markUserScrollKey);
    };
  }, [open, isDemo, tourState.showEnd, tourState.step, currentStep?.target, location.pathname]);

  if (!isDemo || !open) return null;

  const progress = tourState.showEnd ? 1 : tourState.step / TOUR_STEPS.length;

  return (
    <>
      {spotlight && currentStep ? (
        <div
          aria-hidden="true"
          data-testid="tour-spotlight"
          data-tour-target={currentStep.target}
          className="pointer-events-none fixed inset-0 z-[35] overflow-hidden"
        >
          <svg className="h-full w-full" width="100%" height="100%">
            <defs>
              <mask id={maskId}>
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                <rect
                  x={spotlight.x}
                  y={spotlight.y}
                  width={spotlight.width}
                  height={spotlight.height}
                  rx={spotlight.radius}
                  ry={spotlight.radius}
                  fill="black"
                />
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill="hsl(240 10% 4% / 0.42)"
              mask={`url(#${maskId})`}
            />
          </svg>
          <div
            data-testid="tour-spotlight-ring"
            className="pointer-events-none fixed left-0 top-0 rounded-[18px] border-2 border-primary/85 shadow-[0_0_0_4px_hsl(var(--primary)/0.16),0_0_24px_-4px_hsl(var(--primary)/0.38)]"
            style={{
              transform: `translate3d(${spotlight.x}px, ${spotlight.y}px, 0)`,
              width: `${spotlight.width}px`,
              height: `${spotlight.height}px`,
            }}
          />
        </div>
      ) : null}

      <div
        ref={cardRootRef}
        data-testid="demo-tour-root"
        className="pointer-events-none fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[45] mx-auto max-w-md lg:inset-x-auto lg:bottom-6 lg:right-6 lg:mx-0 lg:w-[23rem] lg:max-w-[calc(100vw-3rem)]"
      >
        <motion.section
          key={tourState.showEnd ? 'end' : `step-${tourState.step}`}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          data-testid="demo-tour-card"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={tweenFast}
          className="pointer-events-auto praxis-elev-3 overflow-hidden rounded-2xl border border-primary/25 bg-card/95 text-card-foreground backdrop-blur-xl"
        >
          <div className="h-1 w-full bg-white/[0.06]" aria-hidden="true">
            <div
              className="h-full w-full origin-left bg-primary transition-transform duration-200 ease-out motion-reduce:transition-none"
              style={{ transform: `scaleX(${progress})` }}
            />
          </div>

          <div className="p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="pt-1 text-xs font-medium text-muted-foreground">
                <span>Tour de 1 minuto</span>
                {!tourState.showEnd ? (
                  <>
                    <span aria-hidden="true" className="mx-1.5 text-border">·</span>
                    <span className="tabular-nums text-primary">
                      {tourState.step} de {TOUR_STEPS.length}
                    </span>
                  </>
                ) : null}
              </p>
              <button
                type="button"
                aria-label="Fechar o tour"
                onClick={handleClose}
                className="-mr-2 -mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {tourState.showEnd ? (
              <>
                <h2 id={titleId} className="praxis-card-title mt-1 text-base leading-snug text-foreground sm:text-lg">
                  {TOUR_END.title}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
                  {TOUR_END.body}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    shape="pill"
                    className="flex-1 px-4 font-semibold sm:flex-none"
                    onClick={handleRequestInvite}
                  >
                    <span>{TOUR_END.ctaLabel}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    shape="pill"
                    className="flex-1 px-4 sm:flex-none"
                    onClick={handleClose}
                  >
                    {TOUR_END.dismissLabel}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h2 id={titleId} className="praxis-card-title mt-1 text-base leading-snug text-foreground sm:text-lg">
                  {currentStep?.title}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
                  {currentStep?.body}
                </p>
                <div className="mt-4 flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    shape="pill"
                    className="px-4 text-muted-foreground hover:text-foreground"
                    disabled={tourState.step <= 1}
                    onClick={handlePrev}
                  >
                    Voltar
                  </Button>
                  <Button
                    type="button"
                    shape="pill"
                    className="px-5 font-semibold"
                    onClick={handleNext}
                  >
                    {isLast ? 'Terminar' : 'Próximo'}
                  </Button>
                </div>
              </>
            )}
          </div>
        </motion.section>
      </div>
    </>
  );
}
