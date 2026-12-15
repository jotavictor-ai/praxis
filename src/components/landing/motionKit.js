import { useEffect, useState } from 'react';

export const LANDING_TIMING = Object.freeze({
  pressMs: 120,
  uiMs: 220,
  sceneMs: 760,
  countMs: 720,
  staggerMs: 55,
});

export const KEY_MOMENT_TIMELINE = Object.freeze({
  typingStartMs: 120,
  chunkIntervalMs: 185,
  itemFlyStartMs: 1360,
  itemFlyStepMs: 460,
  readyMs: 2820,
  checkMs: 3260,
  doneMs: 3920,
});

export function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function easeOutCubic(progress) {
  const t = clamp01(progress);
  return 1 - (1 - t) ** 3;
}

export function computeCountValue(target, progress, reduced = false) {
  const numericTarget = Number.isFinite(target) ? target : 0;
  if (reduced || progress >= 1) return numericTarget;
  if (progress <= 0) return 0;
  return Math.round(numericTarget * easeOutCubic(progress));
}

export function computeMagneticOffset({ clientX, clientY, rect, strength = 6 }) {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0 };
  }
  const relX = (clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
  const relY = (clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
  const clampAxis = (v) => Math.max(-1, Math.min(1, v));
  return {
    x: Number((clampAxis(relX) * strength).toFixed(2)),
    y: Number((clampAxis(relY) * strength).toFixed(2)),
  };
}

export function isReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isFinePointer() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function useReducedMotionFlag() {
  const [reduced, setReduced] = useState(() => isReducedMotion());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event) => setReduced(event.matches);
    setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

/**
 * Marca o html com a classe "js" apenas no cliente para progressive enhancement
 * (sem JS nada fica escondido).
 */
export function useLandingJsClass() {
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    document.documentElement.classList.add('js');
    return undefined;
  }, []);
}

export function useInViewOnce(
  ref,
  { threshold = 0.2, rootMargin = '0px 0px -36px 0px', disabled = false } = {},
) {
  const [visible, setVisible] = useState(() => disabled);

  useEffect(() => {
    if (disabled) {
      setVisible(true);
      return undefined;
    }
    if (visible) return undefined;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold, rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [disabled, ref, rootMargin, threshold, visible]);

  return visible;
}

/**
 * Revela blocos abaixo da dobra usando clip-path + translateY (nunca opacity 0
 * acima da dobra). Se o bloco ja nasce visivel ou reduced-motion esta ativo, fica pronto.
 */
export function useBelowFoldReveal(ref, reduced = false) {
  const [state, setState] = useState('idle');

  useEffect(() => {
    if (reduced) {
      setState('shown');
      return undefined;
    }
    const node = ref.current;
    if (!node || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      setState('shown');
      return undefined;
    }
    const rect = node.getBoundingClientRect();
    if (rect.top <= window.innerHeight * 0.94) {
      setState('shown');
      return undefined;
    }
    setState('armed');
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setState('shown');
          observer.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -32px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [reduced, ref]);

  return state;
}

export function useCountUp(target, { active = true, duration = LANDING_TIMING.countMs, reduced = false } = {}) {
  const [value, setValue] = useState(() => (reduced ? target : 0));

  useEffect(() => {
    if (reduced) {
      setValue(target);
      return undefined;
    }
    if (!active) {
      setValue(0);
      return undefined;
    }
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setValue(target);
      return undefined;
    }

    let frameId = 0;
    const start = window.performance.now();
    const tick = (now) => {
      const progress = duration > 0 ? (now - start) / duration : 1;
      const next = computeCountValue(target, progress, false);
      setValue(next);
      if (progress < 1) {
        frameId = window.requestAnimationFrame(tick);
      }
    };
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [active, duration, reduced, target]);

  return reduced ? target : value;
}

export function useMagnetic(ref, { strength = 6, reduced = false } = {}) {
  useEffect(() => {
    const node = ref.current;
    if (!node || reduced || !isFinePointer()) return undefined;

    const handleMove = (event) => {
      const offset = computeMagneticOffset({
        clientX: event.clientX,
        clientY: event.clientY,
        rect: node.getBoundingClientRect(),
        strength,
      });
      node.style.setProperty('--mag-x', `${offset.x}px`);
      node.style.setProperty('--mag-y', `${offset.y}px`);
    };

    const handleLeave = () => {
      node.style.setProperty('--mag-x', '0px');
      node.style.setProperty('--mag-y', '0px');
    };

    node.addEventListener('pointermove', handleMove);
    node.addEventListener('pointerleave', handleLeave);
    return () => {
      node.removeEventListener('pointermove', handleMove);
      node.removeEventListener('pointerleave', handleLeave);
      node.style.removeProperty('--mag-x');
      node.style.removeProperty('--mag-y');
    };
  }, [reduced, ref, strength]);
}
