import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

// Largura do esmaecimento: a aba ativa fica fora dela quando é rolada para a vista.
const FADE = 28;

function fadeMask(left, right) {
  if (!left && !right) return undefined;
  const start = left ? `transparent 0, #000 ${FADE}px` : '#000 0';
  const end = right ? `#000 calc(100% - ${FADE}px), transparent 100%` : '#000 100%';
  const mask = `linear-gradient(to right, ${start}, ${end})`;
  return { WebkitMaskImage: mask, maskImage: mask };
}

export default function PillTabs({ label, items, value, onChange, panelId, tabId, sticky, className }) {
  const refs = useRef(Object.create(null));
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
    const node = refs.current[value];
    if (!list || !node || list.scrollWidth <= list.clientWidth) {
      measure();
      return;
    }
    const left = node.offsetLeft - FADE;
    const right = node.offsetLeft + node.offsetWidth + FADE;
    if (left < list.scrollLeft) list.scrollLeft = Math.max(0, left);
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
    measure();
  }, [value, measure]);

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
    for (const button of list.children) observer?.observe(button);
    return () => {
      alive = false;
      observer?.disconnect();
    };
  }, [revealActive]);

  function onKeyDown(event) {
    const index = items.findIndex((item) => refs.current[item.id] === event.target);
    if (index < 0) return;
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % items.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = items.length - 1;
    if (next == null) return;
    event.preventDefault();
    const target = items[next].id;
    onChange(target);
    refs.current[target]?.focus({ preventScroll: true });
  }

  return (
    <div className={cn('min-w-0 max-w-full', sticky && 'sticky top-14 z-20 lg:top-0 bg-background/95 py-2 backdrop-blur', className)}>
      <div className="rounded-full border border-border bg-secondary/40 p-1">
        <div
          ref={listRef}
          role={panelId ? 'tablist' : 'group'}
          aria-label={label}
          onKeyDown={onKeyDown}
          onScroll={measure}
          data-fade-left={fade.left ? 'true' : 'false'}
          data-fade-right={fade.right ? 'true' : 'false'}
          style={fadeMask(fade.left, fade.right)}
          className="praxis-hide-scrollbar relative flex w-full items-center gap-1 overflow-x-auto overscroll-x-contain rounded-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item) => {
            const selected = value === item.id;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  refs.current[item.id] = node;
                }}
                {...item.buttonProps}
                type="button"
                role={panelId ? 'tab' : undefined}
                id={tabId?.(item.id)}
                aria-selected={panelId ? selected : undefined}
                aria-pressed={panelId ? undefined : selected}
                aria-controls={panelId}
                tabIndex={panelId && !selected ? -1 : 0}
                onClick={() => onChange(item.id)}
                className={cn(
                  'praxis-interactive praxis-touch-target flex min-h-11 min-w-11 flex-none grow gap-1.5 items-center justify-center whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition-[background-color,color,transform] active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transform-none sm:px-4 sm:text-sm',
                  selected
                    ? 'bg-primary/15 text-primary ring-1 ring-inset ring-primary/40'
                    : 'text-muted-foreground hover:bg-white/[0.06] hover:text-foreground',
                )}
              >
                {item.icon && <item.icon className="size-4 shrink-0" aria-hidden />}
                <span>{item.label}</span>
                {item.badge !== undefined && item.badge !== null && item.badge !== '' ? (
                  <span
                    className={cn(
                      'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums',
                      selected
                        ? 'bg-primary/20 text-primary'
                        : 'bg-white/[0.06] text-muted-foreground',
                    )}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
