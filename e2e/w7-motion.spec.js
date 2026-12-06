// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

async function signIn(page) {
  await page.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  await page.goto('/entrar');
  await page.getByLabel('Senha').fill(process.env.PRAXIS_E2E_PASSWORD || '');
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
}

test('sequência recebe feedback breve só depois do check confirmado', async ({ page }) => {
  await signIn(page);
  const title = `Sequência W7 ${Date.now()}`;
  const created = await page.request.post('/api/habits', { data: { title, category: 'saude' } });
  expect(created.status()).toBe(201);
  await page.goto('/');
  const mark = page.getByRole('button', { name: `Concluir ${title}`, exact: true });
  await expect(mark).toBeVisible();
  const pill = page.locator('[data-testid="day-streak-pill"]:visible');
  await expect(pill).toHaveText('0');
  await page.evaluate(() => {
    window.__w7StreakAnimations = [];
    document.addEventListener('animationstart', event => {
      if (event.target.matches?.('[data-testid="day-streak-pill"]')) {
        window.__w7StreakAnimations.push({ name: event.animationName, duration: getComputedStyle(event.target).animationDuration });
      }
    });
  });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/habit-logs', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    await gate;
    await route.continue();
  });
  await mark.click();
  await expect(page.getByRole('button', { name: `Desmarcar ${title}`, exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__w7StreakAnimations)).toEqual([]);
  release();
  await expect(pill).toHaveText('1');
  await expect.poll(() => page.evaluate(() => window.__w7StreakAnimations)).toEqual([
    { name: 'praxis-streak-confirm', duration: '0.2s' },
  ]);
});

test('rota, progresso e check seguem a escala curta e param com movimento reduzido', async ({ page }) => {
  await signIn(page);
  const title = `Movimento W7 ${Date.now()}`;
  const created = await page.request.post('/api/habits', { data: { title, category: 'saude' } });
  expect(created.status()).toBe(201);
  await page.goto('/');
  const mark = page.getByRole('button', { name: `Concluir ${title}`, exact: true });
  await expect(mark).toBeVisible();
  const timings = await page.evaluate(() => {
    const route = document.querySelector('.praxis-route-fade');
    const progress = document.querySelector('[aria-label="Progresso do dia"] > div');
    const check = document.querySelector(`button[aria-label^="Concluir Movimento W7"] > span`);
    return {
      routeName: getComputedStyle(route).animationName,
      route: getComputedStyle(route).animationDuration,
      progress: getComputedStyle(progress).transitionDuration,
      check: getComputedStyle(check).transitionDuration,
    };
  });
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.screenshot({ path: '.agent-context/prints/w7-motion-390.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: '.agent-context/prints/w7-motion-1440.png', fullPage: true });
  expect(timings).toEqual({ routeName: 'praxis-route-fade', route: '0.2s', progress: '0.28s', check: '0.12s' });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await page.evaluate(() => ({
    route: getComputedStyle(document.querySelector('.praxis-route-fade')).animationName,
    progress: getComputedStyle(document.querySelector('[aria-label="Progresso do dia"] > div')).transitionDuration,
    check: getComputedStyle(document.querySelector(`button[aria-label^="Concluir Movimento W7"] > span`)).transitionDuration,
  }));
  expect(reduced.route).toBe('none');
  expect(Number.parseFloat(reduced.progress)).toBeLessThanOrEqual(0.00001);
  expect(Number.parseFloat(reduced.check)).toBeLessThanOrEqual(0.00001);
});

test('conclusão da rotina só recebe brilho após confirmação da API', async ({ page }) => {
  await signIn(page);
  const stepTitle = `Passo W7 ${Date.now()}`;
  const routineTitle = `Rotina W7 ${Date.now()}`;
  const step = await page.request.post('/api/habits', { data: { title: stepTitle, category: 'saude' } });
  expect(step.status()).toBe(201);
  const routine = await page.request.post('/api/habits', {
    data: { title: routineTitle, kind: 'compound', children_ids: [(await step.json()).id] },
  });
  expect(routine.status()).toBe(201);
  await page.goto('/habitos');
  const card = page.getByText(routineTitle).locator('xpath=ancestor::*[@data-done][1]');
  await expect(card).toBeVisible();
  await card.locator('button[aria-expanded]').click();
  await expect(card.getByRole('checkbox')).toBeVisible();
  await page.evaluate(() => {
    window.__w7Glows = 0;
    window.__w7GlowDurations = [];
    new MutationObserver(() => {
      const glow = document.querySelector('.praxis-completion-glow');
      if (glow) {
        window.__w7Glows += 1;
        window.__w7GlowDurations.push(getComputedStyle(glow).animationDuration);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/habit-logs', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    await gate;
    await route.continue();
  });
  await card.getByRole('checkbox').click();
  await expect(card).toHaveAttribute('data-done', 'true');
  expect(await page.evaluate(() => window.__w7Glows)).toBe(0);
  await page.evaluate(() => {
    document.addEventListener('animationstart', event => {
      if (event.target.matches?.('.praxis-completion-glow')) {
        event.target.closest('[data-done]')?.querySelector('[role="checkbox"]')?.click();
      }
    }, { once: true });
  });
  release();
  await expect.poll(() => page.evaluate(() => window.__w7Glows)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__w7GlowDurations[0])).toBe('0.28s');
  await expect(card).toHaveAttribute('data-done', 'false');
  await expect(card.locator('.praxis-completion-glow')).toHaveCount(0);
});

test('controles persistentes compartilham o tempo de pressão', async ({ page }) => {
  await signIn(page);
  await page.goto('/habitos');
  await expect(page.locator('[data-testid="day-streak-pill"]:visible')).toBeVisible();
  await expect(page.locator('nav[aria-label="Navegação principal"] a').first()).toBeVisible();
  const durations = await page.evaluate(() => ({
    streak: getComputedStyle(document.querySelector('[data-testid="day-streak-pill"]')).transitionDuration,
    nav: getComputedStyle(document.querySelector('nav[aria-label="Navegação principal"] a')).transitionDuration,
  }));
  expect(durations).toEqual({ streak: '0.12s', nav: '0.12s' });
});
