// Negócios › Dinheiro (Mission Control, fase 3B): aba, bloco da visão geral e confirmar valores no detalhe.
// Parte de banco vazio e cria a própria massa: clientes e negócios pela sessão, dinheiro pelo lote do Midas
// (chave de agente da pilha + autor midas). Grava dados, então roda só na pilha descartável:
//   npm run build && node scripts/e2e-local-stack.mjs -- npx playwright test e2e/negocios-dinheiro.spec.js
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { monthLabel, monthName, shiftMonth } from '../src/lib/businessMoney.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const AGENT_KEY = process.env.PRAXIS_E2E_API_KEY || '';
const PRINTS = path.resolve('.agent-context/prints');
const INGEST = '/api/business/money/ingest/midas';

const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(d);
const TODAY = dayKey(new Date());
const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const MONTH = TODAY.slice(0, 7);
const PREV = shiftMonth(MONTH, -1);
const NEXT = shiftMonth(MONTH, 1);

const REDE = 'Rede Vidal E2E';
const CDL = 'CDL Balsas E2E';
const AGENTE = 'Agente de atendimento';
const SITE = 'Site institucional';
const CEDELITO = 'Cedelito';
const CATALOGO = 'Catálogo próprio';
const TODAY_SHORT = `${TODAY.slice(8, 10)}/${TODAY.slice(5, 7)}`;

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
async function openSession(browser, size, { path: target = '/negocios?aba=dinheiro', before } = {}) {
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
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

/** Lote do Midas: chave de agente da pilha e autor midas, como o Midas manda de verdade. */
async function midas(page, batch) {
  const res = await page.request.post(INGEST, {
    headers: { authorization: `Bearer ${AGENT_KEY}`, 'x-praxis-actor': 'midas' },
    data: { generated_at: new Date().toISOString(), ...batch },
  });
  expect(res.ok(), `lote do Midas → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

async function dealBySlug(page, slug) {
  const deals = await api(page, 'GET', '/api/business/deals');
  const deal = deals.find((d) => d.slug === slug);
  expect(deal, `negócio ${slug}`).toBeTruthy();
  return deal;
}

const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const panel = (page) => page.getByRole('tabpanel');
const sheet = (page) => page.getByTestId('painel-negocios');
const number = (page, key) => page.getByTestId(`dinheiro-numero-${key}`);

async function closeSheet(page) {
  await sheet(page).getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet(page)).toHaveCount(0);
}

async function settledSheet(page) {
  const box = sheet(page);
  await expect(box).toBeVisible();
  await box.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  return box.boundingBox();
}

async function expectNoSidewaysScroll(page, what) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${what}: sem rolagem lateral`).toBeLessThanOrEqual(0);
}

const CARDS = [
  '[data-testid^="dinheiro-numero-"]',
  '[data-testid="dinheiro-a-receber"]',
  '[data-testid="dinheiro-pipeline"]',
  '[data-testid="parcela"]',
  '[data-testid="custo"]',
  '[data-testid="margem-linha"] > button',
  '[data-testid="dinheiro-origem"]',
  '[data-testid="visao-dinheiro"]',
  '[data-testid="detalhe-combinado"]',
  '[data-testid="valor-proposto"]',
].join(', ');

/** Todo texto visível dos cartões a pelo menos `min` px de cada borda do cartão. */
async function textTooCloseToEdges(page, min = 10) {
  return page.evaluate(({ selector, min: gap }) => {
    const problems = [];
    for (const card of document.querySelectorAll(selector)) {
      const box = card.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = node.textContent.trim();
        if (text && !node.parentElement.closest('.sr-only')) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const r of range.getClientRects()) {
            if (!r.width || !r.height) continue;
            const least = Math.min(r.left - box.left, box.right - r.right, r.top - box.top, box.bottom - r.bottom);
            if (least < gap) problems.push(`${card.dataset.testid || card.parentElement?.dataset.testid}: "${text.slice(0, 32)}" a ${least.toFixed(1)} px`);
          }
        }
        node = walker.nextNode();
      }
    }
    return problems;
  }, { selector: CARDS, min });
}

