import React, { useRef, useState } from 'react';
import { APP_INSIDE_TABS, nextTabIndex, screenAltText } from './demoHelpers';

const ACTIVE_TAB_CLASS = {
  gold: 'border-primary/50 bg-primary/15 text-primary lg:border-primary/40 lg:bg-primary/[0.09] lg:text-foreground',
  success: 'border-success/50 bg-success/15 text-success-foreground lg:border-success/40 lg:bg-success/[0.09] lg:text-foreground',
  warning: 'border-warning/50 bg-warning/15 text-warning-foreground lg:border-warning/40 lg:bg-warning/[0.09] lg:text-foreground',
  info: 'border-info/50 bg-info/15 text-info-foreground lg:border-info/40 lg:bg-info/[0.09] lg:text-foreground',
  ai: 'border-ai/55 bg-ai/18 text-ai-foreground lg:border-ai/45 lg:bg-ai/[0.12] lg:text-foreground',
};

export default function AppInsideShowcase() {
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef(null);
  const tabRefs = useRef([]);
  const activeTab = APP_INSIDE_TABS[activeIndex];

  // Rola somente o conteiner horizontal de fichas no celular: nunca chama scrollIntoView.
  const scrollStripToTab = (index) => {
    const list = listRef.current;
    const btn = tabRefs.current[index];
    if (!list || !btn) return;
    if (list.scrollWidth <= list.clientWidth + 1) return;
    const listRect = list.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const targetLeft = list.scrollLeft + (btnRect.left - listRect.left) - (listRect.width - btnRect.width) / 2;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    list.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: reduced ? 'auto' : 'smooth',
    });
  };

  const selectTab = (index, moveFocus = false) => {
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

  return (
    <div className="mt-12 grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,390px)_minmax(0,1fr)] lg:gap-10">
      <div
        ref={listRef}
        role="tablist"
        aria-label="Telas do Praxis"
        onKeyDown={handleKeyDown}
        className="landing-tabs-strip praxis-scroll-x flex flex-row gap-2 pb-1 pr-6 lg:flex-col lg:gap-2.5 lg:overflow-visible lg:pb-0 lg:pr-0"
      >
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
              className={`min-h-11 shrink-0 rounded-full border px-4 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-full lg:rounded-2xl lg:px-5 lg:py-4 ${
                isActive
                  ? activeClasses
                  : 'border-white/[0.08] bg-card/70 text-muted-foreground hover:border-white/[0.15] hover:text-foreground'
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
        className="min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-3xl"
      >
        <div className="mb-5 lg:hidden">
          <h3 className="praxis-title text-2xl font-bold leading-snug text-foreground">
            {activeTab.title}
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {activeTab.description}
          </p>
        </div>

        <div
          key={activeTab.slug}
          className="landing-panel-enter mx-auto max-w-[300px] lg:max-w-none"
        >
          <div className="landing-phone-frame p-2 lg:rounded-[1.5rem] lg:border-white/[0.1] lg:bg-card/95 lg:p-0">
            <div className="hidden items-center justify-between border-b border-white/[0.06] bg-background/70 px-4 py-2.5 lg:flex">
              <div className="flex items-center gap-1.5" aria-hidden>
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              </div>
              <span className="text-xs font-medium text-muted-foreground">
                Praxis · {activeTab.label}
              </span>
              <span className="w-10" aria-hidden />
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
  );
}
