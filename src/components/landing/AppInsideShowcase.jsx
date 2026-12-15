import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APP_INSIDE_TABS,
  DEMO_SCREEN_STATS,
  nextTabIndex,
  screenAltText,
} from './demoHelpers';
import {
  useCountUp,
  useInViewOnce,
  useReducedMotionFlag,
} from './motionKit';

const ACTIVE_TAB_CLASS = {
  gold: 'border-primary/50 bg-primary/[.14] text-primary lg:border-primary/40 lg:bg-primary/[0.08] lg:text-foreground',
  success: 'border-success/50 bg-success/[.14] text-success-foreground lg:border-success/40 lg:bg-success/[0.08] lg:text-foreground',
  warning: 'border-warning/50 bg-warning/[.14] text-warning-foreground lg:border-warning/40 lg:bg-warning/[0.08] lg:text-foreground',
  info: 'border-info/50 bg-info/[.14] text-info-foreground lg:border-info/40 lg:bg-info/[0.08] lg:text-foreground',
  ai: 'border-ai/55 bg-ai/[.16] text-ai-foreground lg:border-ai/45 lg:bg-ai/[0.11] lg:text-foreground',
};

const INDICATOR_TONE = {
  gold: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  info: 'bg-info',
  ai: 'bg-ai',
};

const STAT_TONE_TEXT = {
  gold: 'text-primary',
  success: 'text-success-foreground',
  ai: 'text-ai-foreground',
};

function DemoStatTile({ stat, active, reduced }) {
  const counted = useCountUp(stat.value, { active, duration: 740, reduced });
  const toneClass = STAT_TONE_TEXT[stat.tone] || 'text-primary';

  return (
    <div
      data-testid={`demo-stat-${stat.id}`}
      className="landing-surface rounded-2xl p-4 sm:p-5"
    >
      <p className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
        {stat.source}
      </p>
      <p className="mt-2 font-display text-2xl font-bold leading-none tracking-[-0.03em] tabular-nums sm:text-3xl">
        <span className={toneClass} data-testid={`demo-stat-value-${stat.id}`}>
          {counted}
        </span>
        <span className="text-foreground/80">{stat.suffix}</span>
      </p>
      <p className="mt-1.5 text-xs leading-snug text-muted-foreground sm:text-sm">
        {stat.label}
      </p>
    </div>
  );
}

