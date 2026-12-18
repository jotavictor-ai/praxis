// @ts-check
import { test, expect } from '@playwright/test';
import { stubPorta } from './porta-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
const IS_LOCAL_BASE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(BASE);

test.skip(
  !IS_LOCAL_BASE,
  'Defina PRAXIS_E2E_BASE=http://127.0.0.1:4273. Nunca rode contra produção.',
);

test.describe('Fase 4 · Vitrine · Movimento, momento-chave e contratos DFIT r2', () => {
  test('(a) no-preference: pelo menos 3 nos animados, momento-chave com replay e pilula de abas deslizante', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await stubPorta(page);
    await page.goto('/');

    // Pelo menos 3 nos animados com animationName != none logo na abertura
    const animatedNodes = await page.evaluate(() => {
      const selectors = [
        '.landing-hero-line-1',
        '.landing-hero-line-2',
        '.landing-hero-stroke-path',
        '.landing-cta-sheen',
        '.landing-float-badge',
      ];
      return selectors
        .map((selector) => {
          const el = document.querySelector(selector);
          if (!el) return { selector, animationName: 'missing' };
          return { selector, animationName: getComputedStyle(el).animationName };
        })
        .filter((item) => item.animationName && item.animationName !== 'none' && item.animationName !== 'missing');
    });
    expect(animatedNodes.length, `nos animados: ${JSON.stringify(animatedNodes)}`).toBeGreaterThanOrEqual(3);

    // Momento-chave roteirizado entra na tela, encaixa os 3 itens, conta 3 e conclui a primeira com check
    const keyMoment = page.getByTestId('praxia-key-moment');
    await keyMoment.scrollIntoViewIfNeeded();
    await expect(page.getByTestId('key-moment-count-number')).toHaveText('3', { timeout: 6000 });
    await expect(page.getByTestId('key-moment-status')).toHaveText('Pronto', { timeout: 6000 });
    await expect(page.getByTestId('km-timeline-item-carla')).toHaveAttribute('data-checked', 'true', { timeout: 6000 });
    await expect(keyMoment).toContainText('Exemplo ilustrativo.');

    // Botao Ver de novo reinicia e fecha novamente no valor final 3
    await page.getByTestId('key-moment-replay').click();
    await expect(page.getByTestId('key-moment-status')).toHaveText('PraxIA organizando', { timeout: 2500 });
    await expect(page.getByTestId('key-moment-count-number')).toHaveText('3', { timeout: 6000 });
    await expect(page.getByTestId('key-moment-status')).toHaveText('Pronto', { timeout: 6000 });
    await expect(page.getByTestId('km-timeline-item-carla')).toHaveAttribute('data-checked', 'true', { timeout: 6000 });

    // Pilula deslizante nas abas muda transform e direcao ao trocar para frente e para tras
    const pill = page.getByTestId('tab-gliding-pill');
    await page.locator('#por-dentro').scrollIntoViewIfNeeded();
    const transformBefore = await pill.evaluate((el) => getComputedStyle(el).transform);
    await page.locator('#tab-financas').click();
    await expect(page.getByTestId('app-inside-panel')).toHaveAttribute('data-direction', 'forward');
    await page.waitForTimeout(320);
    const transformAfter = await pill.evaluate((el) => getComputedStyle(el).transform);
    expect(transformAfter, 'pilula ativa deslizou ao trocar de aba').not.toBe(transformBefore);

    await page.locator('#tab-habitos').click();
    await expect(page.getByTestId('app-inside-panel')).toHaveAttribute('data-direction', 'backward');
  });

  test('(b) reduced-motion: reduce deixa contadores no valor final e nenhuma animacao infinita', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubPorta(page);
    await page.goto('/');

    await expect(page.getByTestId('hero-stat-habits')).toHaveText('2/5');
    await expect(page.getByTestId('hero-stat-streak')).toHaveText('11 dias');
    await expect(page.getByTestId('key-moment-status')).toHaveText('Pronto');
    await expect(page.getByTestId('key-moment-count-number')).toHaveText('3');
    await expect(page.getByTestId('km-timeline-item-carla')).toHaveAttribute('data-checked', 'true');
    await expect(page.getByTestId('demo-stat-value-passos')).toHaveText('4');
    await expect(page.getByTestId('demo-stat-value-habitos-hoje')).toHaveText('2');
    await expect(page.getByTestId('demo-stat-value-habitos-semana')).toHaveText('22');
    await expect(page.getByTestId('demo-stat-value-sequencia')).toHaveText('11');

    const infiniteNodes = await page.evaluate(() => {
      const running = [];
      for (const el of document.querySelectorAll('*')) {
        const style = getComputedStyle(el);
        if (style.animationName !== 'none' && style.animationIterationCount === 'infinite') {
          running.push(`${el.tagName.toLowerCase()}.${el.className}: ${style.animationName}`);
        }
      }
      return running;
    });
    expect(infiniteNodes, 'nenhuma animacao infinita ativa em reduced-motion').toEqual([]);
  });

  test('(c) sem JavaScript: h1, secoes, planos e 8 perguntas seguem visiveis sem preco', async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: BASE,
      javaScriptEnabled: false,
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await context.newPage();
      await page.goto('/');

      await expect(page.locator('h1')).toBeVisible();
      await expect(page.locator('h1')).toContainText('Seu dia organizado.');
      await expect(page.locator('#como-funciona')).toBeVisible();
      await expect(page.locator('#por-dentro')).toBeVisible();
      await expect(page.locator('#modulos')).toBeVisible();
      await expect(page.locator('#planos')).toBeVisible();
      await expect(page.locator('#filosofia')).toBeVisible();
      await expect(page.locator('#perguntas')).toBeVisible();

      const faqHeadings = page.locator('#perguntas h3');
      await expect(faqHeadings).toHaveCount(8);
      for (let i = 0; i < 8; i += 1) {
        await expect(faqHeadings.nth(i)).toBeVisible();
      }
      await expect(page.locator('#perguntas')).toContainText('Preciso criar conta para testar?');
      await expect(page.locator('#perguntas')).toContainText('Quanto vai custar?');
      await expect(page.locator('#perguntas')).toContainText('Posso apagar minha conta?');
      await expect(page.locator('#perguntas a[href="/termos"]')).toBeVisible();
      await expect(page.locator('#perguntas a[href="/privacidade"]')).toBeVisible();
      await expect(page.locator('#planos')).toContainText('Free');
      await expect(page.locator('#planos')).toContainText('Pro');
      await expect(page.locator('#planos')).toContainText('Business');
      await expect(page.locator('a[href="/pedir-acesso"]').first()).toBeVisible();

      // Precos confirmados (15/12/2026) tambem no fallback sem JS, iguais aos da Landing
      const valores = await page.evaluate(() => [...new Set(document.body.innerText.match(/R\$\s?[\d.]+(?:,\d{2})?/g) || [])].sort());
      expect(valores, 'so os precos confirmados no fallback sem JS').toEqual(['R$ 29,90', 'R$ 299', 'R$ 49,90', 'R$ 499']);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, 'sem overflow horizontal sem JS em 390').toBeLessThanOrEqual(0);
    } finally {
      await context.close();
    }
  });

  test('(d)(e)(f)(g) 360/390/1440 sem overflow, scrollY 0 em 390 apos 3s, sem R$, botao principal vai a /pedir-acesso', async ({ page }) => {
    await stubPorta(page);

    // (g) 390: scrollY === 0 depois de 3s do load
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForTimeout(3100);
    expect(await page.evaluate(() => window.scrollY), 'scrollY === 0 apos 3s em 390').toBe(0);

    // (d) 360, 390 e 1440 com scrollWidth === clientWidth
    for (const vp of [
      { name: '360', width: 360, height: 800 },
      { name: '390', width: 390, height: 844 },
      { name: '1440', width: 1440, height: 900 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(150);
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(metrics.scrollWidth, `${vp.name}: scrollWidth === clientWidth`).toBe(metrics.clientWidth);
    }

    // (f) R$ so com os precos confirmados (15/12/2026), sem parcelamento
    const currencyFound = await page.evaluate(() => ({
      valores: [...new Set(document.body.innerText.match(/R\$\s?[\d.]+(?:,\d{2})?/g) || [])].sort(),
      parcelado: /\b12x\b|parcel/i.test(document.body.innerText),
    }));
    expect(currencyFound).toEqual({ valores: ['R$ 29,90', 'R$ 299', 'R$ 49,90', 'R$ 499'], parcelado: false });

    // Cabecalho tem link Planos e rodape tem Termos e Privacidade
    await expect(page.locator('header nav a[href="#planos"]')).toHaveText('Planos');
    await expect(page.locator('footer a[href="/termos"]')).toBeVisible();
    await expect(page.locator('footer a[href="/privacidade"]')).toBeVisible();

    // (e) Botao principal leva a /pedir-acesso
    const primaryCta = page.locator('#topo [data-primary="true"]');
    await expect(primaryCta).toContainText('Pedir convite');
    await primaryCta.click();
    await page.waitForURL((url) => url.pathname === '/pedir-acesso');
    await expect(page.getByRole('heading', { name: 'Peça seu convite', level: 1 })).toBeVisible();
  });
});
