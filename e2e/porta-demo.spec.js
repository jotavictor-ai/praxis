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

const MOBILE_TOUR_VIEWPORTS = [
  { name: '390x844', viewport: { width: 390, height: 844 }, mobile: true },
  { name: '390x740', viewport: { width: 390, height: 740 }, mobile: true },
  { name: '375x667', viewport: { width: 375, height: 667 }, mobile: true },
];

const TOUR_FLOW_STEPS = [
  { n: 1, path: '/', target: 'hoje-agora', title: 'Isto é o Hoje' },
  { n: 2, path: '/habitos', target: 'habitos-lista', title: 'Hábitos com sequência' },
  { n: 3, path: '/tarefas', target: 'tarefas-lista', title: 'Tarefas do dia e da semana' },
  { n: 4, path: '/financas', target: 'financas-caixa', title: 'Quanto dá para gastar' },
  { n: 5, path: '/negocios', target: 'negocios-visao', title: 'Clientes num painel só' },
  { n: 6, path: '/praxis-ia', target: 'praxia-perguntas', title: 'Pergunte sobre a semana' },
];

async function seedDemoLikeData(page) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
  const existingTasks = await (await page.request.get('/api/tasks?limit=10')).json();
  if (!Array.isArray(existingTasks) || existingTasks.length === 0) {
    const tasks = [
      { title: 'Aprovar 2 peças de conteúdo na fila editorial', description: 'Revisar roteiros pendentes para liberar produção.', date: today, time: '11:00', priority: 'high', category: 'pessoal', duration_minutes: 25 },
      { title: 'Revisar contas que esfriaram no CRM', description: 'Priorizar 3 contas do Radar Quem Esfriou.', date: today, time: '14:00', priority: 'high', category: 'estudo', duration_minutes: 30 },
      { title: 'Conferir fluxo de caixa e vencimentos da semana', description: 'Validar fatura aberta e despesas fixas.', date: today, time: '16:00', priority: 'medium', category: 'pessoal', duration_minutes: 20 },
      { title: 'Leitura técnica: arquitetura de integrações (25 min)', date: today, time: '19:30', priority: 'low', category: 'estudo', duration_minutes: 25 },
      { title: 'Preparar resumo semanal de entregas', date: today, time: '20:00', priority: 'medium', category: 'trabalho', duration_minutes: 20 },
      { title: 'Organizar prioridades de amanhã', date: today, time: '21:00', priority: 'low', category: 'rotina', duration_minutes: 15 },
    ];
    for (const task of tasks) {
      const res = await page.request.post('/api/tasks', { data: { status: 'pending', source: 'manual', ...task } });
      expect(res.ok(), `semente de tarefa falhou (${res.status()})`).toBeTruthy();
    }
  }
  const existingHabits = await (await page.request.get('/api/habits')).json();
  if (!Array.isArray(existingHabits) || existingHabits.length === 0) {
    const habits = [
      { title: 'Definir as 3 prioridades do dia', category: 'rotina', preferred_time: '07:45' },
      { title: 'Mobilidade e sol pela manhã (10 min)', category: 'saude', preferred_time: '08:00' },
      { title: 'Beber 3L de água', category: 'saude', target_value: 3, unit: 'L', quick_increment: 0.5, preferred_time: '12:00' },
      { title: 'Leitura focada (20 min)', category: 'estudo', preferred_time: '19:00' },
      { title: 'Revisar pendências e desligar telas', category: 'rotina', preferred_time: '21:45' },
      { title: 'Alongamento rápido no fim da tarde', category: 'saude', preferred_time: '17:30' },
    ];
    for (const habit of habits) {
      const res = await page.request.post('/api/habits', { data: habit });
      expect(res.ok(), `semente de hábito falhou (${res.status()})`).toBeTruthy();
    }
  }
}

