// Negócios › Infra (Mission Control, fase 4B): aba Infra, bloco da visão geral e Saúde no detalhe.
// Parte de banco vazio e cria a própria massa: cliente e negócio pela API de negócios, monitores e
// leituras pelo lote do Argos. Grava dados, então roda só na pilha descartável:
//   npm run build && node scripts/e2e-local-stack.mjs -- npx playwright test e2e/negocios-infra.spec.js
// A pilha sobe a API com uma chave própria de teste e a repassa aqui em PRAXIS_E2E_API_KEY: o lote sai como o
// Argos manda (Bearer + X-Praxis-Actor: argos). Sem chave no ambiente, o lote sai pela sessão.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, request as playwrightRequest } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const ARGOS_KEY = process.env.PRAXIS_E2E_API_KEY || '';
const PRINTS = path.resolve('.agent-context/prints');

const CLIENT = 'Rede Vidal E2E';
const CLIENT_2 = 'CDL Balsas E2E';
const DEAL = 'Atendimento Rise';
const DEAL_2 = 'Site institucional';
const NO_READING = 'A saúde dos serviços entra quando o Argos começar a enviar.';

const SERVER = { key: 'servidor:hermes', name: 'VPS Hermes' };
const AGENT = { key: 'agente:rise', name: 'Agente Rise' };
const DB = { key: 'banco:praxis', name: 'Banco da Praxis' };
const SITE = { key: 'site:cdl-balsas', name: 'Site CDL Balsas' };
const BACKUP = { key: 'backup:diario', name: 'Backup diário' };
const SERVER_SAYS = 'Disco em 97%, serviços lentos';

test.skip(!LOCAL, 'Grava dados: rode pela pilha local (scripts/e2e-local-stack.mjs).');
test.describe.configure({ mode: 'serial' });

const SIZES = [
  { name: '360', viewport: { width: 360, height: 780 }, mobile: true },
  { name: '390', viewport: { width: 390, height: 844 }, mobile: true },
  { name: '1440', viewport: { width: 1440, height: 900 }, mobile: false },
];
const PHONE = SIZES[1];
const DESKTOP = SIZES[2];

/** Sessão logada; os erros de console contam só depois do login (o /auth/me anônimo dá 401 de propósito). */
async function openSession(browser, size, { path: target = '/negocios', before } = {}) {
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
  await page.goto('/entrar');
  await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));
  if (before) await before(page, context);
  await page.goto(target);
  await expect(page.getByRole('tablist', { name: 'Áreas de Negócios' })).toBeVisible();
  return { context, page, consoleErrors };
}

async function api(page, method, url, data) {
  const res = await page.request.fetch(url, { method, data });
  expect(res.ok(), `${method} ${url} → ${res.status()}`).toBeTruthy();
  return res.json();
}

