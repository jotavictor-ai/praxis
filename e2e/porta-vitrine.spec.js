// @ts-check
import { test, expect } from '@playwright/test';
import { errorBody, PORTA, stubPorta } from './porta-stubs.js';

const IS_LOCAL_BASE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(process.env.PRAXIS_E2E_BASE || '');
test.skip(
  process.env.PRAXIS_E2E_LOCAL_STACK !== '1' && !IS_LOCAL_BASE,
  'Requer base local (PRAXIS_E2E_BASE=http://127.0.0.1:4273 ou pilha local). Nunca contra produção.',
);

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label}: rolagem horizontal`).toBeLessThanOrEqual(0);
}

test.describe('Frente B · Vitrine · Landing (B1)', () => {
  for (const vp of [
    { name: '390', width: 390, height: 844 },
    { name: '1440', width: 1440, height: 900 },
  ]) {
    test(`Landing em ${vp.name}: h1, sem overflow, scrollY 0 apos 3s, abas, planos, teclado, imagens e perguntas`, async ({ page }) => {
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

      // Botao principal leva a /pedir-acesso; Experimentar agora segue como segundo botao
      const primaryInvite = page.locator('#topo').getByRole('link', { name: 'Pedir convite' });
      await expect(primaryInvite).toBeVisible();
      await expect(primaryInvite).toHaveAttribute('data-primary', 'true');
      await expect(primaryInvite).toHaveAttribute('href', '/pedir-acesso');
      await expect(page.locator('#topo').getByRole('button', { name: 'Experimentar agora' })).toBeVisible();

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

      // Animacoes CSS ativas no Topo em no-preference (pelo menos 3 nos)
      const motion = await page.evaluate(() => {
        const selectors = [
          '.landing-hero-line-1',
          '.landing-hero-stroke-path',
          '.landing-float-badge',
          '.landing-cta-sheen',
        ];
        return selectors.map((sel) => {
          const el = document.querySelector(sel);
          return { sel, anim: el ? getComputedStyle(el).animationName : 'none' };
        });
      });
      const activeCount = motion.filter((m) => m.anim && m.anim !== 'none').length;
      expect(activeCount, `nos animados ativos: ${JSON.stringify(motion)}`).toBeGreaterThanOrEqual(3);

      // Troca de aba muda aria-selected, direcao e imagem; no celular rola so o conteiner horizontal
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

      // Secao Planos com os precos confirmados (15/12/2026), Free, Pro (destaque) e Business; CTA segue Pedir convite
      const planos = page.locator('#planos');
      await expect(planos.locator('[data-plan-id="free"]')).toBeVisible();
      await expect(planos.locator('[data-plan-id="pro"]')).toBeVisible();
      await expect(planos.locator('[data-plan-id="business"]')).toBeVisible();
      await expect(planos.getByTestId('landing-price-free')).toContainText('Grátis');
      await expect(planos.getByTestId('landing-price-pro')).toContainText('R$ 29,90/mês');
      await expect(planos.getByTestId('landing-price-pro')).toContainText('ou R$ 299 por ano, à vista');
      await expect(planos.getByTestId('landing-price-business')).toContainText('R$ 49,90/mês');
      await expect(planos.getByTestId('landing-price-business')).toContainText('ou R$ 499 por ano, à vista');
      await expect(planos.locator('article a')).toHaveCount(3);
      for (const link of await planos.locator('article a').all()) {
        await expect(link).toHaveText('Pedir convite');
        await expect(link).toHaveAttribute('href', '/pedir-acesso');
      }
      await expect(planos.getByTestId('plans-footnote')).toHaveText(
        'No beta, quem tem convite usa tudo sem pagar. A cobrança começa quando os planos pagos abrirem.',
      );

      // Perguntas: acordeao abre, fecha e traz as 2 perguntas novas
      const firstQuestion = page.getByRole('button', { name: 'Preciso criar conta para testar?' });
      await expect(firstQuestion).toHaveAttribute('aria-expanded', 'false');
      await firstQuestion.click();
      await expect(firstQuestion).toHaveAttribute('aria-expanded', 'true');
      await expect(
        page.getByText('Não. O botão Experimentar abre uma conta de exemplo só sua, com dados inventados.'),
      ).toBeVisible();
      await firstQuestion.click();
      await expect(firstQuestion).toHaveAttribute('aria-expanded', 'false');

      const priceQuestion = page.getByRole('button', { name: 'Quanto vai custar?' });
      await priceQuestion.click();
      await expect(page.getByText('O Free é de graça. O Pro custa R$ 29,90 por mês ou R$ 299 por ano à vista')).toBeVisible();

      const deleteQuestion = page.getByRole('button', { name: 'Posso apagar minha conta?' });
      await deleteQuestion.click();
      await expect(page.locator('#perguntas a[href="/termos"]')).toBeVisible();
      await expect(page.locator('#perguntas a[href="/privacidade"]')).toBeVisible();

      // R$ so nos cartoes de planos e na resposta de preco; nenhum valor fora do catalogo, nenhum parcelamento
      const valores = await page.evaluate(() => [...new Set(document.body.innerText.match(/R\$\s?[\d.]+(?:,\d{2})?/g) || [])].sort());
      expect(valores, 'so os precos confirmados na Landing').toEqual(['R$ 29,90', 'R$ 299', 'R$ 49,90', 'R$ 499']);
      const parcelado = await page.evaluate(() => /\b12x\b|parcel/i.test(document.body.innerText));
      expect(parcelado, 'sem anual parcelado').toBe(false);

      if (vp.width === 390) {
        await page.setViewportSize({ width: 360, height: 800 });
        await assertNoHorizontalOverflow(page, 'Landing 360');
      }
    });
  }

  test('momento-chave e contadores mostram estado final parado com prefers-reduced-motion: reduce', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubPorta(page);
    await page.goto('/');

    await expect(page.getByTestId('key-moment-status')).toHaveText('Pronto');
    await expect(page.getByTestId('key-moment-count-number')).toHaveText('3');
    await expect(page.getByTestId('km-timeline-item-carla')).toHaveAttribute('data-checked', 'true');
    await expect(page.getByTestId('hero-stat-habits')).toHaveText('2/5');
    await expect(page.getByTestId('hero-stat-streak')).toHaveText('11 dias');

    const infiniteAnims = await page.evaluate(() => {
      const offenders = [];
      for (const el of document.querySelectorAll('*')) {
        const cs = getComputedStyle(el);
        if (cs.animationName !== 'none' && cs.animationIterationCount === 'infinite') {
          offenders.push(`${el.tagName}.${el.className}: ${cs.animationName}`);
        }
      }
      return offenders;
    });
    expect(infiniteAnims, 'nenhuma animacao infinita com reduced-motion').toEqual([]);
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

  test('Experimentar com 403 demo_disabled esconde Experimentar e mantem Pedir convite principal', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPorta(page, {
      demo: { status: 403, body: errorBody('demo_disabled', 'Desativada') },
    });
    await page.goto('/');
    await page.locator('#topo').getByRole('button', { name: 'Experimentar agora' }).click();
    await expect(page.getByRole('button', { name: /Experimentar/i })).toHaveCount(0);
    await expect(page.locator('#topo').getByRole('link', { name: 'Pedir convite' })).toHaveAttribute('data-primary', 'true');
  });

  test('publicDemo falso esconde Experimentar e mantem Pedir convite principal', async ({ page }) => {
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

    await page.getByRole('button', { name: 'Pedir convite' }).click();
    await expect(page.getByText('Escreva seu nome, com 2 letras ou mais.')).toBeVisible();
    await expect(page.getByText('Deixe um e-mail ou WhatsApp para a gente responder.')).toBeVisible();
    expect(calls.filter((c) => c.key === 'accessRequest')).toEqual([]);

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

    await nameInput.fill('João Victor');
    await expect(userInput).toHaveValue('joao.victor');
    await userInput.fill('jota.custom');
    await nameInput.fill('Maria Clara');
    await expect(userInput).toHaveValue('jota.custom');

    const togglePass = page.getByRole('button', { name: 'Mostrar senha' });
    await togglePass.click();
    await expect(passInput).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Esconder senha' }).click();
    await expect(passInput).toHaveAttribute('type', 'password');

    await passInput.fill('1234567890');
    await expect(page.getByRole('button', { name: 'Criar meu acesso' })).toBeDisabled();
    await page.getByRole('checkbox').click();
    await page.getByRole('button', { name: 'Criar meu acesso' }).click();
    expect(calls.filter((c) => c.key === 'acceptInvite')).toHaveLength(1);
    await expect(page.getByText('A senha precisa de pelo menos 10 caracteres.')).toBeVisible();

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
  test('head, Open Graph, Twitter, canonical, JSON-LD, noscript, robots.txt e sitemap.xml em onepraxis.app sem violacao CSP', async ({ page }) => {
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
      'Tarefas, hábitos, foco e dinheiro num app só. Fale o que está na cabeça e a PraxIA monta o seu dia. Teste sem cadastro.';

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
        twitterImage: getMeta('meta[name="twitter:image"]'),
        jsonLdRaw: ldScript?.textContent || '',
        noscriptHtml: noscript?.innerHTML || '',
        cspViolations: window.__cspViolations || [],
      };
    });

    expect(meta.description).toBe(description);
    expect(meta.canonical).toBe('https://onepraxis.app/');
    expect(meta.ogTitle).toBe(title);
    expect(meta.ogDescription).toBe(description);
    expect(meta.ogImage).toBe('https://onepraxis.app/landing/og.png');
    expect(meta.ogUrl).toBe('https://onepraxis.app/');
    expect(meta.ogType).toBe('website');
    expect(meta.ogLocale).toBe('pt_BR');
    expect(meta.twitterCard).toBe('summary_large_image');
    expect(meta.twitterImage).toBe('https://onepraxis.app/landing/og.png');

    const ld = JSON.parse(meta.jsonLdRaw);
    expect(ld['@type']).toBe('SoftwareApplication');
    expect(ld.name).toBe('Praxis');
    expect(ld.applicationCategory).toBe('ProductivityApplication');
    expect(ld.operatingSystem).toBe('Web');
    expect(ld.inLanguage).toBe('pt-BR');
    expect(ld.url).toBe('https://onepraxis.app/');
    expect(ld.description).toBe(description);
    expect(ld.offers.map((/** @type {{ name: string, price: string, priceCurrency: string }} */ o) => [o.name, o.price, o.priceCurrency])).toEqual([
      ['Free', '0', 'BRL'],
      ['Pro mensal', '29.90', 'BRL'],
      ['Pro anual à vista', '299.00', 'BRL'],
      ['Business mensal', '49.90', 'BRL'],
      ['Business anual à vista', '499.00', 'BRL'],
    ]);
    expect(ld.aggregateRating).toBeUndefined();

    expect(meta.noscriptHtml).toContain('Seu dia organizado.');
    expect(meta.noscriptHtml).toContain('Fale o que está na cabeça e a PraxIA monta o seu dia');
    expect(meta.noscriptHtml).toContain('Quanto vai custar?');
    expect(meta.noscriptHtml).toContain('Posso apagar minha conta?');
    expect(meta.cspViolations).toEqual([]);

    const robotsRes = await page.request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    const robotsTxt = await robotsRes.text();
    expect(robotsTxt).toContain('User-agent: *');
    expect(robotsTxt).toContain('Allow: /');
    expect(robotsTxt).toContain('Sitemap: https://onepraxis.app/sitemap.xml');

    const sitemapRes = await page.request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).toContain('<loc>https://onepraxis.app/</loc>');
    expect(sitemapXml).toContain('<loc>https://onepraxis.app/pedir-acesso</loc>');
    expect(sitemapXml).toContain('<loc>https://onepraxis.app/termos</loc>');
    expect(sitemapXml).toContain('<loc>https://onepraxis.app/privacidade</loc>');
  });
});
