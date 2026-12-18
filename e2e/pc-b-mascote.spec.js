// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
const password = process.env.PRAXIS_E2E_PASSWORD;
const user2 = process.env.PRAXIS_E2E_USER2;
const pass2 = process.env.PRAXIS_E2E_PASSWORD2;

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const MAIN_ROUTES = [
  '/',
  '/habitos',
  '/tarefas',
  '/foco',
  '/financas',
  '/compras',
  '/metas',
  '/ideias',
  '/revisao-semanal',
  '/configuracoes',
  '/captura',
];

async function prepareSignedIn(page, creds = { password }) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const res = await page.request.post('/api/auth/login', { data: creds });
  expect(res.ok(), 'login local').toBeTruthy();
}

/**
 * Mede interseção entre o botão flutuante da PraxIA e controles da barra inferior / fixos / fim da rolagem.
 * Em 360/390, checa também se o FAB cobre qualquer controle (botão, campo ou item da barra) no topo ou no fim.
 */
async function assertFabClearance(page, { width, route }) {
  const fab = page.getByTestId('praxia-fab');
  await expect(fab, `${route} (${width}px): botão Abrir PraxIA visível`).toBeVisible();
  await expect(fab).toHaveAttribute('aria-label', 'Abrir PraxIA');

  const expectedSize = width >= 1024 ? 56 : 48;
  const box = await fab.boundingBox();
  expect(box, `${route} (${width}px): boundingBox do FAB`).not.toBeNull();
  expect(Math.round(box.width), `${route} (${width}px): largura do FAB`).toBe(expectedSize);
  expect(Math.round(box.height), `${route} (${width}px): altura do FAB`).toBe(expectedSize);

  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const fabEl = document.querySelector('[data-testid="praxia-fab"]');
    if (!fabEl) return { error: 'fab ausente' };
    const f = fabEl.getBoundingClientRect();
    const overlap = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;

    const navEl = document.querySelector('nav[aria-label="Navegação principal"]');
    const navRect = navEl ? navEl.getBoundingClientRect() : null;
    const navVisible = Boolean(navRect && navRect.width > 0 && navRect.height > 0 && getComputedStyle(navEl).display !== 'none');
    const overlapsNav = navVisible ? overlap(f, navRect) : false;

    const voiceEl = document.querySelector('[data-testid="voice-capture-fab"] > div');
    const voiceRect = voiceEl ? voiceEl.getBoundingClientRect() : null;
    const voiceVisible = Boolean(voiceRect && voiceRect.width > 0 && voiceRect.height > 0);
    const overlapsVoice = voiceVisible ? overlap(f, voiceRect) : false;

    const controls = [...document.querySelectorAll('button, a[href], input, textarea, select, [role="button"], [role="radio"]')];
    const coveredFixed = [];
    for (const el of controls) {
      if (el === fabEl || fabEl.contains(el)) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (!overlap(f, r)) continue;
      // Verifica se é controle fixo/sticky ou da barra
      let cur = el;
      let isAnchored = false;
      while (cur && cur !== document.body) {
        const pos = getComputedStyle(cur).position;
        if (pos === 'fixed' || pos === 'sticky') {
          isAnchored = true;
          break;
        }
        cur = cur.parentElement;
      }
      if (isAnchored) {
        coveredFixed.push(`${el.tagName} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 32)}"`);
      }
    }

    return {
      scrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      fabInsideViewport: f.left >= 0 && f.top >= 0 && f.right <= window.innerWidth + 1 && f.bottom <= window.innerHeight + 1,
      navVisible,
      overlapsNav,
      fabAboveNav: navVisible ? f.bottom <= navRect.top + 1 : true,
      voiceVisible,
      overlapsVoice,
      coveredFixed,
    };
  });

  expect(metrics.scrollWidth, `${route} (${width}px): sem rolagem lateral`).toBeLessThanOrEqual(metrics.innerWidth);
  expect(metrics.fabInsideViewport, `${route} (${width}px): FAB dentro da tela`).toBe(true);
  expect(metrics.overlapsNav, `${route} (${width}px): FAB não sobrepõe barra inferior`).toBe(false);
  expect(metrics.fabAboveNav, `${route} (${width}px): FAB fica acima da barra inferior`).toBe(true);
  expect(metrics.overlapsVoice, `${route} (${width}px): FAB não sobrepõe botão de voz`).toBe(false);
  expect(metrics.coveredFixed, `${route} (${width}px): FAB não cobre controles fixos/sticky`).toEqual([]);

  if (width >= 1024 && route !== '/captura') {
    expect(metrics.voiceVisible, `${route} (${width}px): botão de voz visível no desktop`).toBe(true);
  }

  // Rola até o fim da página e garante que nenhum controle do final fica preso debaixo do FAB
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(100);
  const coveredAtBottom = await page.evaluate(() => {
    const fabEl = document.querySelector('[data-testid="praxia-fab"]');
    if (!fabEl) return [];
    const f = fabEl.getBoundingClientRect();
    const overlap = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
    const controls = [...document.querySelectorAll('main button, main a[href], main input, main textarea, main select, main [role="radio"]')];
    const hits = [];
    for (const el of controls) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (overlap(f, r)) {
        hits.push(`${el.tagName} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 32)}"`);
      }
    }
    return hits;
  });
  expect(coveredAtBottom, `${route} (${width}px): nenhum controle no fim da página fica preso sob o FAB`).toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 0));
}