/** Algum valor em reais à mostra (número depois do R$)? */
const showsReais = (text) => /R\$\s*[−-]?\d/.test(text);

test('sem parcela, custo nem valor: a aba e o bloco ficam em Sem leitura, nunca R$ 0', async ({ browser }) => {
  expect(AGENT_KEY, 'a pilha local passa a chave de agente').toBeTruthy();
  const { context, page, consoleErrors } = await openSession(browser, PHONE, { path: '/negocios' });
  const rede = await api(page, 'POST', '/api/business/clients', { name: REDE, kind: 'empresa', status: 'ativo' });
  const cdl = await api(page, 'POST', '/api/business/clients', { name: CDL, kind: 'empresa', status: 'ativo' });
  await api(page, 'POST', '/api/business/deals', {
    slug: 'agente-e2e', title: AGENTE, type: 'servico_recorrente', category: 'agente_ia', stage: 'operacao', client_id: rede.id,
  });
  await api(page, 'POST', '/api/business/deals', {
    slug: 'site-e2e', title: SITE, type: 'projeto', category: 'site', stage: 'implantacao', client_id: cdl.id,
  });
  await api(page, 'POST', '/api/business/deals', {
    slug: 'cedelito-e2e', title: CEDELITO, type: 'servico_recorrente', category: 'agente_ia', stage: 'prospeccao', client_id: cdl.id,
  });

  for (const size of [PHONE, DESKTOP]) {
    await page.setViewportSize(size.viewport);
    await page.goto('/negocios?aba=dinheiro');
    await expect(panel(page)).toContainText('Sem leitura');
    await expect(panel(page)).toContainText('Os números entram quando o Midas começar a enviar.');
    await expect(panel(page)).not.toContainText('R$');
    fs.mkdirSync(PRINTS, { recursive: true });
    await page.screenshot({ path: path.join(PRINTS, `dinheiro-${size.name}-aba-sem-leitura.png`), fullPage: true });

    await page.goto('/negocios');
    const block = page.getByTestId('visao-dinheiro');
    await expect(block).toHaveAttribute('data-reading', 'none');
    await expect(block).toContainText('Sem leitura');
    await expect(block).not.toContainText('R$');
    await page.screenshot({ path: path.join(PRINTS, `dinheiro-${size.name}-visao-sem-leitura.png`), fullPage: true });

    await page.getByTestId('negocio-cartao').filter({ hasText: AGENTE }).click();
    await settledSheet(page);
    await expect(sheet(page).getByTestId('detalhe-combinado')).toContainText('Nada combinado ainda.');
    await expect(sheet(page).getByRole('button', { name: 'Confirmar valores' })).toHaveCount(0);
    await page.screenshot({ path: path.join(PRINTS, `dinheiro-${size.name}-detalhe-sem-leitura.png`) });
    await closeSheet(page);
  }
  expect(consoleErrors, 'zero erro de console').toEqual([]);
  await context.close();
});

test('negócio com valor e sem parcelas mostra vazio do fluxo no padrão de cartão', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  await midas(page, { deals: [{ slug: 'agente-e2e', monthly_cents: 150000 }] });
  await page.reload();
  const empty = page.getByTestId('dinheiro-fluxo-vazio');
  await expect(empty).toBeVisible();
  await expect(empty).toHaveClass(/praxis-panel/);
  await expect(empty).toContainText('O Midas ainda não mandou recebimentos ou custos com valor');
  await expect(page.getByTestId('dinheiro-caixa').getByRole('button')).toHaveCount(0);
  await context.close();
});

