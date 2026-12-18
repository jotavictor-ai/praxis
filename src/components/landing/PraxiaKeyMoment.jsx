import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Clock3,
  Mic,
  Repeat,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { PRAXIA_HERO_CHUNKS, PRAXIA_HERO_ITEMS } from './demoHelpers';
import {
  KEY_MOMENT_TIMELINE,
  useInViewOnce,
  useReducedMotionFlag,
} from './motionKit';

const ITEM_STYLE = {
  gold: {
    icon: CheckCircle2,
    badge: 'border-primary/35 bg-primary/[.14] text-primary',
    iconColor: 'text-primary',
    rail: 'bg-primary',
  },
  warning: {
    icon: CalendarClock,
    badge: 'border-warning/35 bg-warning/[.14] text-warning-foreground',
    iconColor: 'text-warning-foreground',
    rail: 'bg-warning',
  },
  success: {
    icon: Repeat,
    badge: 'border-success/35 bg-success/[.14] text-success-foreground',
    iconColor: 'text-success-foreground',
    rail: 'bg-success',
  },
};

const WAVE_BARS = [10, 18, 12, 22, 16, 24, 14, 20, 11, 17];

const SPARK_OFFSETS = [
  { sx: '-22px', sy: '-18px', color: 'hsl(var(--primary))' },
  { sx: '0px', sy: '-26px', color: 'hsl(var(--success-foreground))' },
  { sx: '22px', sy: '-18px', color: 'hsl(var(--gold-soft))' },
  { sx: '26px', sy: '2px', color: 'hsl(var(--success-foreground))' },
  { sx: '18px', sy: '22px', color: 'hsl(var(--primary))' },
  { sx: '-18px', sy: '22px', color: 'hsl(var(--success-foreground))' },
  { sx: '-26px', sy: '2px', color: 'hsl(var(--gold-soft))' },
];