/**
 * Abre autenticação de demonstração: usa POST /api/auth/demo (conta demo real, sem stubs)
 * quando disponível no servidor; na pilha isolada sem Frente A, recorre à sessão local + patchMe
 * com massa equivalente de tarefas e hábitos.
 */
async function prepareMobileDemoAuth(browser) {
  const setup = await browser.newContext({
    baseURL: BASE,
    viewport: PHONE.viewport,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  try {
    const configRes = await setup.request.get('/api/auth/config');
    expect(configRes.ok(), `GET /api/auth/config falhou (${configRes.status()})`).toBeTruthy();
    const authConfig = await configRes.json();
    if (authConfig?.publicDemo) {
      const demoRes = await setup.request.post('/api/auth/demo', { data: {} });
      expect(demoRes.ok(), `POST /api/auth/demo falhou (${demoRes.status()})`).toBeTruthy();
      const cookies = await setup.cookies();
      return { realDemo: true, cookies };
    }
    const page = await setup.newPage();
    await page.goto('/entrar');
    await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
    await page.getByLabel('Senha').fill(PASSWORD);
    await page.getByRole('button', { name: /Entrar/i }).click();
    await expect(page.getByLabel('Senha')).toHaveCount(0);
    await seedDemoLikeData(page);
    const cookies = await setup.cookies();
    return { realDemo: false, cookies };
  } finally {
    await setup.close();
  }
}

async function measureTourStepGeometry(page, target, includeConcluir) {
  return page.evaluate(({ selector, checkConcluir }) => {
    let headerBottom = 0;
    for (const el of document.querySelectorAll('header')) {
      if (el.closest('main')) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (style.position !== 'sticky' && style.position !== 'fixed') continue;
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.top <= 8 && rect.bottom > headerBottom) {
        headerBottom = rect.bottom;
      }
    }
    const cardEl = document.querySelector('[data-testid="demo-tour-card"]');
    const targetEl = document.querySelector(selector);
    const concluirEl = checkConcluir ? document.querySelector(`${selector} [data-testid="now-complete"]`) : null;
    const cardRect = cardEl?.getBoundingClientRect() || null;
    const targetRect = targetEl?.getBoundingClientRect() || null;
    const concluirRect = concluirEl?.getBoundingClientRect() || null;
    return {
      scrollY: window.scrollY,
      maxScrollY: Math.max(0, (document.scrollingElement || document.documentElement).scrollHeight - window.innerHeight),
      headerBottom,
      cardTop: cardRect ? cardRect.top : null,
      cardBottom: cardRect ? cardRect.bottom : null,
      targetTop: targetRect ? targetRect.top : null,
      targetBottom: targetRect ? targetRect.bottom : null,
      targetHeight: targetRect ? targetRect.height : null,
      concluir: concluirRect ? { top: concluirRect.top, bottom: concluirRect.bottom } : null,
    };
  }, { selector: `[data-tour="${target}"]`, checkConcluir: includeConcluir });
}

async function waitForTourGeometrySettled(page, target, includeConcluir) {
  let prev = null;
  let stableCount = 0;
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const curr = await measureTourStepGeometry(page, target, includeConcluir);
    const ready = curr.cardTop !== null && curr.targetTop !== null && (!includeConcluir || curr.concluir !== null);
    if (ready && prev) {
      const moved = Math.abs(curr.scrollY - prev.scrollY)
        + Math.abs(curr.targetTop - prev.targetTop)
        + Math.abs(curr.targetHeight - prev.targetHeight)
        + Math.abs(curr.cardTop - prev.cardTop);
      if (moved <= 1) {
        stableCount += 1;
        if (stableCount >= 3) return curr;
      } else {
        stableCount = 0;
      }
    }
    prev = curr;
    await page.waitForTimeout(100);
  }
  return measureTourStepGeometry(page, target, includeConcluir);
}