/** Lote do Argos: pela chave com autor argos quando a pilha tem a chave; senão pela sessão. */
async function ingest(page, batch) {
  if (ARGOS_KEY) {
    const argos = await playwrightRequest.newContext({
      baseURL: BASE,
      extraHTTPHeaders: { authorization: `Bearer ${ARGOS_KEY}`, 'x-praxis-actor': 'argos' },
    });
    const res = await argos.post('/api/infra/ingest/argos', { data: batch });
    const body = await res.text();
    await argos.dispose();
    expect(res.ok(), `lote do Argos → ${res.status()} ${body}`).toBeTruthy();
    return JSON.parse(body);
  }
  return api(page, 'POST', '/api/infra/ingest/argos', batch);
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const panel = (page) => page.getByRole('tabpanel');
const dealSheet = (page) => page.getByTestId('painel-negocios');
const monitorSheet = (page) => page.getByTestId('painel-infra');
const monitorRow = (page, monitor) => page.locator(`[data-testid="infra-monitor"][data-key="${monitor.key}"]`);
/** O botão principal do monitor (abre o histórico); os negócios ligados são botões à parte. */
const openMonitor = (page, monitor) => monitorRow(page, monitor).locator('button').first().click();

/** Painel aberto e parado: a animação de entrada terminou (print e medida não pegam o meio do caminho). */
async function settled(box) {
  await expect(box).toBeVisible();
  await box.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
}

async function expectNoSidewaysScroll(page, what) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${what}: sem rolagem lateral`).toBeLessThanOrEqual(0);
}

/** Menor distância entre um texto visível e a borda esquerda ou direita do cartão que o contém. */
async function expectTextInset(page, selector, what, min = 10) {
  const worst = await page.evaluate((sel) => {
    let result = null;
    for (const card of document.querySelectorAll(sel)) {
      const box = card.getBoundingClientRect();
      if (!box.width) continue;
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (!rect.width) continue;
          const gap = Math.min(rect.left - box.left, box.right - rect.right);
          if (result === null || gap < result.gap) result = { gap: Math.round(gap * 10) / 10, text: node.textContent.trim().slice(0, 40) };
        }
      }
    }
    return result;
  }, selector);
  expect(worst, `${what}: há texto para medir`).not.toBeNull();
  expect(worst.gap, `${what}: "${worst.text}" a ${worst.gap} px da borda do cartão`).toBeGreaterThanOrEqual(min);
}

function shot(page, name, options = {}) {
  fs.mkdirSync(PRINTS, { recursive: true });
  return page.screenshot({ path: path.join(PRINTS, `infra-${name}.png`), ...options });
}

let dealId = null;
let deal2Id = null;

test('sem monitor: aba, visão geral e detalhe continuam em Sem leitura, sem buraco', async ({ browser }) => {
  // Cliente e negócios pela API de negócios (o lote do Argos liga monitor por slug de negócio).
  const { context, page } = await openSession(browser, PHONE);
  const client = await api(page, 'POST', '/api/business/clients', { slug: 'rede-vidal-e2e', name: CLIENT, kind: 'empresa', status: 'ativo' });
  const client2 = await api(page, 'POST', '/api/business/clients', { slug: 'cdl-balsas-e2e', name: CLIENT_2, kind: 'empresa', status: 'ativo' });
  const deal = await api(page, 'POST', '/api/business/deals', {
    slug: 'atendimento-rise', client_id: client.id, title: DEAL, type: 'servico_recorrente', category: 'agente_ia', stage: 'operacao',
  });
  const deal2 = await api(page, 'POST', '/api/business/deals', {
    slug: 'site-institucional-cdl', client_id: client2.id, title: DEAL_2, type: 'projeto', category: 'site', stage: 'implantacao',
  });
  dealId = deal.id;
  deal2Id = deal2.id;
  await context.close();

  for (const size of [PHONE, DESKTOP]) {
    const session = await openSession(browser, size, { path: '/negocios?aba=infra' });
    const p = session.page;
    await expect(panel(p)).toContainText('Sem leitura');
    await expect(panel(p)).toContainText(NO_READING);
    await expect(p.getByTestId('infra-contagem')).toHaveCount(0);
    await shot(p, `${size.name}-aba-sem-leitura`, { fullPage: true });

    await tab(p, 'Visão geral').click();
    const block = p.getByTestId('visao-infra');
    await expect(block).toHaveAttribute('data-reading', 'none');
    await expect(block).toContainText('Sem leitura');
    await expect(block).toContainText(NO_READING);
    await shot(p, `${size.name}-visao-sem-leitura`, { fullPage: true });

    await p.getByTestId('negocio-cartao').filter({ hasText: DEAL }).click();
    await expect(dealSheet(p).getByRole('heading', { name: DEAL })).toBeVisible();
    await expect(dealSheet(p).getByTestId('linha-do-tempo')).toBeVisible();
    await expect(dealSheet(p).getByTestId('detalhe-saude')).toHaveCount(0);
    await settled(dealSheet(p));
    await shot(p, `${size.name}-detalhe-sem-leitura`);
    expect(session.consoleErrors, 'zero erro de console').toEqual([]);
    await session.context.close();
  }
});

test('lote do Argos: servidor em falha mostra o pior item com agente, negócio e cliente no impacto', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP, { path: '/negocios?aba=infra' });
  await expect(panel(page)).toContainText(NO_READING);
  const result = await ingest(page, {
    generated_at: new Date().toISOString(),
    monitors: [
      { key: SERVER.key, kind: 'servidor', name: SERVER.name, host_label: 'Hostinger', expected_every_minutes: 15 },
      { key: AGENT.key, kind: 'agente', name: AGENT.name, host_label: 'VPS Hermes', parent_key: SERVER.key, expected_every_minutes: 15, deal_slugs: ['atendimento-rise'] },
      { key: DB.key, kind: 'banco', name: DB.name, host_label: 'SQLite', parent_key: SERVER.key, expected_every_minutes: 60 },
      { key: SITE.key, kind: 'site', name: SITE.name, host_label: 'Vercel', expected_every_minutes: 30 },
      { key: BACKUP.key, kind: 'backup', name: BACKUP.name, host_label: 'VPS Hermes', expected_every_minutes: 1440 },
    ],
    readings: [
      { monitor_key: SERVER.key, status: 'ok', summary: 'CPU 22%, disco 81%', checked_at: minutesAgo(63) },
      { monitor_key: SERVER.key, status: 'ok', summary: 'CPU 25%, disco 88%', checked_at: minutesAgo(48) },
      { monitor_key: SERVER.key, status: 'atencao', summary: 'Disco em 93%', checked_at: minutesAgo(18) },
      { monitor_key: SERVER.key, status: 'falha', summary: SERVER_SAYS, checked_at: minutesAgo(3) },
      { monitor_key: AGENT.key, status: 'ok', summary: 'Respondeu em 1,2 s', checked_at: minutesAgo(4) },
      { monitor_key: DB.key, status: 'ok', summary: 'Integridade ok', checked_at: minutesAgo(10) },
      // Site: última leitura dizia ok, mas tem 70 min e o intervalo é de 30: vira Sem leitura.
      { monitor_key: SITE.key, status: 'ok', summary: 'Página no ar em 300 ms', checked_at: minutesAgo(70) },
    ],
  });
  expect(result.monitors.created).toBe(5);
  expect(result.readings.created).toBe(7);

  await page.reload();
  // Contagem bate com a massa: 2 certos, 0 atenção, 1 falha, 2 sem leitura (o site velho e o backup que nunca leu).
  const counts = { ok: 2, atencao: 0, falha: 1, sem_leitura: 2 };
  for (const [state, value] of Object.entries(counts)) {
    const cell = page.getByTestId(`infra-conta-${state}`);
    await expect(cell.locator('dd')).toHaveText(String(value));
    await expect(cell).toHaveAttribute('data-highlight', value > 0 ? 'true' : 'false');
  }
  // O estado crítico e a hora da leitura devem aparecer no painel principal, antes dos detalhes.
  await expect(page.getByTestId('infra-saude')).toContainText('Falha');
  await expect(page.getByTestId('infra-saude')).toContainText(/lido há \d+ min/);
  await expect(page.getByTestId('infra-saude')).toContainText('monitores com tudo certo');
  await expect(page.getByTestId('infra-historico-barras')).toBeVisible();

  const worst = page.getByTestId('infra-pior');
  await expect(worst).toHaveAttribute('data-state', 'falha');
  await expect(worst).toContainText(SERVER.name);
  await expect(worst).toContainText('Falha');
  await expect(worst).toContainText(SERVER_SAYS);
  await expect(worst).toContainText(/lido há \d+ min/);
  await expect(worst.getByTestId('infra-impacto')).toHaveText(`Afeta: ${DEAL} · ${CLIENT}`);
  await expect(worst.getByTestId('infra-dependentes')).toHaveText(`Rodam aqui: ${AGENT.name} e ${DB.name}`);

  // Grupos na ordem da API e dependência simples no filho.
  const groups = await page.locator('[data-testid^="infra-grupo-"]').evaluateAll((els) => els.map((el) => el.dataset.testid));
  expect(groups).toEqual(['infra-grupo-servidor', 'infra-grupo-agente', 'infra-grupo-site', 'infra-grupo-banco', 'infra-grupo-backup']);
  await expect(monitorRow(page, AGENT)).toContainText('roda em VPS Hermes');
  await expect(monitorRow(page, AGENT)).toContainText('Tudo certo');
  await expect(monitorRow(page, AGENT).getByTestId('infra-negocio')).toHaveText(DEAL);
  await expect(monitorRow(page, BACKUP)).toContainText('Nenhuma leitura ainda');
  await context.close();
});

test('leitura velha aparece como Sem leitura, com o que dizia, e nunca verde', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=infra' });
  const site = monitorRow(page, SITE);
  await expect(site).toHaveAttribute('data-state', 'sem_leitura');
  await expect(site).toContainText('Sem leitura');
  await expect(site.getByTestId('infra-frescor')).toHaveText('Última leitura há 1 h dizia: tudo certo');
  await expect(site).not.toContainText('Tudo certo');
  await expect(site).not.toContainText('Página no ar');

  // Nenhuma cor do cartão velho é a cor de "Tudo certo".
  const okColor = await monitorRow(page, AGENT).locator('[data-state="ok"]').evaluate((el) => getComputedStyle(el).color);
  const colors = await site.evaluate((root) => {
    const out = new Set();
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const style = getComputedStyle(el);
      out.add(style.color);
      if (style.backgroundColor !== 'rgba(0, 0, 0, 0)') out.add(style.backgroundColor);
      if (style.borderTopWidth !== '0px') out.add(style.borderTopColor);
    }
    return [...out];
  });
  expect(colors, 'sem leitura não usa o verde de tudo certo').not.toContain(okColor);
  await context.close();
});

test('tocar no monitor abre o histórico curto', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=infra' });
  await openMonitor(page, SERVER);
  const sheet = monitorSheet(page);
  await expect(sheet.getByRole('heading', { name: SERVER.name })).toBeVisible();
  await expect(sheet.getByTestId('infra-detalhe-agora')).toContainText(SERVER_SAYS);
  const items = sheet.getByTestId('infra-historico').locator('li');
  await expect(items).toHaveCount(4);
  await expect(items.first()).toContainText('Falha');
  await expect(items.first()).toContainText(SERVER_SAYS);
  await expect(items.nth(1)).toContainText('Atenção');
  await expect(items.last()).toContainText('CPU 22%, disco 81%');
  await expect(items.last()).toContainText(/\d{2}\/\d{2}, \d{2}:\d{2} · há 1 h/);
  await sheet.getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet).toHaveCount(0);
  await context.close();
});

test('ligar monitor a negócio pelo seletor persiste depois de recarregar e aparece no detalhe do negócio', async ({ browser }) => {
  const { context, page, consoleErrors } = await openSession(browser, DESKTOP, { path: '/negocios?aba=infra' });
  await openMonitor(page, SITE);
  const sheet = monitorSheet(page);
  await expect(sheet.getByTestId('infra-secao-negocios')).toContainText('Nenhum negócio ligado.');
  await sheet.getByRole('button', { name: 'Ligar a negócios' }).click();
  const picker = sheet.getByTestId('infra-seletor-negocios');
  await expect(picker.getByRole('checkbox')).toHaveCount(2);
  const save = picker.getByRole('button', { name: 'Salvar' });
  await expect(save).toBeDisabled();
  await picker.getByLabel(`${DEAL_2} · ${CLIENT_2}`).check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('Ligado a 1 negócio')).toBeVisible();
  await expect(sheet.getByTestId('infra-secao-negocios').getByTestId('infra-negocio')).toHaveText(DEAL_2);
  await sheet.getByRole('button', { name: 'Fechar' }).click();

  const linked = await api(page, 'GET', `/api/infra/monitors?deal=${encodeURIComponent(deal2Id)}`);
  expect(linked.map((m) => m.key)).toEqual([SITE.key]);

  await page.reload();
  const tag = monitorRow(page, SITE).getByTestId('infra-negocio');
  await expect(tag).toHaveText(DEAL_2);
  await tag.click();
  await expect(dealSheet(page).getByRole('heading', { name: DEAL_2 })).toBeVisible();
  const health = dealSheet(page).getByTestId('detalhe-saude');
  await expect(health).toContainText('Saúde');
  await expect(health.getByTestId('saude-monitor')).toHaveCount(1);
  await expect(health).toContainText(SITE.name);
  await expect(health).toContainText('Sem leitura');
  await expect(health).toContainText('Última leitura há 1 h dizia: tudo certo');
  // O bloco vem logo depois de Links/Combinado e antes da linha do tempo.
  const order = await dealSheet(page).evaluate((root) => {
    const a = root.querySelector('[data-testid="detalhe-saude"]').getBoundingClientRect().top;
    const b = root.querySelector('[data-testid="linha-do-tempo"]').getBoundingClientRect().top;
    return a < b;
  });
  expect(order, 'Saúde antes da linha do tempo').toBe(true);
  expect(consoleErrors, 'zero erro de console').toEqual([]);
  await context.close();
});

test('tocar no negócio do impacto abre o detalhe do negócio, com a saúde dos monitores ligados', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=infra' });
  await page.getByTestId('infra-pior').getByRole('button', { name: DEAL, exact: true }).click();
  await expect(dealSheet(page).getByRole('heading', { name: DEAL })).toBeVisible();
  const health = dealSheet(page).getByTestId('detalhe-saude');
  await expect(health.getByTestId('saude-monitor')).toHaveCount(1);
  await expect(health).toContainText(AGENT.name);
  await expect(health).toContainText('Tudo certo');
  await expect(health).toContainText(/lido há \d+ min/);
  await context.close();
});

test('bloco da visão geral com monitor: contagem, pior item com impacto e caminho para a aba', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  const block = page.getByTestId('visao-infra');
  await expect(block).toHaveAttribute('data-reading', 'ok');
  const counts = block.getByTestId('visao-infra-contagem');
  await expect(counts.locator('li')).toHaveCount(3);
  await expect(counts.locator('[data-state="ok"]')).toHaveText('2tudo certo');
  await expect(counts.locator('[data-state="falha"]')).toHaveText('1falha');
  await expect(counts.locator('[data-state="sem_leitura"]')).toHaveText('2sem leitura');
  const worst = block.getByTestId('visao-infra-pior');
  await expect(worst).toHaveAttribute('data-state', 'falha');
  await expect(worst).toContainText(SERVER.name);
  await expect(worst.getByTestId('visao-infra-impacto')).toHaveText(`Afeta: ${DEAL} · ${CLIENT}`);
  await block.getByRole('button', { name: 'Ver tudo' }).click();
  await expect(tab(page, 'Infra')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/aba=infra$/);
  await context.close();
});

test('lido há X anda sozinho a cada minuto, sem refazer a consulta', async ({ browser }) => {
  let calls = 0;
  const { context, page } = await openSession(browser, DESKTOP, {
    path: '/negocios?aba=infra',
    before: async (p) => {
      await p.clock.install();
      p.on('request', (req) => {
        if (req.url().includes('/api/infra/overview')) calls += 1;
      });
    },
  });
  const freshness = monitorRow(page, AGENT).getByTestId('infra-frescor');
  await expect(freshness).toHaveText(/lido há \d+ min/);
  const before = Number((await freshness.textContent()).match(/\d+/)[0]);
  const callsBefore = calls;
  await page.clock.runFor(60_000);
  await expect(freshness).toHaveText(`lido há ${before + 1} min`);
  await page.clock.runFor(60_000);
  await expect(freshness).toHaveText(`lido há ${before + 2} min`);
  expect(calls, 'nenhuma consulta nova em 2 minutos').toBe(callsBefore);
  // Aos 5 minutos a consulta se refaz.
  await page.clock.runFor(3 * 60_000 + 1000);
  await expect.poll(() => calls).toBeGreaterThan(callsBefore);
  await context.close();
});

test('falha de leitura provocada: erro com Tentar novamente na aba e no bloco, sem travar a visão geral', async ({ browser }) => {
  let failing = true;
  const { context, page } = await openSession(browser, PHONE, {
    path: '/negocios?aba=infra',
    before: (p) => p.route('**/api/infra/overview', (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error","message":"e2e"}' })
        : route.fallback()),
  });
  const failure = page.getByTestId('infra-erro');
  await expect(failure).toBeVisible({ timeout: 20_000 });
  await expect(failure).toContainText('a infra');
  await expect(panel(page)).not.toContainText('Sem leitura');
  await expect(panel(page)).not.toContainText('Tudo certo');

  // Na visão geral, o resto carrega e só o bloco da infra mostra a falha.
  await tab(page, 'Visão geral').click();
  const blockFailure = page.getByTestId('visao-infra-erro');
  await expect(blockFailure).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('numeros-negocios')).toBeVisible();
  await expect(page.getByTestId('negocio-cartao').filter({ hasText: DEAL })).toBeVisible();

  failing = false;
  await blockFailure.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByTestId('visao-infra')).toHaveAttribute('data-reading', 'ok');
  await tab(page, 'Infra').click();
  await expect(page.getByTestId('infra-pior')).toContainText(SERVER.name);
  await expect(page.getByTestId('infra-erro')).toHaveCount(0);
  await context.close();
});

for (const size of SIZES) {
  test(`${size.name} px: aba, visão geral, monitor e detalhe sem rolagem lateral, sem erro de console e com folga nos cartões`, async ({ browser }) => {
    const { context, page, consoleErrors } = await openSession(browser, size, { path: '/negocios?aba=infra' });
    const shoot = size.name !== '360';
    await expect(page.getByTestId('infra-pior')).toBeVisible();
    if (size.name === '390') {
      await expect(page.getByTestId('infra-pior')).toBeInViewport();
      const tag = await page.getByTestId('infra-negocio').first().boundingBox();
      expect(tag.height).toBeGreaterThanOrEqual(44);
    }
    await page.evaluate(() => document.fonts.ready);
    await expectNoSidewaysScroll(page, `${size.name} aba Infra`);
    await expectTextInset(page, '[data-testid="infra-monitor"]', `${size.name} monitores`);
    await expectTextInset(page, '[data-testid="infra-pior"]', `${size.name} pior item`);
    await expectTextInset(page, '[data-testid^="infra-conta-"]', `${size.name} contagem`);
    if (shoot) await shot(page, `${size.name}-aba`, { fullPage: true });

    await openMonitor(page, SERVER);
    await settled(monitorSheet(page));
    await expect(monitorSheet(page).getByTestId('infra-historico').locator('li')).toHaveCount(4);
    await expectNoSidewaysScroll(page, `${size.name} monitor`);
    await expectTextInset(page, '[data-testid="infra-detalhe-agora"]', `${size.name} monitor agora`);
    if (shoot) await shot(page, `${size.name}-monitor`);
    await monitorSheet(page).getByRole('button', { name: 'Fechar' }).click();

    await tab(page, 'Visão geral').click();
    await expect(page.getByTestId('visao-infra')).toHaveAttribute('data-reading', 'ok');
    await expectNoSidewaysScroll(page, `${size.name} visão geral`);
    await expectTextInset(page, '[data-testid="visao-infra"]', `${size.name} bloco Infra`);
    if (shoot) await shot(page, `${size.name}-visao`, { fullPage: true });

    await page.getByTestId('negocio-cartao').filter({ hasText: DEAL }).click();
    await expect(dealSheet(page).getByTestId('detalhe-saude')).toContainText(AGENT.name);
    await settled(dealSheet(page));
    await dealSheet(page).getByTestId('detalhe-saude').scrollIntoViewIfNeeded();
    await expectNoSidewaysScroll(page, `${size.name} detalhe`);
    await expectTextInset(page, '[data-testid="detalhe-saude"]', `${size.name} Saúde`);
    if (shoot) await shot(page, `${size.name}-detalhe`);
    expect(consoleErrors, 'zero erro de console').toEqual([]);
    await context.close();
  });
}