export default function PraxiaKeyMoment() {
  const reduced = useReducedMotionFlag();
  const stageRef = useRef(null);
  const inView = useInViewOnce(stageRef, { threshold: 0.22, disabled: reduced });
  const timersRef = useRef([]);

  const [runId, setRunId] = useState(0);
  const [typedCount, setTypedCount] = useState(() => (reduced ? PRAXIA_HERO_CHUNKS.length : 0));
  const [launchingIndex, setLaunchingIndex] = useState(-1);
  const [dockedCount, setDockedCount] = useState(() => (reduced ? PRAXIA_HERO_ITEMS.length : 0));
  const [status, setStatus] = useState(() => (reduced ? 'ready' : 'idle'));
  const [checkedIds, setCheckedIds] = useState(() => (reduced ? { carla: true } : {}));
  const [celebratingId, setCelebratingId] = useState(null);
  const [settled, setSettled] = useState(() => reduced);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  const schedule = useCallback((fn, delayMs) => {
    const id = window.setTimeout(fn, delayMs);
    timersRef.current.push(id);
  }, []);

  const runChoreography = useCallback(() => {
    clearTimers();
    if (reduced) {
      setTypedCount(PRAXIA_HERO_CHUNKS.length);
      setLaunchingIndex(-1);
      setDockedCount(PRAXIA_HERO_ITEMS.length);
      setStatus('ready');
      setCheckedIds({ carla: true });
      setCelebratingId(null);
      setSettled(true);
      return;
    }

    setTypedCount(0);
    setLaunchingIndex(-1);
    setDockedCount(0);
    setStatus('organizing');
    setCheckedIds({});
    setCelebratingId(null);
    setSettled(false);

    PRAXIA_HERO_CHUNKS.forEach((_, idx) => {
      schedule(() => {
        setTypedCount(idx + 1);
      }, KEY_MOMENT_TIMELINE.typingStartMs + idx * KEY_MOMENT_TIMELINE.chunkIntervalMs);
    });

    PRAXIA_HERO_ITEMS.forEach((_, idx) => {
      const launchAt = KEY_MOMENT_TIMELINE.itemFlyStartMs + idx * KEY_MOMENT_TIMELINE.itemFlyStepMs;
      schedule(() => {
        setLaunchingIndex(idx);
      }, launchAt);
      schedule(() => {
        setDockedCount(idx + 1);
        setLaunchingIndex(-1);
      }, launchAt + 170);
    });

    schedule(() => {
      setStatus('ready');
    }, KEY_MOMENT_TIMELINE.readyMs);

    schedule(() => {
      setCheckedIds({ carla: true });
      setCelebratingId('carla');
    }, KEY_MOMENT_TIMELINE.checkMs);

    schedule(() => {
      setCelebratingId(null);
      setSettled(true);
    }, KEY_MOMENT_TIMELINE.doneMs);
  }, [clearTimers, reduced, schedule]);

  useEffect(() => {
    if (reduced) {
      runChoreography();
      return clearTimers;
    }
    if (!inView) return undefined;
    runChoreography();
    return clearTimers;
  }, [clearTimers, inView, reduced, runChoreography, runId]);

  const handleReplay = () => {
    setRunId((current) => current + 1);
  };

  const toggleItemCheck = (itemId) => {
    setCheckedIds((prev) => {
      const nextChecked = !prev[itemId];
      if (nextChecked && !reduced) {
        setCelebratingId(itemId);
        window.setTimeout(() => {
          setCelebratingId((curr) => (curr === itemId ? null : curr));
        }, 620);
      }
      return { ...prev, [itemId]: nextChecked };
    });
  };

  const isOrganizing = !reduced && status === 'organizing';
  const isTyping = isOrganizing && typedCount < PRAXIA_HERO_CHUNKS.length;
  const completedCount = Object.values(checkedIds).filter(Boolean).length;
  const progressRatio = dockedCount > 0 ? completedCount / PRAXIA_HERO_ITEMS.length : 0;

  return (
    <div
      ref={stageRef}
      id="momento-chave"
      data-testid="praxia-key-moment"
      data-km-status={status}
      className="landing-surface-ai relative mt-12 overflow-hidden rounded-[2rem] p-5 sm:p-8 lg:mt-14 lg:p-10"
    >
      <div className="landing-grid absolute inset-0 opacity-20" aria-hidden />

      <div className="relative">
        {/* Cabecalho da cena */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-ai-foreground">
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              Do jeito que você fala
            </p>
            <h3 className="praxis-title mt-2 text-2xl font-bold sm:text-4xl">
              Fale como quem manda um áudio.
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-base">
              A PraxIA separa tarefa com hora, conta com vencimento e hábito na rotina, e já encaixa no seu dia.
            </p>
          </div>

          <button
            type="button"
            onClick={handleReplay}
            data-testid="key-moment-replay"
            className="landing-pressable inline-flex min-h-11 shrink-0 items-center justify-center gap-2 self-start rounded-full border border-white/[.14] bg-white/[0.04] px-4 py-2 text-xs font-semibold text-foreground hover:border-primary/45 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:self-auto"
          >
            <RotateCcw className="h-3.5 w-3.5 text-primary" aria-hidden />
            Ver de novo
          </button>
        </div>

        {/* Palco: esquerda = cartao da PraxIA, centro = ponte, direita = linha do tempo Hoje */}
        <div className="mt-7 grid grid-cols-1 items-stretch gap-4 lg:mt-9 lg:grid-cols-[minmax(0,0.96fr)_44px_minmax(0,1.04fr)] lg:gap-3">
          {/* Cartao da PraxIA */}
          <div className="flex flex-col justify-between rounded-2xl border border-ai/30 bg-background/85 p-4 sm:p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    data-testid="key-moment-status"
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      status === 'ready'
                        ? 'border-success/40 bg-success/15 text-success-foreground'
                        : 'border-ai/40 bg-ai/[.16] text-ai-foreground'
                    }`}
                  >
                    {status === 'ready' ? (
                      <>
                        <Check className="h-3 w-3 shrink-0" aria-hidden />
                        Pronto
                      </>
                    ) : (
                      <>
                        <Mic className="h-3 w-3 shrink-0" aria-hidden />
                        PraxIA organizando
                      </>
                    )}
                  </span>
                </div>

                {/* Ondas discretas de voz */}
                <div className="flex h-6 items-center gap-[3px]" aria-hidden>
                  {WAVE_BARS.map((height, idx) => (
                    <span
                      key={`${height}-${idx}`}
                      data-active={isOrganizing ? 'true' : 'false'}
                      style={{
                        height: `${height}px`,
                        '--wave-delay': `${idx * 65}ms`,
                      }}
                      className="landing-km-wave-bar w-[2.5px] rounded-full bg-ai-foreground/80"
                    />
                  ))}
                </div>
              </div>

              {/* Frase digitada */}
              <div
                aria-label="Frase enviada para a PraxIA"
                className="mt-4 min-h-[4.25rem] rounded-xl border border-white/[0.08] bg-card/90 px-3.5 py-3 text-sm leading-relaxed text-foreground"
              >
                <span className="text-ai-foreground/80">&ldquo;</span>
                {PRAXIA_HERO_CHUNKS.slice(0, typedCount).map((chunk, idx) => (
                  <React.Fragment key={`${runId}-${chunk}`}>
                    <span className="landing-km-chunk">{chunk}</span>
                    {idx < PRAXIA_HERO_CHUNKS.length - 1 ? ' ' : ''}
                  </React.Fragment>
                ))}
                {typedCount === PRAXIA_HERO_CHUNKS.length ? (
                  <span className="text-ai-foreground/80">&rdquo;</span>
                ) : null}
                {isTyping ? (
                  <span
                    className="landing-km-caret ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 rounded-full bg-ai-foreground align-baseline"
                    aria-hidden
                  />
                ) : null}
              </div>

              {/* Fichas extraidas antes de voar para o dia */}
              <div className="mt-4 space-y-2" aria-label="Itens identificados pela PraxIA">
                {PRAXIA_HERO_ITEMS.map((item, idx) => {
                  const style = ITEM_STYLE[item.tone];
                  const Icon = style.icon;
                  const state =
                    idx < dockedCount
                      ? 'docked'
                      : idx === launchingIndex
                        ? 'launching'
                        : 'waiting';
                  return (
                    <div
                      key={item.id}
                      data-state={state}
                      className="landing-km-source-chip flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border border-white/[0.07] bg-white/[0.025] px-2.5 py-2 sm:flex-nowrap sm:px-3"
                    >
                      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${style.iconColor}`} aria-hidden />
                        <span className={`inline-flex shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none sm:px-2 ${style.badge}`}>
                          {item.kind}
                        </span>
                        <span className="text-xs font-medium text-foreground">
                          {item.title}
                        </span>
                      </div>
                      <span className="shrink-0 pl-5 font-mono text-[11px] tabular-nums text-muted-foreground sm:pl-0">
                        {item.meta}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <p className="mt-4 text-[11px] text-muted-foreground">
              Exemplo ilustrativo.
            </p>
          </div>

          {/* Ponte visual entre o cartao da PraxIA e o Hoje */}
          <div className="flex items-center justify-center py-1 lg:flex-col lg:py-0" aria-hidden>
            <div
              data-active={isOrganizing && typedCount >= PRAXIA_HERO_CHUNKS.length ? 'true' : 'false'}
              className="landing-km-conduit h-[3px] w-full max-w-[160px] lg:h-[3px] lg:w-full"
            />
          </div>

          {/* Linha do tempo do Hoje onde os 3 itens encaixam */}
          <div className="flex flex-col justify-between rounded-2xl border border-primary/25 bg-background/90 p-4 sm:p-5">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock3 className="h-4 w-4 text-primary" aria-hidden />
                  <span className="praxis-title text-base font-bold text-foreground">
                    Seu dia no Hoje
                  </span>
                </div>

                <div
                  data-testid="key-moment-counter"
                  className="inline-flex items-baseline gap-1.5 rounded-full border border-primary/35 bg-primary/[.12] px-3 py-1"
                >
                  <span className="font-display text-sm font-bold tabular-nums text-primary" data-testid="key-moment-count-number">
                    {dockedCount}
                  </span>
                  <span className="text-xs font-medium text-foreground/90">
                    {dockedCount === 1 ? 'coisa organizada' : 'coisas organizadas'}
                  </span>
                </div>
              </div>

              {/* Barra de progresso do dia (scaleX puro) */}
              <div className="mt-3 flex items-center gap-3">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="landing-km-progress-fill rounded-full bg-gradient-to-r from-primary to-success"
                    style={{ '--km-progress': progressRatio }}
                  />
                </div>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {completedCount}/{PRAXIA_HERO_ITEMS.length} feito
                </span>
              </div>

              {/* Trilha do dia com os 3 encaixes */}
              <ol className="mt-4 space-y-2.5" aria-label="Linha do tempo organizada pela PraxIA">
                {PRAXIA_HERO_ITEMS.map((item, idx) => {
                  const docked = idx < dockedCount;
                  const checked = Boolean(checkedIds[item.id]);
                  const celebrating = celebratingId === item.id;
                  const style = ITEM_STYLE[item.tone];

                  if (!docked) {
                    return (
                      <li
                        key={item.id}
                        className="flex min-h-[60px] items-center justify-between gap-3 rounded-xl border border-dashed border-white/[0.09] bg-white/[0.015] px-3.5 py-2.5 text-xs text-muted-foreground/60"
                      >
                        <span className="font-mono text-[11px] tabular-nums">{item.slotTime}</span>
                        <span>Aguardando encaixe no dia…</span>
                      </li>
                    );
                  }

                  return (
                    <li
                      key={`${runId}-${item.id}`}
                      data-docked="true"
                      data-checked={checked ? 'true' : 'false'}
                      data-testid={`km-timeline-item-${item.id}`}
                      className={`landing-km-slot relative overflow-hidden rounded-xl border px-3 py-2.5 transition-colors ${
                        checked
                          ? 'border-success/35 bg-success/[0.09]'
                          : 'border-white/[0.09] bg-card/95'
                      }`}
                    >
                      {!reduced ? <span className="landing-km-slot-flash" aria-hidden /> : null}

                      <div className="relative flex items-center gap-2.5">
                        {/* Botao de check clicavel (44px alvo tatil) */}
                        <button
                          type="button"
                          onClick={() => toggleItemCheck(item.id)}
                          aria-pressed={checked}
                          aria-label={checked ? `Desmarcar ${item.title}` : `Concluir ${item.title}`}
                          className="landing-pressable relative flex h-11 w-11 -ml-1.5 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            data-checked={checked ? 'true' : 'false'}
                            className={`landing-km-check-ring flex h-6 w-6 items-center justify-center rounded-full border transition-colors ${
                              checked
                                ? 'border-success bg-success text-background'
                                : 'border-white/25 bg-background/70 text-transparent'
                            }`}
                          >
                            {checked ? (
                              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden>
                                <path
                                  d="M3.2 8.4L6.5 11.6L12.8 4.8"
                                  stroke="currentColor"
                                  strokeWidth="2.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  className="landing-km-check-path"
                                />
                              </svg>
                            ) : null}
                          </span>

                          {/* Microcelebracao com particulas leves */}
                          {celebrating && !reduced ? (
                            <span className="pointer-events-none absolute inset-0" aria-hidden>
                              {SPARK_OFFSETS.map((spark, sparkIdx) => (
                                <span
                                  key={sparkIdx}
                                  className="landing-km-spark"
                                  style={{
                                    '--sx': spark.sx,
                                    '--sy': spark.sy,
                                    backgroundColor: spark.color,
                                  }}
                                />
                              ))}
                            </span>
                          ) : null}
                        </button>

                        <span className={`h-7 w-[3px] shrink-0 rounded-full ${checked ? 'bg-success' : style.rail}`} aria-hidden />

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${style.badge}`}>
                              {item.kind}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {item.slotBucket}
                            </span>
                          </div>
                          <p className="mt-1 truncate text-sm font-semibold text-foreground">
                            <span
                              data-done={checked ? 'true' : 'false'}
                              className={`landing-km-strike ${checked ? 'text-muted-foreground' : 'text-foreground'}`}
                            >
                              {item.title}
                            </span>
                          </p>
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="block font-mono text-xs font-semibold tabular-nums text-foreground/90">
                            {item.slotTime}
                          </span>
                          {checked ? (
                            <span className="text-[10px] font-semibold text-success-foreground">
                              Concluída
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>

            <p className="mt-4 text-xs text-muted-foreground">
              {settled
                ? 'Toque em qualquer círculo para testar o check, ou clique em Ver de novo.'
                : 'A PraxIA encaixa cada item na hora certa do seu dia.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
