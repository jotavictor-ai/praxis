// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';
import { CONTA, stubConta } from './conta-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
}

async function stubCrmApis(page, { serverMode = 'simulado' } = {}) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/auth/')) return route.fallback();
    if (url.includes('/api/crm/summary')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          overdue_count: 0,
          portfolio_count: 2,
          positivity: { purchased: 1, total: 2, percent: 50 },
          cooled_count: 0,
          at_stake_cents: 0,
          missing_months: [],
          today: '2026-12-14',
          last_import: null,
        }),
      });
    }
    if (url.includes('/api/crm/accounts')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'acc-1', name: 'Farmácia Central', in_portfolio: true }]),
      });
    }
    if (url.includes('/api/crm/campaigns/preview')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ count: 1, excluded_count: 0, included: [], excluded: [] }),
      });
    }
    if (url.includes('/api/crm/campaigns')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ server_mode: serverMode, campaigns: [] }),
      });
    }
    if (url.includes('/api/insights/day-streak')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ current: 1, best: 1, milestones: [3, 7, 14, 30], next_milestone: 3, today_closed: false, today_left: 1 }),
      });
    }
    if (url.includes('/api/gamification')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ level: 1, level_name: 'Início', xp_total: 40, next_level_xp: 100, progress_pct: 40, unlocked_achievements: [] }),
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
  test(`CRM Disparos em ${vp.name}: convidado vê só simulado, sem modo real e sem citar o João (mesmo se API devolver real)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubCrmApis(page, { serverMode: 'real' });
    await stubConta(page, {
      config: { status: 200, body: CONTA.configOn },
      me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk } },
    });

    await page.goto('/crm?aba=disparos');
    await expect(page.getByText('Modo simulado:')).toBeVisible();
    await expect(page.getByText('Simulação segura')).toBeVisible();
    await expect(page.getByText(/Canal real ativo/i)).toHaveCount(0);
    await expect(page.getByText(/Envio real travado/i)).toHaveCount(0);
    await expect(page.getByText(/João/i)).toHaveCount(0);
    await expect(page.getByText(/ativar/i)).toHaveCount(0);

    await expectNoOverflow(page, `/crm convidado ${vp.name}`);
    mkdirSync('.agent-context/prints', { recursive: true });
    await page.screenshot({ path: `.agent-context/prints/conta-crm-convidado-${vp.name}.png`, fullPage: true });

    // Abre wizard: seletor de modo real NÃO existe para convidado.
    await page.getByRole('button', { name: 'Nova campanha' }).click();
    await expect(page.getByLabel('Nome da campanha')).toBeVisible();
    await expect(page.getByLabel('Modo da campanha')).toHaveCount(0);
    await expect(page.getByText('Envio real')).toHaveCount(0);
    await expectNoOverflow(page, `/crm wizard convidado ${vp.name}`);
  });
}

test('CRM Disparos: titular (legacy_owner true) vê canal real ativo e seletor de modo quando server_mode=real', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCrmApis(page, { serverMode: 'real' });
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.owner, auth: 'session', terms: CONTA.termsOk } },
  });

  await page.goto('/crm?aba=disparos');
  await expect(page.getByText('Canal real ativo:')).toBeVisible();
  await expect(page.getByText('Real', { exact: true })).toBeVisible();
  await expectNoOverflow(page, '/crm titular real 390');
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.screenshot({ path: '.agent-context/prints/conta-crm-titular-390.png', fullPage: true });

  await page.getByRole('button', { name: 'Nova campanha' }).click();
  const modeSelect = page.getByLabel('Modo da campanha');
  await expect(modeSelect).toBeVisible();
  await expect(modeSelect.locator('option[value="real"]')).toHaveText('Envio real');
});