test('com dado: os quatro números, a faixa do que falta entrar e as parcelas batem com o lote', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP);
  const sent = await midas(page, {
    deals: [
      { slug: 'agente-e2e', monthly_cents: 150000, setup_total_cents: 500000, hours_support_month: 4 },
      { slug: 'site-e2e', monthly_cents: 20000, setup_total_cents: 300000 },
      { slug: 'cedelito-e2e', est_value_cents: 450000 },
    ],
    receivables: [
      { deal_slug: 'agente-e2e', kind: 'implantacao', description: 'Implantação 1/2', amount_cents: 250000, due_on: addDays(TODAY, -10), status: 'recebida', received_on: TODAY, method: 'pix', external_ref: 'pay_e2e_1' },
      { deal_slug: 'site-e2e', kind: 'implantacao', description: 'Site 1/2', amount_cents: 150000, due_on: TODAY, status: 'recebida', received_on: TODAY, external_ref: 'pay_e2e_2' },
      { deal_slug: 'agente-e2e', kind: 'mensalidade', amount_cents: 150000, due_on: addDays(TODAY, -5), status: 'cobrada', external_ref: 'pay_e2e_3' },
      { deal_slug: 'site-e2e', kind: 'avulso', description: 'Entrada do site', amount_cents: 80000, due_on: addDays(TODAY, 20), status: 'prevista' },
    ],
    costs: [
      { key: 'vps-e2e', name: 'VPS', amount_cents: 10000, cadence: 'mensal', category: 'infra', paid_by: 'João', allocations: [{ deal_slug: 'agente-e2e', share_bps: 4000 }, { deal_slug: 'site-e2e', share_bps: 3000 }] },
      { key: 'dominio-e2e', name: 'Domínio', amount_cents: 120000, cadence: 'anual', category: 'ferramenta' },
    ],
  });
  expect(sent.receivables.created).toBe(4);
  await page.reload();

  // Recebido 2.500 + 1.500; recorrente = só o que está em operação; custos 100 + 1.200/12; resultado 4.000 − 200.
  await expect(number(page, 'recebido')).toContainText('R$ 4.000,00');
  await expect(number(page, 'recebido')).toContainText('2 parcelas');
  await expect(number(page, 'recorrente')).toContainText('R$ 1.500,00');
  await expect(number(page, 'custos')).toContainText('R$ 200,00');
  await expect(number(page, 'resultado')).toContainText('R$ 3.800,00');
  await expect(page.getByTestId('dinheiro-mes')).toContainText(monthLabel(MONTH));
  // A leitura decisiva vem antes dos detalhes e conserva o valor recebido, sem tratá-lo como saldo bancário.
  await expect(page.getByTestId('dinheiro-caixa')).toContainText('R$ 4.000,00');
  await expect(page.getByTestId('dinheiro-fluxo-svg')).toBeVisible();
  await expect(page.getByTestId('dinheiro-comparativo')).toContainText('Mês anterior');

  // A receber (em aberto) e o pipeline ficam à parte, com o atrasado em destaque.
  await expect(page.getByTestId('dinheiro-a-receber')).toContainText('R$ 2.300,00');
  await expect(page.getByTestId('dinheiro-a-receber')).toContainText('ainda não entrou');
  await expect(page.getByTestId('dinheiro-atrasado')).toContainText('R$ 1.500,00');
  await expect(page.getByTestId('dinheiro-pipeline')).toContainText('R$ 4.500,00');
  await expect(page.getByTestId('dinheiro-pipeline')).toContainText('não fechado');

  // Parcela atrasada no grupo certo, e só lá.
  const overdue = page.getByTestId('parcelas-atrasadas');
  await expect(overdue.getByTestId('parcela')).toHaveCount(1);
  await expect(overdue).toContainText(AGENTE);
  await expect(overdue).toContainText(REDE);
  await expect(overdue).toContainText('venceu');
  await expect(page.getByTestId('parcelas-a-receber').getByTestId('parcela')).toHaveCount(1);
  await expect(page.getByTestId('parcelas-a-receber')).toContainText('Entrada do site');
  const received = page.getByTestId('parcelas-recebidas');
  await expect(received.getByTestId('parcela')).toHaveCount(2);
  await expect(received).toContainText('Implantação 1/2');
  await expect(received).toContainText(`Recebidas em ${monthName(MONTH)}`);

  // Custos com rateio e sobra como estrutura; margem antes das horas; de quem vem o dinheiro.
  const vps = page.getByTestId('custo').filter({ hasText: 'VPS' });
  await expect(vps.getByTestId('rateio-linha').filter({ hasText: AGENTE })).toContainText('40%');
  await expect(vps.getByTestId('rateio-linha').filter({ hasText: AGENTE })).toContainText('R$ 40,00');
  await expect(vps.getByTestId('rateio-sobra')).toContainText('Estrutura, sem rateio');
  await expect(vps.getByTestId('rateio-sobra')).toContainText('30%');
  await expect(vps.getByTestId('rateio-sobra')).toContainText('R$ 30,00');
  await expect(vps).toContainText('pago por João');
  await expect(page.getByTestId('custo').filter({ hasText: 'Domínio' })).toContainText('R$ 100,00');
  await expect(page.getByTestId('custo').filter({ hasText: 'Domínio' })).toContainText('R$ 1.200,00 por ano');
  await expect(panel(page)).toContainText('antes das tuas horas');
  const agenteMargin = page.getByTestId('margem-linha').filter({ hasText: AGENTE });
  await expect(agenteMargin.getByTestId('margem-valor')).toContainText('R$ 1.460,00');
  await expect(agenteMargin).toContainText('4 h/mês');
  await expect(page.getByTestId('margem-linha').filter({ hasText: SITE }).getByTestId('margem-valor')).toContainText('R$ 170,00');
  const origin = page.getByTestId('dinheiro-origem');
  await expect(origin).toContainText(REDE);
  await expect(origin).toContainText('62,5%');
  await expect(origin).toContainText('37,5%');

  // Tocar numa parcela abre o detalhe do negócio.
  await overdue.getByTestId('parcela').click();
  await expect(sheet(page).getByRole('heading', { name: AGENTE })).toBeVisible();
  await closeSheet(page);
  await context.close();
});

