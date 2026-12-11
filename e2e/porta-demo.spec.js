// Frente D: tour de 1 minuto e faixa da conta de demonstração.
// Usa a sessão real do titular na pilha local + patchMe com is_demo verdadeiro.
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { patchMe } from './porta-stubs.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';

const PHONE = { name: '390', viewport: { width: 390, height: 844 }, mobile: true };
const DESKTOP = { name: '1440', viewport: { width: 1440, height: 900 }, mobile: false };

test.skip(!LOCAL, 'Usa a pilha local descartável (scripts/e2e-local-stack.mjs).');

async function openSession(browser, size, { demo = true, expiresInHours = 3 } = {}) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: size.viewport,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    deviceScaleFactor: size.mobile ? 2 : 1,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  await context.addInitScript(() => localStorage.setItem('praxis:pwa-install-dismissed', '1'));
  await context.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  const page = await context.newPage();

  if (demo) {
    const expiresAt = new Date(Date.now() + expiresInHours * 3600_000).toISOString();
    await patchMe(page, {
      is_demo: true,
      demo_expires_at: expiresAt,
      onboarding: { status: 'demo', first_steps: 'hidden' },
    });
  }

  await page.goto('/entrar');
  await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
  return { context, page };
}

async function expectNoHorizontalOverflow(page, label) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${label}: sem rolagem lateral`).toBeLessThanOrEqual(1);
}

async function expectSpotlightOn(page, target) {
  await expect(page.locator(`[data-tour="${target}"]`)).toBeVisible({ timeout: 15_000 });
  const spotlight = page.getByTestId('tour-spotlight');
  await expect(spotlight).toBeVisible({ timeout: 10_000 });
  await expect(spotlight).toHaveAttribute('data-tour-target', target);
  const ringBox = await page.getByTestId('tour-spotlight-ring').boundingBox();
  expect(ringBox, `realce visível para ${target}`).not.toBeNull();
  expect(ringBox.width).toBeGreaterThan(20);
  expect(ringBox.height).toBeGreaterThan(20);
}

test('tour percorre os 6 passos com realce, chega em Pedir convite e a faixa mostra expiração', async ({ browser }) => {
  test.setTimeout(120_000);
  const { context, page } = await openSession(browser, PHONE, { demo: true });
  try {
    const banner = page.getByTestId('demo-mode-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Modo Demonstração');
    await expect(banner).toContainText('Dados inventados. Nada do que você fizer aqui sai do app.');
    await expect(banner).toContainText(/Esta conta some às \d{2}:\d{2}\./);

    const card = page.getByTestId('demo-tour-card');
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('role', 'dialog');
    await expect(card).toHaveAttribute('aria-modal', 'false');

    const steps = [
      { n: 1, path: '/', target: 'hoje-agora', title: 'Isto é o Hoje' },
      { n: 2, path: '/habitos', target: 'habitos-lista', title: 'Hábitos com sequência' },
      { n: 3, path: '/tarefas', target: 'tarefas-lista', title: 'Tarefas do dia e da semana' },
      { n: 4, path: '/financas', target: 'financas-caixa', title: 'Quanto dá para gastar' },
      { n: 5, path: '/negocios', target: 'negocios-visao', title: 'Clientes num painel só' },
      { n: 6, path: '/praxis-ia', target: 'praxia-perguntas', title: 'Pergunte sobre a semana' },
    ];

    for (const step of steps) {
      await expect.poll(() => new URL(page.url()).pathname).toBe(step.path);
      await expect(card).toContainText(`${step.n} de 6`);
      await expect(card.getByRole('heading', { name: step.title })).toBeVisible();
      await expectSpotlightOn(page, step.target);
      await expectNoHorizontalOverflow(page, `390 passo ${step.n}`);

      const nextButton = card.getByRole('button', { name: step.n === 6 ? 'Terminar' : 'Próximo' });
      await nextButton.click();
    }

    await expect(card.getByRole('heading', { name: 'Gostou?' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Pedir convite' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Continuar explorando' })).toBeVisible();
    await expect(page.getByTestId('tour-spotlight')).toHaveCount(0);

    await card.getByRole('button', { name: 'Continuar explorando' }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('fechar o tour persiste ao recarregar e Ver o tour reabre no passo 1', async ({ browser }) => {
  test.setTimeout(90_000);
  const { context, page } = await openSession(browser, PHONE, { demo: true });
  try {
    const card = page.getByTestId('demo-tour-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('1 de 6');

    await card.getByRole('button', { name: 'Próximo' }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/habitos');
    await expect(card).toContainText('2 de 6');

    await card.getByRole('button', { name: 'Fechar o tour' }).click();
    await expect(card).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('demo-mode-banner')).toBeVisible();
    await expect(card).toHaveCount(0);

    await page.getByTestId('demo-mode-banner').getByRole('button', { name: 'Ver o tour' }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await expect(card).toBeVisible();
    await expect(card).toContainText('1 de 6');
    await expectSpotlightOn(page, 'hoje-agora');

    // Esc fecha o tour sem prender foco
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);

    // Sair da demonstração chama logout e volta para a Landing (/)
    await page.getByTestId('demo-mode-banner').getByRole('button', { name: 'Sair da demonstração' }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await expect(page.getByTestId('demo-mode-banner')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('390 e 1440 sem rolagem lateral com o tour aberto e sem cobrir a navegação no celular', async ({ browser }) => {
  test.setTimeout(120_000);

  // Celular 390
  const mobile = await openSession(browser, PHONE, { demo: true });
  try {
    const card = mobile.page.getByTestId('demo-tour-card');
    await expect(card).toBeVisible();
    await expectSpotlightOn(mobile.page, 'hoje-agora');
    await expectNoHorizontalOverflow(mobile.page, '390 com tour aberto');

    const cardBox = await card.boundingBox();
    const navBox = await mobile.page.locator('nav[aria-label="Navegação principal"] .praxis-nav-island').boundingBox();
    expect(cardBox, 'cartão do tour visível em 390').not.toBeNull();
    expect(navBox, 'barra de navegação visível em 390').not.toBeNull();
    expect(cardBox.y + cardBox.height, 'cartão do tour termina acima da barra de navegação').toBeLessThanOrEqual(navBox.y);
    expect(cardBox.x).toBeGreaterThanOrEqual(0);
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(390);
  } finally {
    await mobile.context.close();
  }

  // Desktop 1440
  const desktop = await openSession(browser, DESKTOP, { demo: true });
  try {
    const card = desktop.page.getByTestId('demo-tour-card');
    await expect(card).toBeVisible();
    await expectSpotlightOn(desktop.page, 'hoje-agora');
    await expectNoHorizontalOverflow(desktop.page, '1440 com tour aberto');

    const cardBox = await card.boundingBox();
    expect(cardBox, 'cartão do tour visível em 1440').not.toBeNull();
    expect(cardBox.x, 'cartão no canto inferior direito no desktop').toBeGreaterThan(720);
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(1440);
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(900);
  } finally {
    await desktop.context.close();
  }
});

test('conta normal não vê tour nem faixa da demonstração', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { demo: false });
  try {
    await expect(page.getByTestId('day-strip')).toBeVisible();
    await expect(page.getByTestId('demo-mode-banner')).toHaveCount(0);
    await expect(page.getByTestId('demo-tour-card')).toHaveCount(0);
  } finally {
    await context.close();
  }
});
