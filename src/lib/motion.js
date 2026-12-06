// Escala única: toque, confirmação/rota e progresso. Todas abaixo de 300 ms.
export const EASE_OUT = [0.23, 1, 0.32, 1];
export const motionScale = Object.freeze({ press: 0.12, feedback: 0.2, progress: 0.28 });
export const motionCssVars = Object.freeze(Object.fromEntries(
  Object.entries(motionScale).map(([step, seconds]) => [`--praxis-motion-${step}`, `${seconds * 1000}ms`]),
));

export function motionTransition(step, reduced = false) {
  return reduced
    ? { type: 'tween', duration: 0 }
    : { type: 'tween', duration: motionScale[step], ease: EASE_OUT };
}

/** Troca de estado comum: 200 ms. */
export const tweenFast = motionTransition('feedback');

/** Hover/press: 120 ms. */
export const tweenPress = motionTransition('press');
