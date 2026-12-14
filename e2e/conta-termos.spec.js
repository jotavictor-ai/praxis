// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { CONTA, TERMS_VERSION, errorBody, stubConta } from './conta-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
}

async function stubAppBackground(page, { tasksStatus = 200, tasksBody = [] } = {}) {
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/auth/')) return route.fallback();
    if (url.includes('/api/tasks')) {
      return route.fulfill({ status: tasksStatus, contentType: 'application/json', body: JSON.stringify(tasksBody) });
    }
    if (url.includes('/api/user/settings')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ full_name: 'Maria Souza', pomodoro_focus: 25, pomodoro_break: 5 }),
      });
    }
    if (url.includes('/api/insights/day-streak')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ current: 0, best: 0, milestones: [3, 7, 14, 30], next_milestone: 3, today_closed: false, today_left: 0 }),
      });
    }
    if (url.includes('/api/gamification')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ level: 1, level_name: 'Início', xp_total: 0, next_level_xp: 100, progress_pct: 0, unlocked_achievements: [] }),
      });
    }
    if (url.includes('/api/captures/pending-count')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0 }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
}

for (const vp of [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
]) {
  test(`Páginas públicas /termos e /privacidade em ${vp.name}: abrem deslogadas com versão, data, rascunho e controlador pendente`, async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubConta(page, {
      config: { status: 200, body: CONTA.configOn },
      me: { status: 401, body: errorBody('auth_required') },
    });

    // Landing tem links no rodapé para /termos e /privacidade.
    await page.goto('/');
    await expect(page.locator('footer').getByRole('link', { name: 'Termos de uso' })).toHaveAttribute('href', '/termos');
    await expect(page.locator('footer').getByRole('link', { name: 'Privacidade' })).toHaveAttribute('href', '/privacidade');

    // Navega para /termos pelo rodapé (prova react-router-dom 7 Link).
    await page.locator('footer').getByRole('link', { name: 'Termos de uso' }).click();
    await expect(page).toHaveURL(/\/termos$/);
    await expect(page.getByRole('heading', { name: 'Termos de uso', level: 1 })).toBeVisible();
    await expect(page.getByTestId('legal-version')).toHaveText(TERMS_VERSION);
    await expect(page.getByTestId('legal-updated-at')).toContainText('14/12/2026');
    await expect(page.getByText('Rascunho', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Pendente: definição do responsável pelos dados').first()).toBeVisible();
    await expectNoOverflow(page, `/termos ${vp.name}`);

    mkdirSync('.agent-context/prints', { recursive: true });
    await page.screenshot({ path: `.agent-context/prints/conta-termos-${vp.name}.png`, fullPage: true });

    // Alterna para /privacidade pelo link do cabeçalho.
    await page.locator('header').getByRole('link', { name: 'Política de privacidade' }).click();
    await expect(page).toHaveURL(/\/privacidade$/);
    await expect(page.getByRole('heading', { name: 'Política de privacidade', level: 1 })).toBeVisible();
    await expect(page.getByTestId('legal-version')).toHaveText(TERMS_VERSION);
    await expect(page.getByText('Pendente: definição do responsável pelos dados').first()).toBeVisible();
    await expect(page.getByText(/12 meses/)).toBeVisible();
    await expectNoOverflow(page, `/privacidade ${vp.name}`);

    expect(pageErrors).toEqual([]);
  });
}

test('Reaceite bloqueante abre antes do app quando needs_acceptance=true e envia POST /api/auth/terms', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem('praxis:last-seen-release', '2026-12-11-mp2');
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  });
  await stubAppBackground(page);
  const calls = await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsPending } },
    terms: { status: 200, body: { terms: CONTA.termsOk } },
  });

  await page.goto('/');
  const dialog = page.getByTestId('terms-reaccept-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('role', 'dialog');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.getByRole('link', { name: 'Ler Termos de uso' })).toHaveAttribute('href', '/termos');
  await expect(dialog.getByRole('link', { name: 'Ler Política de privacidade' })).toHaveAttribute('href', '/privacidade');
  await expectNoOverflow(page, 'reaceite 390');
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.screenshot({ path: '.agent-context/prints/conta-reaceite-390.png', fullPage: true });

  // Escape não dispensa o diálogo bloqueante.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Aceito', exact: true }).click();
  await expect.poll(() => calls.filter((c) => c.key === 'terms').length).toBe(1);
  expect(calls.find((c) => c.key === 'terms').body).toEqual({ version: TERMS_VERSION });
  await expect(dialog).toHaveCount(0);
});

test('Resposta 403 terms_required de rota protegida abre o reaceite (FROZEN 12.10) e RR7 redireciona rotas', async ({ page }) => {
  const pageErrors = [];
  const routerWarnings = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (msg) => {
    if (/react router|router/i.test(msg.text()) && (msg.type() === 'warning' || msg.type() === 'error')) {
      routerWarnings.push(msg.text());
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('praxis:last-seen-release', '2026-12-11-mp2');
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  });

  // Simula /api/tasks devolvendo 403 terms_required após sessão aberta (versão virou no servidor).
  await stubAppBackground(page, {
    tasksStatus: 403,
    tasksBody: { error: 'Termos desatualizados', code: 'terms_required', required_version: '2027-01-01-v2' },
  });
  const calls = await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk } },
    terms: { status: 200, body: { terms: { required_version: '2027-01-01-v2', accepted_version: '2027-01-01-v2', accepted_at: new Date().toISOString(), needs_acceptance: false } } },
  });

  await page.goto('/tarefas');
  const dialog = page.getByTestId('terms-reaccept-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('2027-01-01-v2');
  await expectNoOverflow(page, 'reaceite 1440');

  await dialog.getByRole('button', { name: 'Aceito', exact: true }).click();
  await expect.poll(() => calls.filter((c) => c.key === 'terms').length).toBe(1);
  expect(calls.find((c) => c.key === 'terms').body).toEqual({ version: '2027-01-01-v2' });

  // Prova react-router-dom 7: redirecionamentos (/projetos -> /frentes, /rituais -> /habitos-tarefas?tab=habits, /mais -> /) e 404.
  await page.goto('/projetos');
  await expect(page).toHaveURL(/\/frentes$/);
  await page.goto('/rituais');
  await expect(page).toHaveURL(/\/habitos-tarefas\?tab=habits$/);
  await page.goto('/mais');
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/rota-inexistente-lf1');
  await expect(page.getByRole('heading', { name: /Página não encontrada/ })).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(routerWarnings).toEqual([]);
});
