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
    test(`Landing em ${vp.name}: h1, sem overflow, scrollY 0 apos 3s, abas, teclado, imagens e perguntas`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.addInitScript(() => {
        window.__lcpEntries = [];
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              window.__lcpEntries.push({
                tag: entry.element?.tagName || '',
                inH1: Boolean(entry.element?.closest?.('h1')),
                size: entry.size,
              });
            }
          }).observe({ type: 'largest-contentful-paint', buffered: true });
        } catch {
          // navegador sem suporte
        }
      });

      const requestedImages = [];
      page.on('request', (req) => {
        if (req.url().includes('/landing/')) requestedImages.push(req.url());
      });
      await stubPorta(page);
      await page.goto('/');

      const h1 = page.locator('h1').first();
      await expect(h1).toBeVisible();
      await expect(h1).toContainText('Seu dia organizado.');
      await expect(h1).toContainText('Pela sua IA ou por você.');
      await expect(h1).toHaveCSS('opacity', '1');

      await assertNoHorizontalOverflow(page, `Landing ${vp.name}`);

      await page.waitForTimeout(3100);
      const scrollY = await page.evaluate(() => window.scrollY);
      expect(scrollY, `scrollY apos 3s em ${vp.name}`).toBe(0);

      // Conferencia de LCP antes de qualquer rolagem ou captura fullPage
      if (vp.width === 390) {
        const desktopImgs = requestedImages.filter((u) => u.includes('-desktop-'));
        expect(desktopImgs, '390 nunca baixa imagem de desktop').toEqual([]);

        const lcp = await page.evaluate(() => window.__lcpEntries.at(-1) || null);
        expect(lcp, 'LCP medido em 390').not.toBeNull();
        expect(lcp.tag === 'H1' || lcp.inH1, `LCP em 390 deve ser h1, veio ${JSON.stringify(lcp)}`).toBe(true);
      }

      // Conferencia de imagens: width/height, fetchpriority unico no topo, zero -desktop- em 390
      const imgAudit = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll('main img')];
        return imgs.map((img) => ({
          src: img.getAttribute('src') || '',
          width: img.getAttribute('width'),
          height: img.getAttribute('height'),
          fetchpriority: img.getAttribute('fetchpriority'),
          loading: img.getAttribute('loading'),
          decoding: img.getAttribute('decoding'),
          naturalWidth: img.naturalWidth,
          inHero: Boolean(img.closest('#topo')),
        }));
      });
      expect(imgAudit.length).toBeGreaterThanOrEqual(2);
      for (const img of imgAudit) {
        expect(img.width, `${img.src}: width`).toBeTruthy();
        expect(img.height, `${img.src}: height`).toBeTruthy();
        if (img.fetchpriority !== 'high') {
          expect(img.loading, `${img.src}: loading lazy`).toBe('lazy');
          expect(img.decoding, `${img.src}: decoding async`).toBe('async');
        }
      }
      const highPriorityImgs = imgAudit.filter((i) => i.fetchpriority === 'high');
      expect(highPriorityImgs).toHaveLength(1);
      expect(highPriorityImgs[0].inHero).toBe(true);
      expect(highPriorityImgs[0].naturalWidth).toBeGreaterThan(0);

      // Animacao CSS ativa no cartao da praxIA (no-preference)
      const motion = await page.evaluate(() => {
        const chunk = document.querySelector('.landing-praxia-chunk-1');
        const item = document.querySelector('.landing-praxia-item-0');
        return {
          chunkAnim: chunk ? getComputedStyle(chunk).animationName : 'none',
          itemAnim: item ? getComputedStyle(item).animationName : 'none',
        };
      });
      expect(motion.chunkAnim).not.toBe('none');
      expect(motion.itemAnim).not.toBe('none');

      // Troca de aba muda aria-selected e imagem; no celular rola so o conteiner horizontal
      const tabHoje = page.locator('#tab-hoje');
      const tabFinancas = page.locator('#tab-financas');
      const tabPraxia = page.locator('#tab-praxia');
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

      // Navegacao por setas do teclado nas abas
      await tabFinancas.focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('#tab-negocios')).toHaveAttribute('aria-selected', 'true');

      if (vp.width === 390) {
        // Centraliza a faixa de abas no viewport e dispara o toque no fim da faixa sem scrollIntoView da pagina.
        await page.locator('#por-dentro [role="tablist"]').evaluate((el) => {
          const top = el.getBoundingClientRect().top + window.scrollY - 120;
          window.scrollTo({ top, behavior: 'instant' });
        });
        const yBeforeTap = await page.evaluate(() => window.scrollY);
        await tabPraxia.dispatchEvent('click');
        await expect(tabPraxia).toHaveAttribute('aria-selected', 'true');
        await page.waitForTimeout(350);
        const scrollState = await page.evaluate(() => ({
          y: window.scrollY,
          stripLeft: document.querySelector('#por-dentro [role="tablist"]')?.scrollLeft ?? 0,
        }));
        expect(Math.abs(scrollState.y - yBeforeTap), 'toque em aba nao rola a pagina').toBeLessThanOrEqual(2);
        expect(scrollState.stripLeft, 'faixa horizontal rolou no celular').toBeGreaterThan(0);
      }

      // Perguntas: acordeao abre e fecha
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

  test('cartao da praxIA mostra estado final parado com prefers-reduced-motion: reduce', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubPorta(page);
    await page.goto('/');

    const state = await page.evaluate(() => {
      const ready = document.querySelector('.landing-praxia-status-ready');
      const busy = document.querySelector('.landing-praxia-status-busy');
      const items = [...document.querySelectorAll('.landing-praxia-item')];
      return {
        readyOpacity: ready ? getComputedStyle(ready).opacity : null,
        busyOpacity: busy ? getComputedStyle(busy).opacity : null,
        itemsOpacity: items.map((el) => getComputedStyle(el).opacity),
        itemsAnim: items.map((el) => getComputedStyle(el).animationName),
      };
    });
    expect(state.readyOpacity).toBe('1');
    expect(state.busyOpacity).toBe('0');
    expect(state.itemsOpacity).toEqual(['1', '1', '1']);
    expect(state.itemsAnim).toEqual(['none', 'none', 'none']);
  });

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
    await assertNoHorizontalOverflow(page, 'Landing 390 durante demoLoading');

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

  test('Experimentar com 403 demo_disabled esconde Experimentar e promove Pedir convite', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPorta(page, {
      demo: { status: 403, body: errorBody('demo_disabled', 'Desativada') },
    });
    await page.goto('/');
    await page.locator('#topo').getByRole('button', { name: 'Experimentar agora' }).click();
    await expect(page.getByRole('button', { name: /Experimentar/i })).toHaveCount(0);
    await expect(page.locator('#topo').getByRole('link', { name: 'Pedir convite' })).toHaveAttribute('data-primary', 'true');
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

test.describe('Frente B · Vitrine · Páginas públicas e /entrar (B2)', () => {
  test('/pedir-acesso: validacao local sem API, honeypot escondido, envio, sucesso, 503 e larguras', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const calls = await stubPorta(page);
    await page.goto('/pedir-acesso');

    await expect(page.getByRole('heading', { name: 'Peça seu convite', level: 1 })).toBeVisible();
    await assertNoHorizontalOverflow(page, '/pedir-acesso 360');
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/pedir-acesso 390');
    await page.setViewportSize({ width: 1440, height: 900 });
    await assertNoHorizontalOverflow(page, '/pedir-acesso 1440');
    await page.setViewportSize({ width: 390, height: 844 });

    // Armadilha website escondida de verdade
    const honeypot = await page.evaluate(() => {
      const input = document.querySelector('input[name="website"]');
      const wrapper = input?.parentElement;
      const rect = input?.getBoundingClientRect();
      return {
        exists: Boolean(input),
        tabIndex: input?.tabIndex,
        autoComplete: input?.getAttribute('autocomplete'),
        ariaHidden: wrapper?.getAttribute('aria-hidden'),
        offscreen: Boolean(rect && rect.right <= 0),
      };
    });
    expect(honeypot).toEqual({
      exists: true,
      tabIndex: -1,
      autoComplete: 'off',
      ariaHidden: 'true',
      offscreen: true,
    });

    // Validacao no navegador sem chamar a API
    await page.getByRole('button', { name: 'Pedir convite' }).click();
    await expect(page.getByText('Escreva seu nome, com 2 letras ou mais.')).toBeVisible();
    await expect(page.getByText('Deixe um e-mail ou WhatsApp para a gente responder.')).toBeVisible();
    expect(calls.filter((c) => c.key === 'accessRequest')).toEqual([]);

    // Envio valido com interests e website vazio
    await page.getByLabel('Seu nome').fill('Maria Souza');
    await page.getByLabel('E-mail ou WhatsApp').fill('maria@exemplo.com');
    await page.getByRole('button', { name: 'Rotina' }).click();
    await page.getByRole('button', { name: 'Dinheiro' }).click();
    await page.getByRole('button', { name: 'Pedir convite' }).click();

    await expect(page.getByRole('heading', { name: 'Pedido recebido.', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Experimentar agora' })).toBeVisible();

    const sent = calls.filter((c) => c.key === 'accessRequest');
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({
      name: 'Maria Souza',
      contact: 'maria@exemplo.com',
      interests: ['rotina', 'dinheiro'],
      website: '',
    });

    // 503 requests_full
    await stubPorta(page, {
      accessRequest: { status: 503, body: errorBody('requests_full', 'Fila cheia') },
    });
    await page.goto('/pedir-acesso');
    await page.getByLabel('Seu nome').fill('Maria Souza');
    await page.getByLabel('E-mail ou WhatsApp').fill('maria@exemplo.com');
    await page.getByRole('button', { name: 'Pedir convite' }).click();
    await expect(
      page.getByText('A fila de convites está cheia. Tente de novo em alguns dias.'),
    ).toBeVisible();
  });

  test('/convite/<token>: name_hint, usuario sugerido, weak_password do servidor, 404 e larguras', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const calls = await stubPorta(page, {
      checkInvite: {
        status: 200,
        body: { valid: true, name_hint: 'Maria', expires_at: '2026-12-18T15:00:00.000Z' },
      },
      acceptInvite: {
        status: 400,
        body: errorBody('weak_password', 'Senha fraca'),
      },
    });
    await page.goto('/convite/tok_teste_valido');

    await expect(page.getByRole('heading', { name: 'Você foi convidado para o Praxis', level: 1 })).toBeVisible();
    await assertNoHorizontalOverflow(page, '/convite 360');
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/convite 390');
    await page.setViewportSize({ width: 1440, height: 900 });
    await assertNoHorizontalOverflow(page, '/convite 1440');
    await page.setViewportSize({ width: 390, height: 844 });

    const nameInput = page.getByLabel('Como quer ser chamado?');
    const userInput = page.getByLabel('Usuário');
    const passInput = page.getByLabel('Senha', { exact: true });
    await expect(nameInput).toHaveValue('Maria');
    await expect(userInput).toHaveValue('maria');
    await expect(page.getByText('O convite vale até 18/12.')).toBeVisible();

    // Sugestao automatica acompanha o nome ate a pessoa editar o usuario manualmente
    await nameInput.fill('João Victor');
    await expect(userInput).toHaveValue('joao.victor');
    await userInput.fill('jota.custom');
    await nameInput.fill('Maria Clara');
    await expect(userInput).toHaveValue('jota.custom');

    // Mostrar e esconder senha
    const togglePass = page.getByRole('button', { name: 'Mostrar senha' });
    await togglePass.click();
    await expect(passInput).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Esconder senha' }).click();
    await expect(passInput).toHaveAttribute('type', 'password');

    // Mensagem de weak_password vinda do servidor (aceite de termos obrigatório libera o botão)
    await passInput.fill('1234567890');
    await expect(page.getByRole('button', { name: 'Criar meu acesso' })).toBeDisabled();
    await page.getByRole('checkbox').click();
    await page.getByRole('button', { name: 'Criar meu acesso' }).click();
    expect(calls.filter((c) => c.key === 'acceptInvite')).toHaveLength(1);
    await expect(page.getByText('A senha precisa de pelo menos 10 caracteres.')).toBeVisible();

    // 404 invite_invalid
    await stubPorta(page, {
      checkInvite: { status: 404, body: errorBody('invite_invalid', 'Inválido') },
    });
    await page.goto('/convite/tok_expirado');
    await expect(page.getByRole('heading', { name: 'Esse convite não vale mais', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Experimentar a demonstração' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Voltar para o início' })).toBeVisible();
    await assertNoHorizontalOverflow(page, '/convite 404 390');
  });

  test('/entrar mostra texto e links novos mantendo campos e sem overflow em 360, 390 e 1440', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await stubPorta(page);
    await page.goto('/entrar');

    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible();
    await expect(page.getByText('Use o usuário e a senha que você criou pelo convite.')).toBeVisible();
    await expect(page.getByLabel('Usuário')).toHaveAttribute('placeholder', 'seu usuário');
    await expect(page.getByText('Sem convite, deixe em branco e entre só com a senha.')).toBeVisible();
    await expect(page.getByText('Ainda não tem conta?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Experimentar sem cadastro' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Pedir convite' })).toHaveAttribute('href', '/pedir-acesso');
    await assertNoHorizontalOverflow(page, '/entrar 360');

    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, '/entrar 390');

    await page.setViewportSize({ width: 1440, height: 900 });
    await assertNoHorizontalOverflow(page, '/entrar 1440');
  });
});

test.describe('Frente B · Vitrine · Head, SEO e busca (B3)', () => {
  test('head, Open Graph, Twitter, canonical, JSON-LD, noscript, robots.txt e sitemap.xml sem violacao CSP', async ({ page }) => {
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__cspViolations.push(`${event.effectiveDirective}: ${event.blockedURI}`);
      });
    });
    await stubPorta(page);
    await page.goto('/');

    const title = 'Praxis · Seu dia organizado, pela sua IA ou por você';
    const description =
      'Tarefas, hábitos, foco e dinheiro num app só. Fale o que está na cabeça e a praxIA monta o seu dia. Teste sem cadastro.';

    await expect(page).toHaveTitle(title);
    expect(description.length).toBeLessThanOrEqual(155);

    const meta = await page.evaluate(() => {
      const getMeta = (sel) => document.querySelector(sel)?.getAttribute('content') || '';
      const ldScript = document.querySelector('script[type="application/ld+json"]');
      const noscript = document.querySelector('noscript');
      return {
        description: getMeta('meta[name="description"]'),
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
        ogTitle: getMeta('meta[property="og:title"]'),
        ogDescription: getMeta('meta[property="og:description"]'),
        ogImage: getMeta('meta[property="og:image"]'),
        ogUrl: getMeta('meta[property="og:url"]'),
        ogType: getMeta('meta[property="og:type"]'),
        ogLocale: getMeta('meta[property="og:locale"]'),
        twitterCard: getMeta('meta[name="twitter:card"]'),
        jsonLdRaw: ldScript?.textContent || '',
        noscriptHtml: noscript?.innerHTML || '',
        cspViolations: window.__cspViolations || [],
      };
    });

    expect(meta.description).toBe(description);
    expect(meta.canonical).toBe('https://dopraxis.vercel.app/');
    expect(meta.ogTitle).toBe(title);
    expect(meta.ogDescription).toBe(description);
    expect(meta.ogImage).toBe('https://dopraxis.vercel.app/landing/og.png');
    expect(meta.ogUrl).toBe('https://dopraxis.vercel.app/');
    expect(meta.ogType).toBe('website');
    expect(meta.ogLocale).toBe('pt_BR');
    expect(meta.twitterCard).toBe('summary_large_image');

    const ld = JSON.parse(meta.jsonLdRaw);
    expect(ld['@type']).toBe('SoftwareApplication');
    expect(ld.name).toBe('Praxis');
    expect(ld.applicationCategory).toBe('ProductivityApplication');
    expect(ld.operatingSystem).toBe('Web');
    expect(ld.inLanguage).toBe('pt-BR');
    expect(ld.description).toBe(description);
    expect(ld.offers).toBeUndefined();
    expect(ld.aggregateRating).toBeUndefined();

    expect(meta.noscriptHtml).toContain('Seu dia organizado.');
    expect(meta.noscriptHtml).toContain('Fale o que está na cabeça e a praxIA monta o seu dia');
    expect(meta.cspViolations).toEqual([]);

    const robotsRes = await page.request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    const robotsTxt = await robotsRes.text();
    expect(robotsTxt).toContain('User-agent: *');
    expect(robotsTxt).toContain('Allow: /');
    expect(robotsTxt).toContain('Sitemap: https://dopraxis.vercel.app/sitemap.xml');

    const sitemapRes = await page.request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).toContain('<loc>https://dopraxis.vercel.app/</loc>');
    expect(sitemapXml).toContain('<loc>https://dopraxis.vercel.app/pedir-acesso</loc>');
  });
});
