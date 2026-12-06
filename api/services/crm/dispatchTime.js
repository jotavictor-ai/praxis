import { readFileSync } from 'node:fs';

// Só a pilha descartável pode avançar o relógio. O caminho vem do processo, nunca de uma rota.
export function dispatchTime(env = process.env) {
  if (env.NODE_ENV !== 'test' || !env.PRAXIS_TEST_NOW) return {now:() => new Date(),random:Math.random};
  const fixed = env.PRAXIS_TEST_NOW;
  const now = () => new Date(env.PRAXIS_TEST_CLOCK_FILE ? readFileSync(env.PRAXIS_TEST_CLOCK_FILE,'utf8').trim() : fixed);
  const draw = Number(env.PRAXIS_TEST_RANDOM ?? 0.5);
  if (!Number.isFinite(+now()) || !Number.isFinite(draw) || draw < 0 || draw > 1) throw new Error('Relógio de teste inválido.');
  return {now,random:() => draw,maxSleep:80};
}
