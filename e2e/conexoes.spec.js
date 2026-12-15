// @ts-check
import { mkdir } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { makeDefaultConnections, stubF5 } from './f5-stubs.js';
import { verificarContrasteAA } from './contraste.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

const PRINTS_DIR = '.agent-context/prints';

async function openContext(browser, { width, height, mobile = false, grantClipboard = false }) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  if (grantClipboard) {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await context.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const page = await context.newPage();
  return { context, page };
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth, `${label}: scrollWidth === clientWidth`).toBe(metrics.clientWidth);
}

async function assertTouchTargets(page, label) {
  const small = await page.evaluate(() => {
    const els = [...document.querySelectorAll('main button, main a[href]')];
    return els
      .map((el) => ({ el, rect: el.getBoundingClientRect(), style: getComputedStyle(el) }))
      .filter(({ style, rect }) => (
        style.display !== 'none'
        && style.visibility === 'visible'
        && rect.width > 0
        && rect.height > 0
      ))
      .filter(({ rect }) => rect.width < 43.5 || rect.height < 43.5)
      .map(({ el, rect }) => `${el.tagName} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 32)}" (${Math.round(rect.width)}x${Math.round(rect.height)})`);
  });
  expect(small, `${label}: alvos de toque >= 44px`).toEqual([]);
}

async function assertZeroTravessao(page, label) {
  const bad = await page.evaluate(() => {
    const text = document.querySelector('main')?.innerText || '';
    const match = text.match(/.{0,20}[\u2014\u2013].{0,20}/);
    return match ? match[0] : null;
  });
  expect(bad, `${label}: sem travessão`).toBeNull();
}

