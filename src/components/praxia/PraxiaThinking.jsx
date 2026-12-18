import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import PraxiaMascot from './PraxiaMascot';
import { motionTransition } from '@/lib/motion';

const DOTS = [0, 1, 2];

/**
 * Indicador de resposta do modelo em andamento: "PraxIA pensando" com três pontos roxos animados.
 * Respeita prefers-reduced-motion e usa apenas transform/opacity.
 */
export default function PraxiaThinking() {
  const reduced = Boolean(useReducedMotion());

  return (
    <motion.div
      data-testid="praxia-thinking"
      role="status"
      aria-live="polite"
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={motionTransition('feedback', reduced)}
      className="flex items-start gap-2.5"
    >
      <PraxiaMascot estado="pensando" tamanho={26} decorative className="mt-1" />
      <div className="inline-flex min-h-11 items-center gap-2.5 rounded-2xl rounded-tl-md border border-ai/25 bg-card/90 px-4 py-2.5 text-sm text-secondary-foreground shadow-elev-1">
        <span className="font-medium text-ai-foreground">PraxIA pensando</span>
        <span className="inline-flex items-center gap-1" aria-hidden="true" data-testid="praxia-thinking-dots">
          {DOTS.map((idx) => (
            <motion.span
              key={idx}
              className="h-2 w-2 rounded-full bg-ai"
              animate={
                reduced
                  ? { opacity: 0.85 }
                  : { opacity: [0.35, 1, 0.35], y: [0, -3, 0] }
              }
              transition={
                reduced
                  ? { duration: 0 }
                  : {
                      duration: 0.9,
                      repeat: Infinity,
                      ease: 'easeInOut',
                      delay: idx * 0.16,
                    }
              }
            />
          ))}
        </span>
      </div>
    </motion.div>
  );
}