test('tocar em Recebido rola até as recebidas; em Custos, até os custos', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  await expect(page.getByTestId('parcelas-recebidas')).not.toBeInViewport();
  await number(page, 'recebido').getByRole('button').click();
  await expect(page.getByTestId('parcelas-recebidas')).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('#dinheiro-custos')).not.toBeInViewport();
  await number(page, 'custos').getByRole('button').click();
  await expect(page.locator('#dinheiro-custos')).toBeInViewport();
  await context.close();
});

test('custo sem valor deixa Custos e Resultado sem dado, com o motivo, e não mostra R$ 0', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP);
  await midas(page, {
    costs: [{ key: 'ia-e2e', name: 'IA', amount_cents: null, cadence: 'mensal', category: 'ia', allocations: [{ deal_slug: 'agente-e2e', share_bps: 2000 }] }],
  });
  await page.reload();
  for (const key of ['custos', 'resultado']) {
    const cell = number(page, key);
    await expect(cell).toHaveAttribute('data-reading', 'none');
    await expect(cell).toContainText('sem dado');
    await expect(cell).toContainText('1 custo sem valor');
    await expect(cell).not.toContainText('R$');
  }
  await expect(number(page, 'recebido')).toContainText('R$ 4.000,00');
  await expect(page.getByTestId('custo').first()).toContainText('IA');
  await expect(page.getByTestId('custo').filter({ hasText: 'IA' })).toContainText('sem valor');
  const margin = page.getByTestId('margem-linha').filter({ hasText: AGENTE }).getByTestId('margem-valor');
  await expect(margin).toContainText('sem dado');
  await expect(margin).toContainText('custo sem valor');
  await expect(margin).not.toContainText('R$');
  await context.close();
});

test('falha de leitura provocada: erro com Tentar novamente na aba e no bloco, sem travar a visão geral', async ({ browser }) => {
  let failing = true;
  const { context, page } = await openSession(browser, PHONE, {
    before: (p) => p.route('**/api/business/money/summary**', (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error","message":"e2e"}' })
        : route.fallback()),
  });
  const failure = page.getByTestId('dinheiro-erro');
  await expect(failure).toBeVisible({ timeout: 20_000 });
  await expect(failure).toContainText('o dinheiro');
  await expect(panel(page)).not.toContainText('Sem leitura');
  await expect(panel(page)).not.toContainText('R$');

  await page.goto('/negocios');
  const blockFailure = page.getByTestId('visao-dinheiro-erro');
  await expect(blockFailure).toBeVisible({ timeout: 20_000 });
  await expect(blockFailure.getByRole('button', { name: 'Tentar novamente' })).toBeVisible();
  // O resto da visão geral não espera o dinheiro.
  await expect(page.getByTestId('grupo-cliente').filter({ hasText: REDE })).toBeVisible();
  await expect(page.getByTestId('visao-infra')).toBeVisible();

  failing = false;
  await blockFailure.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByTestId('visao-dinheiro')).toHaveAttribute('data-reading', 'value');
  await expect(page.getByTestId('visao-dinheiro-erro')).toHaveCount(0);

  failing = true;
  await page.goto('/negocios?aba=dinheiro');
  await expect(page.getByTestId('dinheiro-erro')).toBeVisible({ timeout: 20_000 });
  failing = false;
  await page.getByTestId('dinheiro-erro').getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(number(page, 'recebido')).toContainText('R$ 4.000,00');
  await context.close();
});

