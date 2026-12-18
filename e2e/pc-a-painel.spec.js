// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
const PRINT_DIR = '.agent-context/prints';

async function enterApp(page) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const login = await page.request.post('/api/auth/login', {
    data: { password: process.env.PRAXIS_E2E_PASSWORD },
  });
  expect(login.ok()).toBe(true);
}

async function postJson(page, url, data) {
  const res = await page.request.post(url, { data });
  expect(res.ok(), `${url} -> ${res.status()}`).toBe(true);
  return res.json();
}

test('painel Hoje em 360, 390 e 1440 tem todos os cards, sem overflow e sem título cortado', async ({ page }) => {
  await enterApp(page);

  const p1 = await postJson(page, '/api/habits', { title: 'Abrir a janela', preferred_time: '07:00' });
  const p2 = await postJson(page, '/api/habits', { title: 'Tomar água', preferred_time: '07:10' });
  await postJson(page, '/api/habits', {
    title: 'Abertura do dia',
    kind: 'compound',
    emoji: '🌅',
    children_ids: [p1.id, p2.id],
  });
  await postJson(page, '/api/habits', { title: 'Ler 15 minutos', category: 'estudo' });
  await postJson(page, '/api/tasks', {
    title: 'Preparar apresentação do painel',
    date: TODAY,
    time: '10:00',
    status: 'pending',
    source: 'manual',
  });
  const now = Date.now();
  await postJson(page, '/api/focus', {
    started_at: new Date(now - 25 * 60_000).toISOString(),
    ended_at: new Date(now).toISOString(),
    duration_seconds: 25 * 60,
    completed: true,
    mode: 'pomodoro',
  });

  await page.goto('/');
  await expect(page.getByTestId('day-strip')).toBeVisible();
  await expect(page.getByTestId('habits-glance')).toBeVisible();
  await expect(page.getByTestId('habits-glance').getByTestId('routine-week-dots').first()).toBeVisible();
  await expect(page.getByTestId('day-track')).toBeVisible();
  await expect(page.getByTestId('today-pulse-grid')).toBeVisible();
  await expect(page.getByTestId('panel-finance')).toBeVisible();
  await expect(page.getByTestId('panel-wellness')).toBeVisible();
  await expect(page.getByTestId('panel-focus')).toBeVisible();
  await expect(page.getByTestId('panel-focus-value')).toHaveText('25 min');
  await expect(page.getByTestId('dashboard-year-map').getByTestId('year-map')).toBeVisible();

  mkdirSync(PRINT_DIR, { recursive: true });

  for (const vp of [
    { width: 360, height: 780 },
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(vp);
    await expect(page.getByTestId('panel-finance')).toBeVisible();

    const metrics = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const titleEls = [...document.querySelectorAll('main h1, main h2, [data-testid="panel-card-title"]')]
        .filter((el) => {
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return style.visibility === 'visible' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
        });
      const clipped = titleEls
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => ({
          text: el.textContent?.trim(),
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
      return { overflow, clipped, titleCount: titleEls.length };
    });

    expect(metrics.overflow, `${vp.width}px sem overflow horizontal`).toBeLessThanOrEqual(1);
    expect(metrics.titleCount, `${vp.width}px títulos medidos`).toBeGreaterThan(3);
    expect(metrics.clipped, `${vp.width}px sem título cortado`).toEqual([]);

    if (vp.width === 1440) {
      const fin = await page.getByTestId('panel-finance').boundingBox();
      const wel = await page.getByTestId('panel-wellness').boundingBox();
      const foc = await page.getByTestId('panel-focus').boundingBox();
      expect(fin && wel && foc).toBeTruthy();
      // Grade lg:grid-cols-4: Finanças (col-span-2) + Bem-estar (1) + Foco (1) fecham na mesma linha.
      expect(Math.abs(fin.y - wel.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(fin.y - foc.y)).toBeLessThanOrEqual(2);
      expect(fin.width).toBeGreaterThan(wel.width * 1.6);
      // Correção 1 (QA da A.N.A.): as duas colunas do bloco de cima terminam perto da mesma altura.
      const cols = await page.evaluate(() => {
        const leftCol = document.querySelector('[data-testid="dashboard-col-left"]');
        const rightCol = document.querySelector('[data-testid="dashboard-col-right"]');
        if (!leftCol || !rightCol) return null;
        const bottom = (col) => Math.max(...[...col.children].map((el) => el.getBoundingClientRect().bottom));
        return { left: bottom(leftCol), right: bottom(rightCol) };
      });
      expect(cols, 'duas colunas presentes').toBeTruthy();
      expect(Math.abs(cols.left - cols.right), 'colunas do topo equilibradas').toBeLessThan(120);
    }

    await page.screenshot({ path: `${PRINT_DIR}/pc-a-painel-${vp.width}.png`, fullPage: true });
  }
});

test('Finanças do mês some quando o módulo está desligado e nunca inventa R$ 0 sem dado', async ({ page }) => {
  await enterApp(page);

  // Caso 1: módulo ativo, mas sem movimentação nem saldo -> mostra "Sem dado", nunca "R$ 0,00".
  await page.route('**/api/today/summary', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.finance_module_enabled = true;
    body.finance_month = null;
    body.finance_month_reason = 'Sem movimentações ou saldo registrado neste mês.';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route('**/api/finance/overview', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ today: TODAY, accounts: [], safe_to_spend: null, caixa: null, month: { total_out: 0, total_in: 0, categories: [] } }),
    }),
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('panel-finance')).toBeVisible();
  await expect(page.getByTestId('panel-finance-value')).toHaveText('Sem dado');
  await expect(page.getByTestId('panel-finance')).toContainText('Sem movimentações ou saldo registrado neste mês.');
  await expect(page.getByTestId('panel-finance')).not.toContainText('R$ 0');

  // Caso 2: conta sem módulo de finanças -> card some e Bem-estar + Foco fecham a linha 2+2 sem órfão.
  await page.unroute('**/api/today/summary');
  await page.route('**/api/today/summary', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.finance_module_enabled = false;
    body.finance_month = null;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await page.reload();
  await expect(page.getByTestId('panel-wellness')).toBeVisible();
  await expect(page.getByTestId('panel-focus')).toBeVisible();
  await expect(page.getByTestId('panel-finance')).toHaveCount(0);

  const wel = await page.getByTestId('panel-wellness').boundingBox();
  const foc = await page.getByTestId('panel-focus').boundingBox();
  expect(wel && foc).toBeTruthy();
  expect(Math.abs(wel.y - foc.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(wel.width - foc.width)).toBeLessThanOrEqual(4);
});
