import React, { useEffect, useRef } from 'react';
import { BUSINESS_TABS } from '@/lib/business';
import { cn } from '@/lib/utils';

export const BUSINESS_PANEL_ID = 'negocios-painel';
export const businessTabId = (id) => `negocios-aba-${id}`;

/**
 * As cinco áreas de Negócios. Mesmo desenho das abas de Finanças: presa no topo ao rolar,
 * setas, Home e End trocam de aba. No celular estreito a fileira rola por dentro, nunca a página.
 */
export default function BusinessTabs({ tab, onChange }) {
  const refs = useRef({});

  // A aba escolhida fica à vista quando a fileira rola por dentro (360 px).
  useEffect(() => {
    refs.current[tab]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  function onKeyDown(event) {
    const index = BUSINESS_TABS.findIndex((item) => item.id === tab);
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % BUSINESS_TABS.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + BUSINESS_TABS.length) % BUSINESS_TABS.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = BUSINESS_TABS.length - 1;
    if (next == null) return;
    event.preventDefault();
    const target = BUSINESS_TABS[next].id;
    onChange(target);
    refs.current[target]?.focus();
  }

  return (
    <div className="sticky top-0 z-30 -mx-1 bg-background/95 px-1 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div
        role="tablist"
        aria-label="Áreas de Negócios"
        onKeyDown={onKeyDown}
        className="flex w-full items-center gap-1 overflow-x-auto overscroll-x-contain rounded-full border border-white/10 bg-white/[0.03] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {BUSINESS_TABS.map((item) => {
          const selected = tab === item.id;
          return (
            <button
              key={item.id}
              ref={(node) => {
                refs.current[item.id] = node;
              }}
              type="button"
              role="tab"
              id={businessTabId(item.id)}
              aria-selected={selected}
              aria-controls={BUSINESS_PANEL_ID}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(item.id)}
              className={cn(
                'praxis-touch-target flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition-colors sm:flex-auto sm:px-4 sm:text-sm',
                selected
                  ? 'bg-primary/15 text-primary ring-1 ring-inset ring-primary/40'
                  : 'text-muted-foreground hover:bg-white/[0.06] hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