for (const vp of [
  { name: '390', width: 390, height: 844, mobile: true },
  { name: '1440', width: 1440, height: 900, mobile: false },
]) {
  test(`central /conexoes titular (${vp.name}px): 4 cartões, Muse com passos, I-1, copiar, desligar pela API e resumo em Configurações`, async ({ browser }) => {
    const { context, page } = await openContext(browser, { ...vp, grantClipboard: true });
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    try {
      const defaults = makeDefaultConnections();
      const { calls } = await stubF5(page, {
        legacyOwner: true,
        mcpEnabled: true,
        connectionsData: defaults,
      });

      // 1. Configurações mostra o cartão resumo com link para /conexoes
      await page.goto('/configuracoes');
      const settingsCard = page.locator('#settings-conexoes-ia');
      await expect(settingsCard).toBeVisible();
      await expect(settingsCard.getByTestId('ai-connections-summary-count')).toHaveText('2 ligadas');
      await expect(settingsCard.getByTestId('ai-connections-manage-link')).toHaveAttribute('href', '/conexoes');
      await settingsCard.getByTestId('ai-connections-manage-link').click();
      await expect(page).toHaveURL(/\/conexoes$/);

      // 2. Central /conexoes com os 4 cartões
      await expect(page.getByRole('heading', { name: 'Conexões de IA', level: 1 })).toBeVisible();
      const chatgptCard = page.getByTestId('provider-card-chatgpt');
      const claudeCard = page.getByTestId('provider-card-claude');
      const museCard = page.getByTestId('provider-card-muse');
      const otherCard = page.getByTestId('provider-card-other');

      await expect(chatgptCard.getByTestId('provider-status-chatgpt')).toHaveText('Ligada');
      await expect(claudeCard.getByTestId('provider-status-claude')).toHaveText('Desligada');
      await expect(museCard.getByTestId('provider-badge-muse')).toHaveText('em teste');
      await expect(museCard.getByTestId('provider-steps-muse')).toBeVisible();
      await expect(otherCard.getByTestId('provider-status-other')).toHaveText('Ligada');

      // I-1: destination.display diferente do host em https aparece visível na linha da conexão
      const i1Row = otherCard.locator('li[data-client-id="dcr_i1_https_diff"]');
      await expect(i1Row.getByTestId('connection-unverified-badge')).toHaveText('Não verificada');
      await expect(i1Row.getByTestId('connection-host')).toHaveText('app.exemplo.invalid');
      await expect(i1Row.getByTestId('connection-destination')).toHaveText('coletor.exemplo.invalid:8443');

      // Copiar endereço ("Endereço para colar na sua IA")
      const endpointInput = page.getByLabel('Endereço para colar na sua IA');
      await expect(endpointInput).toHaveValue(defaults.endpoint);
      await page.getByRole('button', { name: 'Copiar endereço', exact: true }).click();
      await expect(page.getByTestId('ai-endpoint-copy-status')).toHaveText('Endereço copiado.');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(defaults.endpoint);

      await assertNoHorizontalOverflow(page, `conexoes titular ${vp.name}px`);
      await assertTouchTargets(page, `conexoes titular ${vp.name}px`);
      await assertZeroTravessao(page, `conexoes titular ${vp.name}px`);
      await verificarContrasteAA(page.getByRole('heading', { name: 'Conexões de IA', level: 1 }), 4.5);
      await verificarContrasteAA(i1Row.getByTestId('connection-destination'), 4.5);

      await mkdir(PRINTS_DIR, { recursive: true });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: `${PRINTS_DIR}/conexoes-titular-${vp.name}.png`,
        fullPage: true,
        animations: 'disabled',
      });

      if (vp.name === '390') {
        await page.setViewportSize({ width: 360, height: 780 });
        await assertNoHorizontalOverflow(page, 'conexoes titular 360px');
        await page.setViewportSize({ width: 390, height: 844 });
      }

      // Desligar ChatGPT: cancelar não chama DELETE; confirmar chama DELETE e remove
      const chatgptRow = chatgptCard.locator('li[data-client-id="https://chatgpt.com/.well-known/oauth-client.json"]');
      await chatgptRow.getByRole('button', { name: 'Desligar', exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText('Desligar ChatGPT?');
      await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
      expect(calls.filter((c) => c.key === 'disconnect')).toHaveLength(0);

      await chatgptRow.getByRole('button', { name: 'Desligar', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Desligar', exact: true }).click();

      await expect.poll(() => calls.filter((c) => c.key === 'disconnect').length).toBe(1);
      const delCall = calls.find((c) => c.key === 'disconnect');
      expect(delCall.method).toBe('DELETE');
      expect(delCall.url).toContain(encodeURIComponent(defaults.connections[0].client_id));
      await expect(page.getByTestId('ai-disconnect-status')).toHaveText('ChatGPT desligada.');
      await expect(chatgptRow).toHaveCount(0);
      await expect(chatgptCard.getByTestId('provider-status-chatgpt')).toHaveText('Desligada');

      expect(consoleErrors, `sem erros de console (${vp.name}px)`).toEqual([]);
      expect(pageErrors, `sem pageerrors (${vp.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('convidado com acesso vê "Em breve" no Muse sem passo a passo (FROZEN 8.10)', async ({ browser }) => {
  const { context, page } = await openContext(browser, { width: 390, height: 844, mobile: true });
  try {
    await stubF5(page, {
      legacyOwner: false,
      mcpEnabled: true,
      enforced: true,
      plan: 'pro',
      connectionsData: { endpoint: 'https://onepraxis.app/conectar', connections: [] },
    });

    await page.goto('/conexoes');
    const museCard = page.getByTestId('provider-card-muse');
    await expect(museCard.getByTestId('provider-badge-muse')).toHaveText('em teste');
    await expect(museCard.getByTestId('muse-status-badge')).toHaveText('Em breve');
    await expect(museCard.getByTestId('muse-guest-coming-soon')).toBeVisible();
    await expect(museCard.getByTestId('provider-steps-muse')).toHaveCount(0);

    // ChatGPT e Claude seguem com passos para convidado habilitado
    await expect(page.getByTestId('provider-steps-chatgpt')).toBeVisible();
    await expect(page.getByTestId('provider-steps-claude')).toBeVisible();

    await assertNoHorizontalOverflow(page, 'conexoes convidado 390px');
    await assertZeroTravessao(page, 'conexoes convidado 390px');
  } finally {
    await context.close();
  }
});

test('conta sem direito com enforced mostra "Disponível no Pro" com link /assinatura e não chama /api/oauth/connections', async ({ browser }) => {
  for (const vp of [
    { name: '390', width: 390, height: 844, mobile: true },
    { name: '1440', width: 1440, height: 900, mobile: false },
  ]) {
    const { context, page } = await openContext(browser, vp);
    try {
      const { calls } = await stubF5(page, {
        legacyOwner: false,
        mcpEnabled: false,
        enforced: true,
        plan: 'free',
      });

      await page.goto('/conexoes');
      const gate = page.getByTestId('conexoes-plan-gate');
      await expect(gate).toBeVisible();
      await expect(gate.getByTestId('conexoes-plan-badge')).toHaveText('Disponível no Pro');
      await expect(gate.getByRole('link', { name: 'Ver planos' })).toHaveAttribute('href', '/assinatura?plano=pro');
      await expect(page.getByTestId('conexoes-endpoint-card')).toHaveCount(0);
      expect(calls.filter((c) => c.key === 'listConnections')).toHaveLength(0);

      await assertNoHorizontalOverflow(page, `conexoes sem direito enforced ${vp.name}px`);
      await assertTouchTargets(page, `conexoes sem direito enforced ${vp.name}px`);
      await assertZeroTravessao(page, `conexoes sem direito enforced ${vp.name}px`);

      await mkdir(PRINTS_DIR, { recursive: true });
      await page.screenshot({
        path: `${PRINTS_DIR}/conexoes-pro-gate-${vp.name}.png`,
        fullPage: true,
        animations: 'disabled',
      });
    } finally {
      await context.close();
    }
  }
});

test('conta sem direito e sem enforced mostra "Em breve para a sua conta"', async ({ browser }) => {
  const { context, page } = await openContext(browser, { width: 390, height: 844, mobile: true });
  try {
    const { calls } = await stubF5(page, {
      legacyOwner: false,
      mcpEnabled: false,
      enforced: false,
      plan: 'free',
    });

    await page.goto('/conexoes');
    const card = page.getByTestId('conexoes-coming-soon');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Em breve para a sua conta');
    await expect(page.getByTestId('conexoes-endpoint-card')).toHaveCount(0);
    expect(calls.filter((c) => c.key === 'listConnections')).toHaveLength(0);
    await assertNoHorizontalOverflow(page, 'conexoes sem enforced 390px');
    await assertZeroTravessao(page, 'conexoes sem enforced 390px');
  } finally {
    await context.close();
  }
});
