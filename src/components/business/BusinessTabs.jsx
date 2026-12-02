import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BUSINESS_TABS } from '@/lib/business';
import { cn } from '@/lib/utils';

export const BUSINESS_PANEL_ID = 'negocios-painel';
export const businessTabId = (id) => `negocios-aba-${id}`;

// Largura do esmaecimento: a aba ativa fica fora dela quando é rolada para a vista.
const FADE = 28;

function fadeMask(left, right) {
  if (!left && !right) return undefined;
  const start = left ? `transparent 0, #000 ${FADE}px` : '#000 0';
  const end = right ? `#000 calc(100% - ${FADE}px), transparent 100%` : '#000 100%';
  const mask = `linear-gradient(to right, ${start}, ${end})`;
  return { WebkitMaskImage: mask, maskImage: mask };
}

/**
 * As cinco áreas de Negócios. Mesmo desenho das abas de Finanças: presa no topo ao rolar,
 * setas, Home e End trocam de aba. No celular estreito a fileira rola por dentro, nunca a página:
 * a borda do lado que ainda tem aba escondida esmaece, e a aba ativa entra na vista (link direto também).
 */
export default function BusinessTabs({ tab, onChange }) {
  const refs = useRef({});
  const listRef = useRef(null);
  const [fade, setFade] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const max = list.scrollWidth - list.clientWidth;
    const next = { left: list.scrollLeft > 1, right: max - list.scrollLeft > 1 };
    setFade((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  const revealActive = useCallback(() => {
    const list = listRef.current;
    const node = refs.current[tab];
    if (!list || !node || list.scrollWidth <= list.clientWidth) {
      measure();
      return;
    }
    const left = node.offsetLeft - FADE;
    const right = node.offsetLeft + node.offsetWidth + FADE;
    if (left < list.scrollLeft) list.scrollLeft = Math.max(0, left);
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
    measure();
  }, [tab, measure]);

  // Antes de pintar: quem chega por link direto já vê a aba ativa inteira.
  useLayoutEffect(() => {
    revealActive();
  }, [revealActive]);

  // Fonte carregada ou janela girada mudam as larguras: mede e mostra de novo.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    let alive = true;
    document.fonts?.ready?.then(() => {
      if (alive) revealActive();
    });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => revealActive()) : null;
    observer?.observe(list);
    return () => {
      alive = false;
      observer?.disconnect();
    };
  }, [revealActive]);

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
    refs.current[target]?.focus({ preventScroll: true });
  }

  return (
    <div className="sticky top-0 z-30 -mx-1 bg-background/95 px-1 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="rounded-full border border-white/10 bg-white/[0.03] p-1">
        <div
          ref={listRef}
          role="tablist"
          aria-label="Áreas de Negócios"
          onKeyDown={onKeyDown}
          onScroll={measure}
          data-fade-left={fade.left ? 'true' : 'false'}
          data-fade-right={fade.right ? 'true' : 'false'}
          style={fadeMask(fade.left, fade.right)}
          className="relative flex w-full items-center gap-1 overflow-x-auto overscroll-x-contain rounded-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
    </div>
  );
}