test('Ratear: soma acima de 100% é barrada na tela, a sobra aparece ao vivo e o rateio persiste', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  const vps = page.getByTestId('custo').filter({ hasText: 'VPS' });
  await vps.getByRole('button', { name: 'Ratear VPS' }).click();
  const dialog = page.getByTestId('dialogo-rateio');
  await expect(dialog).toBeVisible();
  const agente = dialog.getByLabel(AGENTE);
  const site = dialog.getByLabel(SITE);
  await expect(agente).toHaveValue('40');
  await expect(site).toHaveValue('30');
  await expect(dialog.getByTestId('rateio-sobra-ao-vivo')).toHaveText('30%');

  await agente.fill('50');
  await site.fill('60');
  const save = dialog.getByRole('button', { name: 'Salvar rateio' });
  await expect(dialog.getByTestId('rateio-erro')).toContainText('A soma passa de 100%. Tire 10% de algum negócio.');
  await expect(save).toBeDisabled();
  await expect(dialog.getByTestId('rateio-sobra-ao-vivo')).toHaveText('0%');

  await site.fill('33,33');
  await expect(dialog.getByTestId('rateio-erro')).toHaveCount(0);
  await expect(dialog.getByTestId('rateio-sobra-ao-vivo')).toHaveText('16,67%');
  await site.fill('25');
  await expect(dialog.getByTestId('rateio-sobra-ao-vivo')).toHaveText('25%');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(dialog).toHaveCount(0);

  await page.reload();
  const line = (title) => page.getByTestId('custo').filter({ hasText: 'VPS' }).getByTestId('rateio-linha').filter({ hasText: title });
  await expect(line(AGENTE)).toContainText('50%');
  await expect(line(AGENTE)).toContainText('R$ 50,00');
  await expect(line(SITE)).toContainText('25%');
  await expect(page.getByTestId('custo').filter({ hasText: 'VPS' }).getByTestId('rateio-sobra')).toContainText('25%');
  const costs = await api(page, 'GET', `/api/business/money/costs?month=${MONTH}`);
  const saved = costs.find((cost) => cost.key === 'vps-e2e');
  expect(saved.allocations.map((a) => [a.deal.title, a.share_bps]).sort()).toEqual([[AGENTE, 5000], [SITE, 2500]]);
  await context.close();
});

