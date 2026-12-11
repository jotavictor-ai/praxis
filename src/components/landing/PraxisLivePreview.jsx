import React, { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'framer-motion';
import {
  BrainCircuit,
  Check,
  Flame,
  Focus,
  Mic,
  Sparkles,
} from 'lucide-react';

const PHASES = [
  {
    key: 'listening',
    label: 'praxIA ouvindo',
    transcript: '"Preciso revisar o orçamento, responder dois clientes, estudar 40 minutos e treinar às 19h."',
  },
  {
    key: 'organizing',
    label: 'praxIA organizando',
    transcript: 'Separando o que é tarefa com hora, o que é bloco de foco e o que entra na rotina.',
  },
  {
    key: 'ready',
    label: 'Pronto',
    transcript: '2 tarefas · 1 bloco de foco · 1 treino às 19h',
  },
];

const WAVE = [9, 14, 8, 20, 16, 24, 12, 18, 11, 22, 15, 9, 17, 12, 20, 8];

function AnimatedWave({ active = true }) {
  return (
    <div className="flex h-7 items-center justify-center gap-[3px]" aria-hidden>
      {WAVE.map((height, index) => (
        <motion.span
          key={`${height}-${index}`}
          className="w-[3px] rounded-full bg-ai/85"
          style={{ height }}
          initial={false}
          animate={
            active
              ? {
                  scaleY: [5 / height, 1, 7 / height, Math.max(9, height * 0.7) / height, 5 / height],
                  opacity: [0.35, 1, 0.55, 0.9, 0.35],
                }
              : { scaleY: 5 / height, opacity: 0.35 }
          }
          transition={{ duration: 1.2, repeat: active ? Infinity : 0, delay: index * 0.045, ease: 'easeInOut' }}
        />
      ))}
    </div>
  );
}

function StatusPill({ phase }) {
  const Icon = phase.key === 'listening' ? Mic : phase.key === 'organizing' ? BrainCircuit : Sparkles;
  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={phase.key}
        initial={{ opacity: 0, y: 5, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -5, scale: 0.97 }}
        transition={{ duration: 0.24 }}
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${
          phase.key === 'ready'
            ? 'border-success/30 bg-success/12 text-success-foreground'
            : phase.key === 'organizing'
              ? 'border-ai/35 bg-ai/14 text-ai-foreground'
              : 'border-primary/30 bg-primary/12 text-primary'
        }`}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {phase.label}
      </motion.div>
    </AnimatePresence>
  );
}

function VoiceFlowDemo() {
  const reduceMotion = useReducedMotion();
  const [phaseIndex, setPhaseIndex] = useState(reduceMotion ? 2 : 0);
  const phase = PHASES[reduceMotion ? 2 : phaseIndex];

  useEffect(() => {
    if (reduceMotion) return undefined;
    const timer = window.setInterval(() => {
      setPhaseIndex((current) => (current + 1) % PHASES.length);
    }, 2800);
    return () => window.clearInterval(timer);
  }, [reduceMotion]);

  const outputs = [
    ['2', 'tarefas', Check],
    ['1', 'foco', Focus],
    ['1', 'treino', Flame],
  ];

  return (
    <div className="relative min-h-[300px] overflow-hidden rounded-3xl border border-ai/20 bg-background/60 p-6 sm:p-8">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,hsl(var(--ai)/0.14),transparent_56%)]" aria-hidden />

      <div className="relative flex flex-col items-center text-center">
        <StatusPill phase={phase} />

        <div className="relative mt-6 flex h-24 w-24 items-center justify-center">
          <motion.div
            className="absolute inset-0 rounded-full border border-ai/30 bg-ai/[0.07]"
            animate={
              reduceMotion
                ? undefined
                : {
                    scale: phase.key === 'listening' ? [1, 1.12, 1] : 1.02,
                    opacity: phase.key === 'listening' ? [0.5, 1, 0.5] : 0.45,
                  }
            }
            transition={{ duration: 1.6, repeat: phase.key === 'listening' ? Infinity : 0 }}
          />
          <motion.div
            className="absolute inset-3 rounded-full border border-primary/25 bg-primary/[0.05]"
            animate={reduceMotion ? undefined : { rotate: 360 }}
            transition={{ duration: 14, repeat: Infinity, ease: 'linear' }}
          />
          <div className="relative z-10 flex h-14 w-14 items-center justify-center rounded-full border border-white/10 bg-background/90 shadow-[0_0_55px_hsl(var(--ai)/0.18)]">
            {phase.key === 'listening' ? (
              <Mic className="h-6 w-6 text-primary" aria-hidden />
            ) : phase.key === 'organizing' ? (
              <BrainCircuit className="h-6 w-6 text-ai-foreground" aria-hidden />
            ) : (
              <Sparkles className="h-6 w-6 text-success-foreground" aria-hidden />
            )}
          </div>
        </div>

        <div className="mt-3">
          <AnimatedWave active={!reduceMotion && phase.key === 'listening'} />
        </div>

        <div className="mt-5 min-h-[3.4rem] max-w-md">
          <AnimatePresence mode="wait">
            <motion.p
              key={phase.key}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24 }}
              className="text-xs leading-relaxed text-foreground/85 sm:text-sm"
            >
              {phase.transcript}
            </motion.p>
          </AnimatePresence>
        </div>

        <div className="mt-6 grid w-full grid-cols-3 gap-2 text-center text-xs text-muted-foreground">
          {outputs.map(([value, label, Icon], index) => {
            const visible = reduceMotion || phaseIndex >= 1 || (phaseIndex === 0 && index === 0);
            return (
              <motion.div
                key={label}
                animate={{ opacity: visible ? 1 : 0.3, y: visible ? 0 : 4 }}
                transition={{ duration: 0.24, delay: index * 0.06 }}
                className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-2.5"
              >
                <Icon
                  className={`mx-auto mb-1.5 h-3.5 w-3.5 ${visible ? 'text-success-foreground' : 'text-muted-foreground'}`}
                  aria-hidden
                />
                <span className="block text-sm font-semibold tabular-nums text-foreground">{value}</span>
                {label}
              </motion.div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function PraxisVoiceFlowDemo() {
  return (
    <MotionConfig reducedMotion="user">
      <VoiceFlowDemo />
    </MotionConfig>
  );
}
