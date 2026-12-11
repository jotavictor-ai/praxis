// @ts-check
import { test, expect } from '@playwright/test';
import { errorBody, PORTA, stubPorta } from './porta-stubs.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label}: rolagem horizontal`).toBeLessThanOrEqual(2);
}

test.describe('Frente B · Vitrine · Landing (B1)', () => {
  for (const vp of [
    { name: '390', width: 390, height: 844 },
    { name: '1440', width: 1440, height: 900 },
  ]) {
    test(`Landing em ${vp.name}: h1, sem overflow, scrollY 0 apos 3s, abas e perguntas`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const requestedImages = [];
      page.on('request', (req) => {
        if (req.url().includes('/landing/')) requestedImages.push(req.url());
      });
      await stubPorta(page);
      await page.goto('/');

      const h1 = page.locator('h1').first();
      await expect(h1).toBeVisible();
      await expect(h1).toContainText('Seu dia organizado.');
      await expect(h1).toContainText('Pela praxIA ou por você.');

      await assertNoHorizontalOverflow(page, `Landing ${vp.name}`);

      await page.waitForTimeout(3100);
      const scrollY = await page.evaluate(() => window.scrollY);
      expect(scrollY, `scrollY apos 3s em ${vp.name}`).toBe(0);

      if (vp.width === 390) {
        const desktopImgs = requestedImages.filter((u) => u.includes('-desktop-'));
        expect(desktopImgs, '390 nunca baixa imagem de desktop').toEqual([]);
      }

      const tabHoje = page.locator('#tab-hoje');
      const tabFinancas = page.locator('#tab-financas');
      await expect(tabHoje).toHaveAttribute('aria-selected', 'true');
      await expect(tabFinancas).toHaveAttribute('aria-selected', 'false');

      const panel = page.locator('#por-dentro [role="tabpanel"]');
      const imgBefore = await panel.locator('img').getAttribute('src');
      await tabFinancas.click();
      await expect(tabFinancas).toHaveAttribute('aria-selected', 'true');
      await expect(tabHoje).toHaveAttribute('aria-selected', 'false');
      const imgAfter = await panel.locator('img').getAttribute('src');
      expect(imgAfter).not.toBe(imgBefore);
      await expect(panel.locator('img')).toHaveAttribute('alt', 'Tela Finanças do Praxis com dados de exemplo');

      const firstQuestion = page.getByRole('button', { name: 'Preciso criar conta para testar?' });
      await expect(firstQuestion).toHaveAttribute('aria-expanded', 'false');
      await firstQuestion.click();
      await expect(firstQuestion).toHaveAttribute('aria-expanded', 'true');
      await expect(
        page.getByText('Não. O botão Experimentar abre uma conta de exemplo só sua, com dados inventados.'),
      ).toBeVisible();
      await firstQuestion.click();
      await expect(firstQuestion).toHaveAttribute('aria-expanded', 'false');

      if (vp.width === 390) {
        await page.setViewportSize({ width: 360, height: 800 });
        await assertNoHorizontalOverflow(page, 'Landing 360');
      }
    });
  }

  test('Experimentar faz um unico POST /api/auth/demo, mostra estado de espera e vai para /', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let releaseDemo;
    const gate = new Promise((resolve) => {
      releaseDemo = resolve;
    });
    const demoPosts = [];
    await stubPorta(page);
    await page.unroute('**/api/auth/demo');
    await page.route('**/api/auth/demo', async (route) => {
      demoPosts.push(route.request().method());
      await gate;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ user: PORTA.demoUser, auth: 'session' }),
      });
    });

    await page.goto('/');
    const cta = page.locator('#topo').getByRole('button', { name: 'Experimentar agora' });
    await expect(cta).toBeVisible();
    await cta.click();
    const loadingBtn = page.locator('#topo').getByRole('button', { name: 'Abrindo a demonstração…' });
    await expect(loadingBtn).toBeDisabled();
    await expect(loadingBtn).toHaveAttribute('aria-busy', 'true');

    releaseDemo();
    await page.waitForURL((url) => url.pathname === '/');
    expect(demoPosts).toEqual(['POST']);
  });

  test('Experimentar com 429 exibe mensagem do COPY e restaura o botao', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPorta(page, {
      demo: {
        status: 429,
        body: { ...errorBody('demo_busy', 'Muita gente testando agora.'), retry_after_seconds: 60 },
      },
    });
    await page.goto('/');
    const cta = page.locator('#topo').getByRole('button', { name: 'Experimentar agora' });
    await cta.click();

    await expect(
      page.locator('#topo [role="status"]'),
    ).toHaveText('Muita gente testando agora. Tente de novo em alguns minutos.');
    await expect(cta).toBeEnabled();
    await expect(cta).toContainText('Experimentar agora');
  });

  test('publicDemo falso esconde Experimentar e promove Pedir convite', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubPorta(page, {
      config: { status: 200, body: { ...PORTA.config, publicDemo: false } },
    });
    await page.goto('/');

    await expect(page.getByRole('button', { name: /Experimentar/i })).toHaveCount(0);
    const primaryInvite = page.locator('#topo').getByRole('link', { name: 'Pedir convite' });
    await expect(primaryInvite).toBeVisible();
    await expect(primaryInvite).toHaveAttribute('data-primary', 'true');
  });
});
