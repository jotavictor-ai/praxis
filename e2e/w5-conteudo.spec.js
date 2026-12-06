import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

async function login(page, context) {
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
}

for (const width of [390, 1440]) {
  test(`Conteúdo destaca peças em aprovação em ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    const page = await context.newPage();
    await login(page, context);
    const headers = { authorization: `Bearer ${process.env.PRAXIS_E2E_API_KEY}`, 'x-praxis-actor': 'athena' };
    let response = await page.request.post('/api/content/cards', {
      headers,
      data: { title: `Peça W5 ${width}`, profile: 'jotav.fit', format: 'reels', origin: 'briefing', target_date: '2026-12-15' },
    });
    expect(response.ok()).toBe(true);
    let card = await response.json();
    for (const stage of ['pauta', 'roteiro', 'aprovacao']) {
      response = await page.request.post(`/api/content/cards/${card.id}/move`, { headers, data: { stage, expected_revision: card.revision } });
      expect(response.ok()).toBe(true);
      card = await response.json();
    }
    const listResponse = await page.request.get('/api/content/cards');
    expect(listResponse.ok()).toBe(true);
    const expected = (await listResponse.json()).cards.filter(piece => piece.stage === 'aprovacao').length;
    await page.goto('/conteudo');
    await expect(page.getByRole('heading', { name: 'Conteúdo', exact: true })).toBeVisible();
    if (process.env.PRAXIS_W5_SHOT_PHASE) {
      const folder = join('.agent-context', 'prints');
      mkdirSync(folder, { recursive: true });
      await page.screenshot({ path: join(folder, `conteudo-${width}-${process.env.PRAXIS_W5_SHOT_PHASE}.png`), animations: 'disabled' });
    }
    const hero = page.getByTestId('hero-stat');
    await expect(hero).toContainText('Na etapa de aprovação');
    await expect(hero.getByTestId('hero-value')).toHaveText(String(expected));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await context.close();
  });
}

test('Conteúdo preserva o número durante o carregamento', async ({ page, context }) => {
  await login(page, context);
  let release;
  await page.route('**/api/content/cards', route => new Promise(resolve => {
    release = () => { route.continue(); resolve(); };
  }));
  await page.goto('/conteudo');
  await expect(page.getByTestId('conteudo-skeleton-hero')).toBeVisible();
  release();
  await expect(page.getByTestId('hero-stat')).toBeVisible();
});
