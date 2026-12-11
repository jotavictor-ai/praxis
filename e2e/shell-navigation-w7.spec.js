import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const printDir = '.agent-context/prints';

async function enterApp(page) {
  await page.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const login = await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
  expect(login.ok()).toBe(true);
  await page.goto('/');
  await expect(page.getByRole('main')).toBeVisible();
}

async function capture(page, name) {
  mkdirSync(printDir, { recursive: true });
  await page.screenshot({ path: `${printDir}/w7-shell-atual-${name}.png`, fullPage: true });
}

async function expectNoOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2)).toBe(true);
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());

test('desktop mostra busca com atalho, streak e grupos de navegação', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await enterApp(page);
  const task = await page.request.post('/api/tasks', { data: { title: 'Planejar navegação do dia', date: today, status: 'pending', source: 'manual' } });
  expect(task.status()).toBe(201);
  await page.reload();
  await expect(page.getByRole('banner').getByTestId('day-streak-pill')).toBeVisible();
  await expect(page.getByText('Planejar navegação do dia').first()).toBeVisible();
  await capture(page, '1440');

  const header = page.getByRole('banner');
  await expect(header.getByTestId('day-streak-pill')).toBeVisible();
  const search = header.getByRole('button', { name: /Buscar na Praxis.*Ctrl.*K/ });
  await expect(search).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Navegação lateral' });
  await expect(nav.getByRole('heading', { name: 'Dia a dia' })).toBeVisible();
  // Decisão de 10/12: Frentes saiu do menu padrão; grupo renomeado para Trabalho e negócios.
  await expect(nav.getByRole('heading', { name: 'Trabalho e negócios' })).toBeVisible();
  await expect(nav.getByRole('heading', { name: 'Organização' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Hoje' })).toHaveAttribute('aria-current', 'page');

  await search.click();
  await expect(page.getByRole('dialog', { name: 'Busca global' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Busca global' })).toBeHidden();
  await expect(search).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Busca global' })).toBeVisible();
  await page.keyboard.press('Escape');

  await nav.getByRole('link', { name: 'Finanças' }).click();
  await expect(nav.getByRole('link', { name: 'Finanças' })).toHaveAttribute('aria-current', 'page');
  await expectNoOverflow(page);
});

test('mobile mantém ilha, menu e busca acessíveis com resultado correto', async ({ page }) => {
  await enterApp(page);
  const task = await page.request.post('/api/tasks', { data: { title: 'Roteiro da navegação Praxis', date: today, status: 'pending', source: 'manual' } });
  expect(task.status()).toBe(201);
  const created = await task.json();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  await expect(page.getByText('Roteiro da navegação Praxis').first()).toBeVisible();
  await capture(page, '390');

  const island = page.getByRole('navigation', { name: 'Navegação principal' });
  for (const control of [page.getByRole('button', { name: 'Menu' }), page.getByRole('button', { name: 'Buscar na Praxis' }), island.getByRole('link', { name: 'Hoje' })]) {
    const box = await control.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await island.getByRole('link', { name: 'Hoje' }).evaluate(node => parseFloat(getComputedStyle(node).transitionDuration))).toBeLessThan(0.001);
  await expect(island.getByRole('link', { name: 'Hoje' })).toHaveAttribute('aria-current', 'page');
  await island.getByRole('link', { name: 'Tarefas' }).click();
  await expect(island.getByRole('link', { name: 'Tarefas' })).toHaveAttribute('aria-current', 'page');

  const menuButton = page.getByRole('button', { name: 'Menu' });
  await menuButton.click();
  const nav = page.getByRole('navigation', { name: 'Navegação lateral' });
  await expect(nav.getByRole('heading', { name: 'Trabalho e negócios' })).toBeVisible();
  await nav.getByRole('link', { name: 'CRM' }).click();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(/\/crm$/);
  await expect(page.getByRole('banner').getByText('CRM', { exact: true })).toBeVisible();
  await menuButton.click();
  await expect(nav.getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');
  expect(await page.locator('#praxis-menu').evaluate(node => parseFloat(getComputedStyle(node).transitionDuration))).toBeLessThan(0.001);
  await page.keyboard.press('Escape');
  await expect(menuButton).toBeFocused();

  const search = page.getByRole('button', { name: 'Buscar na Praxis' });
  await expect(search).toBeVisible();
  await search.click();
  await page.getByPlaceholder('Buscar na Praxis').fill('Roteiro da navegação');
  await page.getByRole('option', { name: /Roteiro da navegação Praxis/ }).click();
  await expect(page).toHaveURL(new RegExp(`/tarefas\\?task=${created.id}$`));
  await page.goto('/habitos-tarefas?tab=habits');
  await expect(island.getByRole('link', { name: 'Hábitos' })).toHaveAttribute('aria-current', 'page');
  await expectNoOverflow(page);
});

test('foco permanece visível ao cruzar o breakpoint do menu', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 844 });
  await enterApp(page);
  const desktopSearch = page.getByRole('button', { name: /Buscar na Praxis.*Ctrl.*K/ });
  await desktopSearch.focus();
  await expect(desktopSearch).toBeFocused();

  await page.setViewportSize({ width: 1023, height: 844 });
  const mobileSearch = page.getByRole('button', { name: 'Buscar na Praxis' });
  await expect(mobileSearch).toBeFocused();

  const menuButton = page.getByRole('button', { name: 'Menu' });
  await menuButton.focus();
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(desktopSearch).toBeFocused();
});