test.beforeAll(async ({ request }) => {
  await request.post('/api/auth/login', { data: { password } });
  await request.post('/api/habits', { data: { title: 'Beber água' } });
  await request.post('/api/tasks', { data: { title: 'Revisar entrega', date: today } });
});

test('botão flutuante some na Landing deslogada, no login e na tela de convite', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const publicRoute of ['/', '/entrar', '/convite/convite-teste']) {
    await page.goto(publicRoute);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(300);
    await expect(page.getByTestId('praxia-fab'), `FAB oculto em ${publicRoute}`).toHaveCount(0);
  }
});

for (const vp of [
  { width: 360, height: 780 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`botão Abrir PraxIA visível em todas as rotas principais em ${vp.width}px sem cobrir controles`, async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize(vp);
    await prepareSignedIn(page);

    for (const route of MAIN_ROUTES) {
      await page.goto(route);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(250);
      await assertFabClearance(page, { width: vp.width, route });
    }

    expect(consoleErrors, `sem erros de console (${vp.width}px)`).toEqual([]);
    expect(pageErrors, `sem erros de página (${vp.width}px)`).toEqual([]);
  });
}

test('toque abre a conversa com mascote grande, estados parado -> pensando -> comemorando (1,5s) -> parado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareSignedIn(page);

  let releasePending = null;
  await page.route('**/api/praxia/chat', async (route) => {
    const body = route.request().postDataJSON();
    if (body?.confirm) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          reply: 'Pronto, concluí a tarefa.',
          route: 'confirm',
          actions: [{ status: 'done', tool: 'praxis.tasks.set_status', label: 'Tarefa concluída', summary: 'Revisar entrega', link: '/tarefas' }],
          usage: { used_today: 1, limit_today: 10, resets_at: `${today}T03:00:00.000Z` },
        }),
      });
    }
    await new Promise((resolve) => { releasePending = resolve; });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        reply: 'Posso marcar essa tarefa como concluída?',
        route: 'chat',
        actions: [{
          status: 'pending',
          tool: 'praxis.tasks.set_status',
          label: 'Concluir tarefa',
          summary: 'Concluir a tarefa "Revisar entrega".',
          action_id: 'act_mascote_01',
          expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        }],
        usage: { used_today: 1, limit_today: 10, resets_at: `${today}T03:00:00.000Z` },
      }),
    });
  });

  await page.goto('/');
  const fab = page.getByRole('button', { name: 'Abrir PraxIA', exact: true });
  await expect(fab).toBeVisible();
  await fab.click();

  const drawer = page.getByTestId('praxia-drawer');
  await expect(drawer).toBeVisible();
  const mascot = drawer.getByTestId('praxia-drawer-mascot');
  await expect(mascot).toBeVisible();
  await expect(mascot).toHaveAttribute('data-estado', 'parado');

  const mascotBox = await mascot.boundingBox();
  expect(mascotBox?.width ?? 0, 'mascote grande no topo da gaveta').toBeGreaterThanOrEqual(64);

  // Confere que a gaveta não mostra barra de rolagem, não corta texto dos chips e não tem travessão
  const drawerAudit = await drawer.evaluate((el) => {
    const scroller = el.querySelector('.overflow-y-auto');
    const chips = [...el.querySelectorAll('[data-praxia-chip]')];
    const clippedChips = chips
      .filter((btn) => btn.scrollWidth > btn.clientWidth + 1)
      .map((btn) => btn.textContent?.trim());
    const text = el.innerText || '';
    const dashMatch = text.match(/.{0,15}[\u2014\u2013].{0,15}/);
    return {
      scrollbarHidden: scroller ? getComputedStyle(scroller).scrollbarWidth === 'none' : false,
      horizontalOverflow: scroller ? scroller.scrollWidth > scroller.clientWidth + 1 : false,
      clippedChips,
      dash: dashMatch ? dashMatch[0] : null,
    };
  });
  expect(drawerAudit.scrollbarHidden, 'gaveta sem barra de rolagem visível').toBe(true);
  expect(drawerAudit.horizontalOverflow, 'gaveta sem transbordo horizontal').toBe(false);
  expect(drawerAudit.clippedChips, 'nenhum chip com texto cortado em 390px').toEqual([]);
  expect(drawerAudit.dash, 'gaveta sem travessão').toBeNull();

  // Envia mensagem e confere transição para "pensando"
  const input = drawer.getByTestId('praxia-drawer-input');
  await input.fill('Pode concluir Revisar entrega');
  await input.press('Enter');

  await expect(mascot).toHaveAttribute('data-estado', 'pensando');
  await expect(drawer.getByTestId('praxia-thinking')).toContainText('PraxIA pensando');

  // Libera resposta -> volta a "parado" e exibe botão Confirmar
  releasePending?.();
  await expect(mascot).toHaveAttribute('data-estado', 'parado');
  const confirmBtn = drawer.getByRole('button', { name: 'Confirmar' });
  await expect(confirmBtn).toBeVisible();

  // Confirma ação -> entra em "comemorando" e volta para "parado" após ~1,5 s
  await confirmBtn.click();
  await expect(mascot).toHaveAttribute('data-estado', 'comemorando');
  await expect(mascot).toHaveAttribute('data-estado', 'parado', { timeout: 3500 });

  // Sem overflow horizontal na gaveta
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test('Configurações › Aparência troca o mascote por conta sem colisão de IDs SVG, e sem PraxIA explica no lugar', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareSignedIn(page);

  await page.goto('/configuracoes');
  const picker = page.getByTestId('praxia-mascot-picker');
  await expect(picker).toBeVisible();
  await expect(picker).toContainText('Provisório');

  // Confere que múltiplos SVGs inline na mesma tela não colidem nenhum atributo id
  const duplicateIds = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('svg [id]')].map((el) => el.getAttribute('id'));
    const seen = new Set();
    const dupes = [];
    for (const id of ids) {
      if (seen.has(id)) dupes.push(id);
      seen.add(id);
    }
    return { total: ids.length, dupes };
  });
  expect(duplicateIds.total).toBeGreaterThanOrEqual(15);
  expect(duplicateIds.dupes, 'zero colisão de IDs SVG com vários mascotes na mesma tela').toEqual([]);

  // Escolhe Íris (opcao-2) e confirma que o FAB muda e persiste no reload
  await picker.locator('[data-mascot-option="opcao-2"]').click();
  await expect(page.getByTestId('praxia-fab').locator('[data-praxia-mascot="opcao-2"]').first()).toBeAttached();
  await page.reload();
  await expect(page.getByTestId('praxia-fab').locator('[data-praxia-mascot="opcao-2"]').first()).toBeAttached();

  // Conta sem PraxIA (módulo desligado em Configurações): botão flutuante some e /praxis-ia explica no lugar
  await page.evaluate(() => {
    const account = localStorage.getItem('praxis:account');
    if (account) {
      const key = `praxis:modules:${account}`;
      const cur = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.setItem(key, JSON.stringify({ ...cur, 'praxis-ia': false }));
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('praxia-fab')).toHaveCount(0);
  await page.goto('/praxis-ia');
  await expect(page.getByTestId('praxia-unavailable')).toBeVisible();
  await expect(page.getByTestId('praxia-unavailable')).toContainText('desativada');

  // Segunda conta não herda a escolha da primeira
  await context.clearCookies();
  await prepareSignedIn(page, { username: user2, password: pass2 });
  await page.goto('/');
  await expect(page.getByTestId('praxia-fab').locator('[data-praxia-mascot="opcao-1"]').first()).toBeAttached();
});