test('confirmar valores no detalhe: conflito recarrega e avisa; depois, Confirmado por você e o valor novo do Midas', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP);
  await page.getByTestId('margem-linha').filter({ hasText: AGENTE }).getByRole('button').click();
  await expect(sheet(page).getByRole('heading', { name: AGENTE })).toBeVisible();
  const combined = sheet(page).getByTestId('detalhe-combinado');
  await expect(combined).toContainText('a confirmar');
  const confirm = combined.getByRole('button', { name: 'Confirmar valores' });
  await expect(confirm).toBeVisible();

  // Outra gravação no mesmo negócio entre abrir e confirmar.
  const before = await dealBySlug(page, 'agente-e2e');
  await api(page, 'PATCH', `/api/business/deals/${before.id}`, { doc_url: 'https://docs.exemplo.com/agente', expected_revision: before.revision });
  await confirm.click();
  await expect(combined.getByTestId('aviso-confirmar')).toContainText('mudou em outro lugar');
  await expect(sheet(page)).toContainText('docs.exemplo.com/agente');
  await expect((await dealBySlug(page, 'agente-e2e')).money_confirmed).toBe(0);

  await confirm.click();
  await expect(combined.getByTestId('valores-confirmados')).toContainText('Confirmado por você');
  await expect(combined).not.toContainText('a confirmar');
  await expect(combined.getByRole('button', { name: 'Confirmar valores' })).toHaveCount(0);
  await expect(combined.getByTestId('aviso-confirmar')).toHaveCount(0);
  expect((await dealBySlug(page, 'agente-e2e')).money_confirmed).toBe(1);
  await closeSheet(page);

  // O Midas manda outra mensalidade: o valor confirmado fica, e o detalhe mostra a proposta.
  const sent = await midas(page, { deals: [{ slug: 'agente-e2e', monthly_cents: 180000 }] });
  expect(sent.deals.held).toBe(1);
  await page.reload();
  await page.getByTestId('margem-linha').filter({ hasText: AGENTE }).getByRole('button').click();
  const proposal = sheet(page).getByTestId('valor-proposto');
  await expect(proposal).toContainText('Midas propôs valor novo');
  await expect(proposal).toContainText('Mensalidade: R$ 1.800,00');
  await expect(combined).toContainText('R$ 1.500,00');
  await expect(sheet(page).getByTestId('linha-do-tempo')).toContainText('Midas enviou valor diferente do confirmado');
  await expect(number(page, 'recorrente')).toContainText('R$ 1.500,00');
  await context.close();
});

test('ocultar valores esconde todos os reais da aba, do bloco e do detalhe', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  await expect(number(page, 'recebido')).toContainText('R$ 4.000,00');
  await page.getByRole('button', { name: 'Ocultar valores' }).click();
  await expect(number(page, 'recebido')).toContainText('R$ •••••');
  expect(showsReais(await panel(page).textContent()), 'aba sem nenhum valor em reais').toBe(false);

  await page.getByTestId('custo').filter({ hasText: 'VPS' }).getByRole('button', { name: 'Ratear VPS' }).click();
  await expect(page.getByTestId('dialogo-rateio')).toBeVisible();
  expect(showsReais(await page.getByTestId('dialogo-rateio').textContent()), 'diálogo sem reais').toBe(false);
  await page.keyboard.press('Escape');

  await page.getByTestId('margem-linha').filter({ hasText: AGENTE }).getByRole('button').click();
  await expect(sheet(page).getByTestId('valor-proposto')).toContainText('Mensalidade: R$ •••••');
  expect(showsReais(await sheet(page).textContent()), 'detalhe sem reais').toBe(false);
  await closeSheet(page);

  await tab(page, 'Visão geral').click();
  const block = page.getByTestId('visao-dinheiro');
  await expect(block).toHaveAttribute('data-reading', 'value');
  await expect(block).toContainText('R$ •••••');
  expect(showsReais(await block.textContent()), 'bloco sem reais').toBe(false);
  await page.getByRole('button', { name: 'Mostrar valores' }).click();
  await expect(block).toContainText('R$ 4.000,00');
  await context.close();
});