export default function AppInsideShowcase() {
  const reduced = useReducedMotionFlag();
  const [activeIndex, setActiveIndex] = useState(0);
  const [direction, setDirection] = useState('forward');
  const [indicator, setIndicator] = useState({ ready: false, vertical: false, x: 0, y: 0, sx: 0.4, sy: 1 });
  const listRef = useRef(null);
  const tabRefs = useRef([]);
  const showcaseRef = useRef(null);
  const statsInView = useInViewOnce(showcaseRef, {
    threshold: 0.05,
    rootMargin: '120px 0px 120px 0px',
    disabled: reduced,
  });
  const activeTab = APP_INSIDE_TABS[activeIndex];

  const updateIndicator = useCallback((index) => {
    const list = listRef.current;
    const btn = tabRefs.current[index];
    if (!list || !btn || typeof window === 'undefined') return;
    const isDesktop = window.matchMedia?.('(min-width: 1024px)').matches;
    if (isDesktop) {
      const h = Math.max(24, btn.offsetHeight - 24);
      setIndicator({
        ready: true,
        vertical: true,
        x: btn.offsetLeft,
        y: btn.offsetTop + 12,
        sx: 1,
        sy: h / 100,
      });
    } else {
      const w = Math.max(28, btn.offsetWidth - 24);
      setIndicator({
        ready: true,
        vertical: false,
        x: btn.offsetLeft + 12,
        y: btn.offsetTop + btn.offsetHeight - 3,
        sx: w / 100,
        sy: 1,
      });
    }
  }, []);

  useEffect(() => {
    updateIndicator(activeIndex);
    const list = listRef.current;
    if (!list || typeof window === 'undefined') return undefined;

    const handleResize = () => updateIndicator(activeIndex);
    window.addEventListener('resize', handleResize);
    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(handleResize);
      ro.observe(list);
    }
    return () => {
      window.removeEventListener('resize', handleResize);
      ro?.disconnect();
    };
  }, [activeIndex, updateIndicator]);

  // Rola somente o conteiner horizontal de fichas no celular: nunca chama scrollIntoView.
  const scrollStripToTab = (index) => {
    const list = listRef.current;
    const btn = tabRefs.current[index];
    if (!list || !btn) return;
    if (list.scrollWidth <= list.clientWidth + 1) return;
    const listRect = list.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const targetLeft = list.scrollLeft + (btnRect.left - listRect.left) - (listRect.width - btnRect.width) / 2;
    list.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: reduced ? 'auto' : 'smooth',
    });
  };

  const selectTab = (index, moveFocus = false) => {
    setDirection(index >= activeIndex ? 'forward' : 'backward');
    setActiveIndex(index);
    scrollStripToTab(index);
    if (moveFocus) {
      tabRefs.current[index]?.focus({ preventScroll: true });
    }
  };

  const handleKeyDown = (event) => {
    const next = nextTabIndex(activeIndex, event.key, APP_INSIDE_TABS.length);
    if (next === null) return;
    event.preventDefault();
    selectTab(next, true);
  };

  const indicatorTone = INDICATOR_TONE[activeTab.tone] || INDICATOR_TONE.gold;
  const indicatorStyle = indicator.vertical
    ? {
        width: '3px',
        height: '100px',
        opacity: indicator.ready ? 1 : 0,
        transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0) scaleY(${indicator.sy})`,
      }
    : {
        width: '100px',
        height: '3px',
        opacity: indicator.ready ? 1 : 0,
        transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0) scaleX(${indicator.sx})`,
      };

  return (
    <div ref={showcaseRef} className="mt-12 space-y-10">
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,390px)_minmax(0,1fr)] lg:gap-10">
        <div
          ref={listRef}
          role="tablist"
          aria-label="Telas do Praxis"
          onKeyDown={handleKeyDown}
          className="landing-tabs-strip praxis-scroll-x flex flex-row gap-2 pb-2 pr-6 lg:flex-col lg:gap-2.5 lg:overflow-visible lg:pb-0 lg:pr-0"
        >
          {/* Pilula / trilho ativo deslizante em transform puro */}
          <span
            aria-hidden
            data-testid="tab-gliding-pill"
            className={`landing-tab-pill-glide ${indicatorTone}`}
            style={indicatorStyle}
          />

          {APP_INSIDE_TABS.map((tab, index) => {
            const isActive = index === activeIndex;
            const activeClasses = ACTIVE_TAB_CLASS[tab.tone] || ACTIVE_TAB_CLASS.gold;

            return (
              <button
                key={tab.slug}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${tab.slug}`}
                aria-selected={isActive}
                aria-controls={`panel-${tab.slug}`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => selectTab(index, false)}
                className={`landing-pressable relative min-h-11 shrink-0 rounded-full border px-4 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-full lg:rounded-2xl lg:px-5 lg:py-4 ${
                  isActive
                    ? activeClasses
                    : 'border-white/[0.08] bg-card/75 text-muted-foreground hover:border-white/[0.15] hover:text-foreground'
                }`}
              >
                <span className="flex items-center justify-between gap-2 text-sm font-semibold lg:text-xs lg:uppercase lg:tracking-[0.12em]">
                  <span>{tab.label}</span>
                  {isActive ? (
                    <span
                      className={`hidden h-1.5 w-1.5 rounded-full lg:inline-block ${
                        tab.tone === 'ai' ? 'bg-ai' : 'bg-primary'
                      }`}
                      aria-hidden
                    />
                  ) : null}
                </span>
                <span className="mt-1.5 hidden text-base font-semibold leading-snug text-foreground lg:block">
                  {tab.title}
                </span>
                <span className="mt-1 hidden text-sm leading-relaxed text-muted-foreground lg:block">
                  {tab.description}
                </span>
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          id={`panel-${activeTab.slug}`}
          aria-labelledby={`tab-${activeTab.slug}`}
          tabIndex={0}
          style={{ overflowAnchor: 'none' }}
          className="min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-3xl"
        >
          <div
            key={`caption-${activeTab.slug}`}
            data-direction={direction}
            className="landing-panel-enter mb-5 min-h-[132px] lg:hidden"
          >
            <p className="font-mono text-[11px] font-medium text-primary">
              {activeTab.metric}
            </p>
            <h3 className="praxis-title mt-1 text-2xl font-bold leading-snug text-foreground">
              {activeTab.title}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {activeTab.description}
            </p>
          </div>

          <div
            key={activeTab.slug}
            data-direction={direction}
            data-testid="app-inside-panel"
            className="landing-panel-enter mx-auto max-w-[300px] lg:max-w-none"
          >
            <div className="landing-phone-frame relative p-2 lg:rounded-[1.5rem] lg:border-white/[0.11] lg:bg-card lg:p-0">
              <div className="hidden items-center justify-between border-b border-white/[0.06] bg-background/80 px-4 py-2.5 lg:flex">
                <div className="flex items-center gap-1.5" aria-hidden>
                  <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                  <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                  <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                </div>
                <span className="text-xs font-semibold text-foreground/90">
                  Praxis · {activeTab.label}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {activeTab.metric}
                </span>
              </div>

              <div className="overflow-hidden rounded-[1.5rem] bg-background lg:rounded-none">
                <picture>
                  <source
                    media="(min-width: 1024px)"
                    srcSet={`/landing/${activeTab.slug}-desktop-960.webp 1x, /landing/${activeTab.slug}-desktop-1920.webp 2x`}
                    width={960}
                    height={600}
                  />
                  <img
                    src={`/landing/${activeTab.slug}-mobile-390.webp`}
                    srcSet={`/landing/${activeTab.slug}-mobile-390.webp 1x, /landing/${activeTab.slug}-mobile-780.webp 2x`}
                    alt={screenAltText(activeTab)}
                    width={390}
                    height={844}
                    loading="lazy"
                    decoding="async"
                    className="block h-auto w-full"
                  />
                </picture>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Numeros que contam (exclusivamente os numeros reais da conta de exemplo das telas) */}
      <div className="pt-2">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Números da conta de exemplo acima
          </p>
          <p className="text-xs text-muted-foreground">
            Dados ilustrativos das telas reais.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {DEMO_SCREEN_STATS.map((stat) => (
            <DemoStatTile
              key={stat.id}
              stat={stat}
              active={statsInView}
              reduced={reduced}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