test('no celular (390x844, 390x740 e 375x667), o cartão do tour não cobre o alvo destacado nem o botão Concluir', async ({ browser }) => {
  test.setTimeout(180_000);
  const auth = await prepareMobileDemoAuth(browser);

  for (const size of MOBILE_TOUR_VIEWPORTS) {
    const context = await browser.newContext({
      baseURL: BASE,
      viewport: size.viewport,
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      timezoneId: 'America/Fortaleza',
      locale: 'pt-BR',
    });
    await context.addInitScript(() => localStorage.setItem('praxis:pwa-install-dismissed', '1'));
    await context.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
    await context.addCookies(auth.cookies);

    const page = await context.newPage();
    try {
      if (!auth.realDemo) {
        const expiresAt = new Date(Date.now() + 3 * 3600_000).toISOString();
        await patchMe(page, {
          is_demo: true,
          demo_expires_at: expiresAt,
          onboarding: { status: 'demo', first_steps: 'hidden' },
        });
      }

      await page.goto('/');
      const card = page.getByTestId('demo-tour-card');
      await expect(card, `${size.name}: cartão do tour abre`).toBeVisible({ timeout: 20_000 });

      for (const step of TOUR_FLOW_STEPS) {
        const label = `${size.name} passo ${step.n} (${step.target})`;
        await expect.poll(() => new URL(page.url()).pathname, { message: `${label}: rota correta` }).toBe(step.path);
        await expect(card, `${label}: contador do passo`).toContainText(`${step.n} de 6`);
        await expect(card.getByRole('heading', { name: step.title }), `${label}: título do passo`).toBeVisible();
        await expectSpotlightOn(page, step.target);

        if (step.n === 1) {
          await expect(page.locator('[data-tour="hoje-agora"] [data-testid="now-complete"]'), `${label}: botão Concluir renderizado`).toBeVisible({ timeout: 15_000 });
        }

        const geom = await waitForTourGeometrySettled(page, step.target, step.n === 1);
        expect(geom.headerBottom, `${label}: cabeçalho fixo medido`).toBeGreaterThan(0);
        expect(geom.cardTop, `${label}: topo do cartão abaixo do cabeçalho`).toBeGreaterThan(geom.headerBottom);

        const available = geom.cardTop - geom.headerBottom;
        if (geom.targetHeight <= available - 16) {
          expect(geom.targetTop, `${label}: alvo começa abaixo do cabeçalho fixo`).toBeGreaterThanOrEqual(geom.headerBottom - 1);
          expect(geom.targetBottom, `${label}: alvo termina acima do cartão do tour`).toBeLessThanOrEqual(geom.cardTop + 1);
        } else {
          expect(geom.targetTop, `${label}: topo do alvo longo abaixo do cabeçalho fixo`).toBeGreaterThanOrEqual(geom.headerBottom - 1);
          // Fim da página: a rolagem acaba antes de o topo chegar ao cabeçalho (Hábitos em 390x844 com a
          // semente completa: rolagem 345 de 345). Aí basta o topo seguir visível com folga acima do cartão.
          if (geom.scrollY >= geom.maxScrollY - 1) {
            expect(geom.targetTop, `${label}: no fim da página, o alvo longo segue visível acima do cartão`).toBeLessThanOrEqual(geom.cardTop - 120);
          } else {
            expect(geom.targetTop, `${label}: topo do alvo longo visível logo abaixo do cabeçalho`).toBeLessThanOrEqual(geom.headerBottom + 32);
          }
        }

        if (step.n === 1) {
          expect(geom.concluir, `${label}: botão Concluir presente`).not.toBeNull();
          expect(geom.concluir.top, `${label}: botão Concluir abaixo do cabeçalho`).toBeGreaterThanOrEqual(geom.headerBottom - 1);
          expect(geom.concluir.bottom, `${label}: cartão não cobre botão Concluir`).toBeLessThanOrEqual(geom.cardTop + 1);
        }

        const nextButton = card.getByRole('button', { name: step.n === 6 ? 'Terminar' : 'Próximo' });
        await nextButton.click();
      }
    } finally {
      await context.close();
    }
  }
});