test('mês pela URL: mês inválido cai no atual, setas trocam o mês e o voltar do navegador volta', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: `/negocios?aba=dinheiro&mes=${PREV}` });
  const picker = page.getByTestId('dinheiro-mes');
  await expect(picker).toContainText(monthLabel(PREV));
  await expect(page.getByTestId('parcelas-recebidas')).toContainText(`Nada recebido em ${monthName(PREV)}.`);
  await expect(number(page, 'recebido')).toContainText('R$ 0,00');
  await expect(picker.getByRole('button', { name: `Voltar para ${monthName(MONTH)}` })).toBeVisible();
  // A receber e o atrasado não são do mês escolhido: são a situação de hoje, e a faixa diz a data.
  const receivable = page.getByTestId('dinheiro-a-receber');
  await expect(receivable.getByTestId('dinheiro-a-receber-hoje')).toHaveText(`hoje, ${TODAY_SHORT}`);
  await expect(receivable).toContainText('R$ 2.300,00');
  await expect(page.getByTestId('dinheiro-atrasado')).toContainText('R$ 1.500,00');

  await page.goto('/negocios?aba=dinheiro&mes=2026-13');
  await expect(picker).toContainText(monthLabel(MONTH));
  await page.goto('/negocios?aba=dinheiro');
  await page.evaluate(() => {
    window.__semRecarga = true;
  });
  await picker.getByRole('button', { name: /^Próximo mês/ }).click();
  await expect(page).toHaveURL(new RegExp(`aba=dinheiro&mes=${NEXT}$`));
  await expect(picker).toContainText(monthLabel(NEXT));
  await picker.getByRole('button', { name: /^Mês anterior/ }).click();
  await expect(page).toHaveURL(/\/negocios\?aba=dinheiro$/);
  await picker.getByRole('button', { name: /^Mês anterior/ }).click();
  await expect(page).toHaveURL(new RegExp(`mes=${PREV}$`));
  await expect(picker).toContainText(monthLabel(PREV));

  await page.goBack();
  await expect(page).toHaveURL(/\/negocios\?aba=dinheiro$/);
  await expect(picker).toContainText(monthLabel(MONTH));
  await expect(number(page, 'recebido')).toContainText('R$ 4.000,00');
  await expect(page.getByTestId('dinheiro-a-receber-hoje')).toHaveCount(0);
  await page.goBack();
  await expect(picker).toContainText(monthLabel(NEXT));
  await expect(page.getByTestId('dinheiro-a-receber-hoje')).toHaveText(`hoje, ${TODAY_SHORT}`);
  expect(await page.evaluate(() => window.__semRecarga)).toBe(true);
  await context.close();
});

test('bloco da visão geral com dado: quatro números, atrasado e caminho para a aba', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP, { path: '/negocios' });
  const block = page.getByTestId('visao-dinheiro');
  await expect(block).toHaveAttribute('data-reading', 'value');
  await expect(block.getByTestId('dinheiro-numero-recebido')).toContainText('R$ 4.000,00');
  await expect(block.getByTestId('dinheiro-numero-recorrente')).toContainText('R$ 1.500,00');
  await expect(block.getByTestId('dinheiro-numero-custos')).toContainText('sem dado');
  await expect(block.getByTestId('dinheiro-numero-resultado')).toContainText('1 custo sem valor');
  await expect(block.getByTestId('visao-dinheiro-atrasado')).toContainText('R$ 1.500,00');
  await expect(block.getByTestId('visao-dinheiro-atrasado')).toContainText('em 1 parcela');
  await block.getByRole('button', { name: 'Abrir Dinheiro' }).click();
  await expect(tab(page, 'Dinheiro')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/aba=dinheiro/);
  await context.close();
});

test('produto próprio em operação sem mensalidade não deixa a receita recorrente sem dado', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP);
  await api(page, 'POST', '/api/business/deals', {
    slug: 'catalogo-e2e', title: CATALOGO, type: 'produto_proprio', category: 'software', stage: 'operacao',
  });
  await midas(page, {
    costs: [{ key: 'catalogo-e2e-hospedagem', name: 'Hospedagem do catálogo', amount_cents: 2500, cadence: 'mensal', category: 'infra', allocations: [{ deal_slug: 'catalogo-e2e', share_bps: 10000 }] }],
  });
  await page.reload();
  const recurring = number(page, 'recorrente');
  await expect(recurring).toHaveAttribute('data-reading', 'value');
  await expect(recurring).toContainText('R$ 1.500,00');
  await expect(recurring).toContainText('por mês, em operação');
  await expect(recurring).not.toContainText('sem dado');
  // Na margem, o produto próprio não tem contrato recorrente: a margem é o custo dele, negativa.
  const own = page.getByTestId('margem-linha').filter({ hasText: CATALOGO });
  await expect(own.getByTestId('margem-mensalidade')).toHaveText('sem contrato');
  await expect(own.getByTestId('margem-valor')).toContainText('−R$ 25,00');
  await expect(own.getByTestId('margem-valor')).not.toContainText('sem dado');

  // Negócio de cliente em operação sem mensalidade continua deixando a receita sem dado, com o motivo.
  const rede = (await api(page, 'GET', '/api/business/clients')).find((client) => client.name === REDE);
  const support = await api(page, 'POST', '/api/business/deals', {
    slug: 'suporte-e2e', title: 'Suporte mensal', type: 'servico_recorrente', category: 'outro', stage: 'operacao', client_id: rede.id,
  });
  await page.reload();
  await expect(recurring).toHaveAttribute('data-reading', 'none');
  await expect(recurring).toContainText('sem dado');
  await expect(recurring).toContainText('1 negócio de cliente em operação sem mensalidade');
  await expect(page.getByTestId('margem-linha').filter({ hasText: 'Suporte mensal' }).getByTestId('margem-valor')).toContainText('sem mensalidade');

  // Encerrado, sai da conta e a receita volta a ter valor (o resto do arquivo segue com a massa de antes).
  await api(page, 'POST', `/api/business/deals/${support.id}/stage`, { stage: 'encerrado', expected_revision: support.revision });
  await page.reload();
  await expect(recurring).toContainText('R$ 1.500,00');
  await context.close();
});

for (const size of SIZES) {
  test(`${size.name} px: aba, bloco e detalhe sem rolagem lateral, texto longe da borda e zero erro de console`, async ({ browser }) => {
    const { context, page, consoleErrors } = await openSession(browser, size);
    const shoot = size.name !== '360';
    if (shoot) fs.mkdirSync(PRINTS, { recursive: true });

    await expect(number(page, 'recebido')).toContainText('R$ 4.000,00');
    if (size.name === '390') {
      await expect(page.getByTestId('dinheiro-caixa')).toBeInViewport();
      for (const button of await page.getByTestId('dinheiro-mes').getByRole('button').all()) {
        const box = await button.boundingBox();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const duration = await page.getByTestId('dinheiro-caixa').getByRole('button').evaluate((button) => getComputedStyle(button).transitionDuration);
      expect(parseFloat(duration)).toBeLessThan(0.001);
      await page.getByText('Ver valores dos seis meses').click();
      await expectNoSidewaysScroll(page, '390 valores do fluxo abertos');
      await page.getByText('Ver valores dos seis meses').click();
    }
    await expectNoSidewaysScroll(page, `${size.name} aba`);
    expect(await textTooCloseToEdges(page), `${size.name} aba: texto a 10 px da borda`).toEqual([]);
    if (shoot) await page.screenshot({ path: path.join(PRINTS, `dinheiro-${size.name}-aba.png`), fullPage: true });

    await page.getByTestId('custo').filter({ hasText: 'VPS' }).getByRole('button', { name: 'Ratear VPS' }).click();
    await expect(page.getByTestId('dialogo-rateio')).toBeVisible();
    await page.getByTestId('dialogo-rateio').getByLabel(SITE).fill('70');
    await expect(page.getByTestId('rateio-erro')).toBeVisible();
    await expectNoSidewaysScroll(page, `${size.name} rateio`);
    if (shoot) await page.screenshot({ path: path.join(PRINTS, `dinheiro-${size.name}-rateio.png`) });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialogo-rateio')).toHaveCount(0);

    await page.goto('/negocios');
    await expect(page.getByTestId('visao-dinheiro')).toHaveAttribute('data-reading', 'value');
    await expectNoSidewaysScroll(page, `${size.name} visão geral`);
    expect(await textTooCloseToEdges(page), `${size.name} visão geral: texto a 10 px da borda`).toEqual([]);
    if (shoot) await page.screenshot({ path: path.join(PRINTS, `dinheiro-${size.name}-visao.png`), fullPage: true });

    await page.getByTestId('negocio-cartao').filter({ hasText: AGENTE }).click();
    await expect(sheet(page).getByTestId('valor-proposto')).toBeVisible();
    await settledSheet(page);
    await sheet(page).getByTestId('detalhe-combinado').scrollIntoViewIfNeeded();
    await expectNoSidewaysScroll(page, `${size.name} detalhe`);
    expect(await textTooCloseToEdges(page), `${size.name} detalhe: texto a 10 px da borda`).toEqual([]);
    if (shoot) await page.screenshot({ path: path.join(PRINTS, `dinheiro-${size.name}-detalhe.png`) });
    expect(consoleErrors, 'zero erro de console').toEqual([]);
    await context.close();
  });
}
