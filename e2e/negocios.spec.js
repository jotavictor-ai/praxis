// Negócios (Mission Control, fase 2): visão geral, portfólio, oportunidades e detalhe.
// Parte de banco vazio e cria a própria massa. Grava dados, então roda só na pilha descartável:
//   npm run build && node scripts/e2e-local-stack.mjs -- npx playwright test e2e/negocios.spec.js
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const PRINTS = path.resolve('.agent-context/prints');
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(d);
const YESTERDAY = dayKey(new Date(Date.now() - 24 * 3600 * 1000));

const CLIENT = 'Rede Vidal E2E';
const MAIN = 'Software de processos';
const MAIN_EDITED = 'Software de processos v2';
const LOST = 'E-commerce';
const OPEN = 'Cedelito';
const OWN = 'Praxis E2E';
const NOTE = 'Ligar para o Raul na sexta';
const FRENTE_STEP = 'Validar o fluxo real em campo';

test.skip(!LOCAL, 'Grava dados: rode pela pilha local (scripts/e2e-local-stack.mjs).');
test.describe.configure({ mode: 'serial' });

const SIZES = [
  { name: '360', viewport: { width: 360, height: 780 }, mobile: true },
  { name: '390', viewport: { width: 390, height: 844 }, mobile: true },
  { name: '1440', viewport: { width: 1440, height: 900 }, mobile: false },
];
const PHONE = SIZES[1];
const DESKTOP = SIZES[2];
const TABS = [
  { id: 'visao', label: 'Visão geral' },
  { id: 'portfolio', label: 'Portfólio' },
  { id: 'oportunidades', label: 'Oportunidades' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'infra', label: 'Infra' },
];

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

async function dealByTitle(page, title) {
  const deals = await api(page, 'GET', '/api/business/deals');
  const deal = deals.find((d) => d.title === title);
  expect(deal, `negócio ${title}`).toBeTruthy();
  return deal;
}

// Abas com contagem levam o número no nome acessível desde a correção FR3.5 do Master Polish 2.0.
const tab = (page, name) => page.getByRole('tab', { name: new RegExp(`^${name}(, \\d+)?$`) });
const panel = (page) => page.getByRole('tabpanel');
const sheet = (page) => page.getByTestId('painel-negocios');

async function pick(page, label, option) {
  await sheet(page).getByLabel(label, { exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function closeSheet(page) {
  await sheet(page).getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet(page)).toHaveCount(0);
}

/** Painel aberto e parado: a animação de entrada terminou (print e medida não pegam o meio do caminho). */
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

test('banco vazio: a leitura que falha mostra o erro com Tentar novamente, nunca o vazio', async ({ browser }) => {
  let failing = true;
  const { context, page } = await openSession(browser, PHONE, {
    before: (p) => p.route('**/api/business/overview', (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error","message":"e2e"}' })
        : route.fallback()),
  });
  const failure = page.getByTestId('negocios-erro');
  await expect(failure).toBeVisible({ timeout: 20_000 });
  await expect(failure).toContainText('os negócios');
  await expect(failure.getByRole('button', { name: 'Tentar novamente' })).toBeVisible();
  await expect(page.getByText('Nenhum cliente nem negócio ainda')).toHaveCount(0);

  failing = false;
  await failure.getByRole('button', { name: 'Tentar novamente' }).click();
  const empty = panel(page);
  await expect(empty.getByText('Nenhum cliente nem negócio ainda')).toBeVisible();
  await expect(empty.getByRole('button', { name: 'Novo cliente' })).toBeVisible();
  await expect(empty.getByRole('button', { name: 'Novo negócio' })).toBeVisible();
  await expect(page.getByTestId('negocios-erro')).toHaveCount(0);
  await context.close();
});

test('cria cliente e oportunidade em Negociação com retorno vencido em destaque', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP);
  await panel(page).getByRole('button', { name: 'Novo cliente' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Novo cliente' })).toBeVisible();
  // nome obrigatório: o formulário não sai vazio
  await sheet(page).getByRole('button', { name: 'Criar cliente' }).click();
  await expect(sheet(page)).toContainText('Informe o nome do cliente.');
  await sheet(page).getByLabel('Nome', { exact: true }).fill(CLIENT);
  await pick(page, 'Situação', 'Ativo');
  await sheet(page).getByLabel('Contato', { exact: true }).fill('Raul');
  await sheet(page).getByLabel('Canal', { exact: true }).fill('WhatsApp');
  await sheet(page).getByRole('button', { name: 'Criar cliente' }).click();
  await expect(sheet(page).getByRole('heading', { name: CLIENT })).toBeVisible();
  await expect(sheet(page).getByTestId('detalhe-cliente')).toContainText('Raul');
  await closeSheet(page);

  await tab(page, 'Oportunidades').click();
  await expect(page).toHaveURL(/aba=oportunidades/);
  await panel(page).getByRole('button', { name: 'Nova oportunidade' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Nova oportunidade' })).toBeVisible();
  await sheet(page).getByLabel('Título', { exact: true }).fill(MAIN);
  await pick(page, 'Cliente', CLIENT);
  await pick(page, 'Categoria', 'Software');
  await pick(page, 'Estágio inicial', 'Negociação');
  await sheet(page).getByLabel('Próximo passo', { exact: true }).fill('Mandar proposta revisada');
  await sheet(page).getByLabel('Retorno', { exact: true }).fill(YESTERDAY);
  // valor inválido é recusado ao lado do campo e nada sai
  await sheet(page).getByLabel('Valor estimado', { exact: true }).fill('abc');
  await sheet(page).getByRole('button', { name: 'Criar oportunidade' }).click();
  await expect(sheet(page)).toContainText('Valor inválido');
  await sheet(page).getByLabel('Valor estimado', { exact: true }).fill('12.000,00');
  await sheet(page).getByRole('button', { name: 'Criar oportunidade' }).click();
  await expect(sheet(page).getByRole('heading', { name: MAIN })).toBeVisible();
  await expect(sheet(page).getByTestId('detalhe-combinado')).toContainText('R$ 12.000,00');
  await expect(sheet(page).getByTestId('detalhe-combinado')).toContainText('a confirmar');
  const created = await dealByTitle(page, MAIN);
  expect(created.est_value_cents).toBe(1200000);
  expect(created.stage).toBe('negociacao');
  await closeSheet(page);

  const card = page.getByTestId('coluna-negociacao').getByTestId('oportunidade-cartao').filter({ hasText: MAIN });
  await expect(card).toContainText(CLIENT);
  await expect(card).toContainText('vencido');
  await expect(card.locator('[data-overdue="true"]')).toBeVisible();
  await expect(card).toContainText('R$ 12.000,00');

  // ocultar valores vale aqui também
  await page.getByRole('button', { name: 'Ocultar valores' }).click();
  await expect(card).toContainText('R$ •••••');
  await expect(card).not.toContainText('12.000');
  await page.getByRole('button', { name: 'Mostrar valores' }).click();
  await expect(card).toContainText('R$ 12.000,00');

  await tab(page, 'Visão geral').click();
  const overdue = page.getByTestId('numero-vencidos');
  await expect(overdue).toHaveAttribute('data-highlight', 'true');
  await expect(overdue).toContainText('1');
  await context.close();
});

test('avança para Implantação pelo seletor e aparece no portfólio', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=oportunidades' });
  await page.getByTestId('oportunidade-cartao').filter({ hasText: MAIN }).click();
  await expect(sheet(page).getByRole('heading', { name: MAIN })).toBeVisible();
  await pick(page, 'Mudar para', 'Implantação');
  await sheet(page).getByLabel('Nota (opcional)').fill('Fechou na reunião');
  await sheet(page).getByRole('button', { name: 'Mudar estágio' }).click();
  await expect(sheet(page).getByTestId('detalhe-estagio')).toContainText('Implantação');
  await expect(sheet(page).getByTestId('linha-do-tempo')).toContainText('Fechou na reunião');
  await expect(sheet(page).getByTestId('linha-do-tempo')).toContainText('Negociação → Implantação');
  await closeSheet(page);
  await expect(page.getByTestId('coluna-negociacao')).not.toContainText(MAIN);

  await tab(page, 'Portfólio').click();
  const group = page.getByTestId('portfolio-grupo-cliente').filter({ hasText: CLIENT });
  await expect(group.getByTestId('portfolio-negocio').filter({ hasText: MAIN })).toContainText('Implantação');
  await context.close();
});

test('ligado a uma frente, mostra o próximo passo da frente com link para Frentes', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP, { path: '/negocios?aba=portfolio' });
  await page.getByTestId('portfolio-negocio').filter({ hasText: MAIN }).getByRole('button').first().click();
  await sheet(page).getByRole('button', { name: 'Editar', exact: true }).click();
  await pick(page, 'Frente ligada', 'CatálogoZap');
  await sheet(page).getByRole('button', { name: 'Salvar negócio' }).click();
  const step = sheet(page).getByTestId('detalhe-proximo-passo');
  await expect(step).toContainText('Próximo passo da frente');
  await expect(step).toContainText(FRENTE_STEP);
  await expect(step.getByRole('link', { name: 'Abrir frente' })).toHaveAttribute('href', '/frentes');
  await closeSheet(page);

  const row = page.getByTestId('portfolio-negocio').filter({ hasText: MAIN });
  await expect(row).toContainText('Frente CatálogoZap');
  await expect(row).toContainText(FRENTE_STEP);
  await expect(row.getByRole('link', { name: 'Abrir frente' })).toHaveAttribute('href', '/frentes');
  await tab(page, 'Visão geral').click();
  await expect(page.getByTestId('grupo-cliente').filter({ hasText: CLIENT })).toContainText(FRENTE_STEP);
  await context.close();
});

test('Perdido só habilita o botão com o motivo', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=oportunidades' });
  const client = (await api(page, 'GET', '/api/business/clients')).find((c) => c.name === CLIENT);
  await api(page, 'POST', '/api/business/deals', {
    title: LOST, type: 'projeto', category: 'software', stage: 'negociacao', client_id: client.id,
  });
  // Outra oportunidade que fica aberta: só a escolhida sai da lista.
  await api(page, 'POST', '/api/business/deals', {
    title: OPEN, type: 'servico_recorrente', category: 'agente_ia', stage: 'prospeccao', client_id: client.id,
    next_step: 'Apresentar a demonstração', est_value_cents: 450000,
  });
  await page.reload();
  await page.getByTestId('oportunidade-cartao').filter({ hasText: LOST }).click();
  await pick(page, 'Mudar para', 'Perdido');
  const button = sheet(page).getByRole('button', { name: 'Mudar estágio' });
  await expect(sheet(page).getByLabel('Motivo da perda')).toBeVisible();
  await expect(button).toBeDisabled();
  await sheet(page).getByLabel('Motivo da perda').fill('   ');
  await expect(button).toBeDisabled();
  await sheet(page).getByLabel('Motivo da perda').fill('Fechou com outro fornecedor');
  await expect(button).toBeEnabled();
  await button.click();
  await expect(sheet(page).getByTestId('detalhe-estagio')).toContainText('Perdido');
  await expect(sheet(page)).toContainText('Motivo da perda: Fechou com outro fornecedor');
  await closeSheet(page);
  await expect(panel(page)).not.toContainText(LOST);
  await expect(page.getByTestId('coluna-prospeccao')).toContainText(OPEN);
  await context.close();
});

test('registra nota e ela aparece na linha do tempo com autor e data', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=portfolio' });
  await page.getByTestId('portfolio-negocio').filter({ hasText: MAIN }).getByRole('button').first().click();
  await sheet(page).getByLabel('Registrar nota').fill(NOTE);
  await sheet(page).getByRole('button', { name: 'Registrar' }).click();
  const timeline = sheet(page).getByTestId('linha-do-tempo');
  const line = timeline.locator('li').filter({ hasText: NOTE });
  await expect(line).toContainText('Nota');
  await expect(line).toContainText('Jota');
  await expect(line).not.toContainText('João');
  await expect(line).toContainText(/\d{2}\/\d{2}/);
  await expect(sheet(page).getByLabel('Registrar nota')).toHaveValue('');
  await context.close();
});

test('recarregar: tudo continua lá', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP, { path: '/negocios?aba=portfolio' });
  await page.reload();
  const row = page.getByTestId('portfolio-negocio').filter({ hasText: MAIN });
  await expect(row).toContainText('Implantação');
  await expect(row).toContainText(FRENTE_STEP);
  await page.getByRole('button', { name: /Mostrar arquivo/ }).click();
  const archived = page.getByTestId('arquivo').getByTestId('portfolio-negocio').filter({ hasText: LOST });
  await expect(archived).toContainText('Perdido');
  await expect(archived).toContainText('Fechou com outro fornecedor');

  await row.getByRole('button').first().click();
  const timeline = sheet(page).getByTestId('linha-do-tempo');
  await expect(timeline).toContainText(NOTE);
  await expect(timeline).toContainText('Negociação → Implantação');
  await expect(sheet(page).getByTestId('detalhe-combinado')).toContainText('R$ 12.000,00');
  await sheet(page).getByRole('button', { name: CLIENT }).click();
  await expect(sheet(page).getByRole('heading', { name: CLIENT })).toBeVisible();
  const deals = sheet(page).getByTestId('detalhe-cliente');
  await expect(deals).toContainText(MAIN);
  await expect(deals).toContainText(LOST);
  await expect(sheet(page).getByTestId('linha-do-tempo')).toContainText(`Cliente criado: ${CLIENT}`);
  await context.close();
});

test('produto próprio sai sem cliente e cai em Produtos próprios', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  await page.getByRole('button', { name: 'Novo negócio' }).first().click();
  await expect(sheet(page).getByRole('heading', { name: 'Novo negócio' })).toBeVisible();
  await expect(sheet(page).getByLabel('Cliente', { exact: true })).toBeVisible();
  await pick(page, 'Tipo', 'Produto próprio');
  await expect(sheet(page).getByLabel('Cliente', { exact: true })).toHaveCount(0);
  await sheet(page).getByLabel('Título', { exact: true }).fill(OWN);
  await pick(page, 'Categoria', 'Software');
  await pick(page, 'Estágio inicial', 'Operação');
  await sheet(page).getByRole('button', { name: 'Criar negócio' }).click();
  await expect(sheet(page).getByRole('heading', { name: OWN })).toBeVisible();
  const own = await dealByTitle(page, OWN);
  expect(own.client_id).toBeNull();
  expect(own.type).toBe('produto_proprio');
  await closeSheet(page);

  await expect(page.getByTestId('grupo-produtos-proprios')).toContainText(OWN);
  await expect(page.getByTestId('grupo-cliente').filter({ hasText: OWN })).toHaveCount(0);
  await tab(page, 'Portfólio').click();
  await expect(page.getByTestId('portfolio-produtos-proprios')).toContainText(OWN);
  await expect(page.getByTestId('portfolio-grupo-cliente').filter({ hasText: OWN })).toHaveCount(0);
  await context.close();
});

test('conflito de revisão: avisa, recarrega e mantém o que foi digitado', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP, { path: '/negocios?aba=portfolio' });
  await page.getByTestId('portfolio-negocio').filter({ hasText: MAIN }).getByRole('button').first().click();
  await sheet(page).getByRole('button', { name: 'Editar', exact: true }).click();
  const title = sheet(page).getByLabel('Título', { exact: true });
  await title.fill(MAIN_EDITED);
  await sheet(page).getByLabel('Mensalidade', { exact: true }).fill('1.500,00');

  // Outra gravação no mesmo negócio entre abrir e salvar.
  const before = await dealByTitle(page, MAIN);
  await api(page, 'PATCH', `/api/business/deals/${before.id}`, {
    doc_url: 'https://docs.exemplo.com/proposta', expected_revision: before.revision,
  });

  const save = sheet(page).getByRole('button', { name: 'Salvar negócio' });
  await save.click();
  await expect(sheet(page).getByTestId('aviso-formulario')).toContainText('Este registro mudou em outro lugar');
  await expect(sheet(page).getByTestId('form-negocio')).toBeVisible();
  await expect(title).toHaveValue(MAIN_EDITED);
  await expect(sheet(page).getByLabel('Mensalidade', { exact: true })).toHaveValue('1.500,00');
  await expect(save).toBeEnabled();

  await save.click();
  await expect(sheet(page).getByRole('heading', { name: MAIN_EDITED })).toBeVisible();
  const after = await dealByTitle(page, MAIN_EDITED);
  expect(after.monthly_cents).toBe(150000);
  expect(after.doc_url, 'a mudança do outro lado ficou').toBe('https://docs.exemplo.com/proposta');
  expect(after.revision).toBe(before.revision + 2);
  await expect(sheet(page)).toContainText('docs.exemplo.com/proposta');
  await context.close();
});

test('aba pela URL, valor desconhecido cai na visão geral e o voltar troca de aba sem recarregar', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=oportunidades' });
  await expect(tab(page, 'Oportunidades')).toHaveAttribute('aria-selected', 'true');
  await page.goto('/negocios?aba=qualquer');
  await expect(tab(page, 'Visão geral')).toHaveAttribute('aria-selected', 'true');
  await page.goto('/negocios');
  await expect(tab(page, 'Visão geral')).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => {
    window.__semRecarga = true;
  });
  await tab(page, 'Portfólio').click();
  await expect(page).toHaveURL(/\/negocios\?aba=portfolio$/);
  await tab(page, 'Infra').click();
  await expect(page).toHaveURL(/aba=infra$/);
  await expect(panel(page)).toContainText('A saúde dos serviços entra quando o Argos começar a enviar.');
  await page.goBack();
  await expect(tab(page, 'Portfólio')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/aba=portfolio$/);
  await page.goBack();
  await expect(tab(page, 'Visão geral')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/negocios$/);
  expect(await page.evaluate(() => window.__semRecarga)).toBe(true);
  await context.close();
});

test('1440 px: clientes numa grade equilibrada e Produtos próprios em seção própria logo abaixo', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP);
  // Massa como a real: dois clientes com um negócio cada no portfólio e cinco produtos próprios.
  const cdl = await api(page, 'POST', '/api/business/clients', { name: 'CDL Balsas E2E', kind: 'empresa', status: 'ativo' });
  await api(page, 'POST', '/api/business/deals', {
    title: 'Site institucional', type: 'projeto', category: 'site', stage: 'implantacao', client_id: cdl.id, frente_slug: 'praxis',
  });
  for (const title of ['Jota Fit E2E', 'CatálogoZap E2E', 'CarteiraZap E2E', 'EncarteZap E2E']) {
    await api(page, 'POST', '/api/business/deals', { title, type: 'produto_proprio', category: 'software', stage: 'operacao' });
  }
  await page.reload();
  const grid = page.getByTestId('visao-grade-clientes');
  const groups = grid.getByTestId('grupo-cliente');
  await expect(groups).toHaveCount(2);
  const own = page.getByTestId('grupo-produtos-proprios');
  await expect(own.getByTestId('negocio-cartao')).toHaveCount(5);
  await expect(grid.getByTestId('negocio-cartao')).toHaveCount(2);

  const heights = [];
  for (const group of await groups.all()) heights.push((await group.boundingBox()).height);
  const spread = Math.max(...heights) - Math.min(...heights);
  expect(spread, `colunas dos clientes com alturas parecidas (${heights.join(', ')})`).toBeLessThanOrEqual(24);

  const gridBox = await grid.boundingBox();
  const ownBox = await own.boundingBox();
  expect(ownBox.y, 'Produtos próprios começa abaixo da grade de clientes').toBeGreaterThanOrEqual(gridBox.y + gridBox.height);
  expect(ownBox.y - (gridBox.y + gridBox.height), 'e logo abaixo, sem buraco').toBeLessThanOrEqual(40);
  // Cinco cartões em três colunas: duas fileiras, todas as fileiras começando na mesma borda esquerda.
  const cards = await own.getByTestId('negocio-cartao').all();
  const xs = new Set();
  const ys = new Set();
  for (const card of cards) {
    const box = await card.boundingBox();
    xs.add(Math.round(box.x));
    ys.add(Math.round(box.y));
  }
  expect(xs.size, 'três colunas no computador').toBe(3);
  expect(ys.size, 'duas fileiras').toBe(2);
  await context.close();
});

// 345 = 360 menos uma barra de rolagem fixa de 15 px; ali vale também a fonte de reserva da casa
// (Arial ou Liberation Sans, mais larga que a Inter), que aparece enquanto a Inter não chega.
for (const { width, fallbackFont } of [{ width: 360, fallbackFont: false }, { width: 345, fallbackFont: true }]) {
  test(`${width} px${fallbackFont ? ' com a fonte de reserva' : ''}: ações do cabeçalho com folga da borda do cartão`, async ({ browser }) => {
    const size = { name: String(width), viewport: { width, height: 780 }, mobile: true };
    const { context, page } = await openSession(browser, size);
    const header = page.getByTestId('negocios-cabecalho');
    if (fallbackFont) {
      await page.addStyleTag({ content: "[data-testid=negocios-cabecalho] * { font-family: 'Inter Fallback', sans-serif !important; }" });
    }
    await page.evaluate(() => document.fonts.ready);
    const card = await header.boundingBox();
    for (const name of ['Novo negócio', 'Novo cliente', /valores/]) {
      const button = header.getByRole('button', { name });
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      expect(box.x - card.x, `${name}: folga da borda esquerda do cartão`).toBeGreaterThanOrEqual(12);
      expect(card.x + card.width - (box.x + box.width), `${name}: folga da borda direita do cartão`).toBeGreaterThanOrEqual(12);
      if (typeof name === 'string') {
        const overflow = await button.evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(overflow, `${name}: texto inteiro dentro do botão`).toBeLessThanOrEqual(0);
      }
    }
    await context.close();
  });
}

for (const size of [SIZES[0], SIZES[1]]) {
  test(`${size.name} px: abas com esmaecimento do lado escondido e a ativa à vista por link direto`, async ({ browser }) => {
    // A última aba deixou de ser Infra quando a aba Quadro entrou depois dela (efc42cb): o teste usa a última aba real.
    const { context, page } = await openSession(browser, size, { path: '/negocios?aba=quadro' });
    const list = page.getByRole('tablist', { name: 'Áreas de Negócios' });
    // As contagens das abas chegam depois da primeira pintura e alargam a fileira; a tela reposiciona a aba ativa
    // no quadro seguinte. A medida espera esse assentamento (medido: 391 px contra 360 numa leitura única).
    await expect(async () => {
      const last = await tab(page, 'Quadro').boundingBox();
      expect(last.x, 'Quadro começa dentro da janela').toBeGreaterThanOrEqual(0);
      expect(last.x + last.width, 'Quadro termina dentro da janela').toBeLessThanOrEqual(size.viewport.width);
      const listBox = await list.boundingBox();
      expect(last.x + last.width, 'Quadro inteira dentro da fileira').toBeLessThanOrEqual(listBox.x + listBox.width + 0.5);
    }).toPass({ timeout: 5_000 });
    await expect(list).toHaveAttribute('data-fade-right', 'false');
    await expect(list).toHaveAttribute('data-fade-left', 'true');

    await page.goto('/negocios?aba=dinheiro');
    await expect(async () => {
      const money = await tab(page, 'Dinheiro').boundingBox();
      expect(money.x + money.width, 'Dinheiro inteira na janela').toBeLessThanOrEqual(size.viewport.width);
    }).toPass({ timeout: 5_000 });
    await expect(list).toHaveAttribute('data-fade-right', 'true');

    await page.goto('/negocios');
    await expect(list).toHaveAttribute('data-fade-left', 'false');
    await expect(list).toHaveAttribute('data-fade-right', 'true');
    // Rolar até o fim apaga o esmaecimento da direita.
    await list.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect(list).toHaveAttribute('data-fade-right', 'false');
    await expect(list).toHaveAttribute('data-fade-left', 'true');
    await expectNoSidewaysScroll(page, `${size.name} abas`);
    await context.close();
  });
}

for (const size of SIZES) {
  test(`${size.name} px: cinco abas e o detalhe sem rolagem lateral e sem erro de console`, async ({ browser }) => {
    const { context, page, consoleErrors } = await openSession(browser, size);
    const shoot = size.name !== '360';
    if (shoot) fs.mkdirSync(PRINTS, { recursive: true });
    for (const item of TABS) {
      await page.goto(item.id === 'visao' ? '/negocios' : `/negocios?aba=${item.id}`);
      await expect(tab(page, item.label)).toHaveAttribute('aria-selected', 'true');
      await expect(panel(page)).not.toHaveAttribute('aria-busy', 'true');
      if (item.id === 'dinheiro') await expect(page.getByTestId('dinheiro-numeros')).toBeVisible();
      if (item.id === 'infra') {
        await expect(panel(page)).toContainText('Sem leitura');
        await expect(panel(page)).not.toContainText('R$');
      }
      if (item.id === 'visao') {
        const money = page.getByTestId('visao-dinheiro');
        await expect(money).toHaveAttribute('data-reading', 'value');
        // Sem parcela nem custo: recebido, custos e resultado ficam sem dado, nunca R$ 0.
        for (const key of ['recebido', 'custos', 'resultado']) {
          await expect(money.getByTestId(`dinheiro-numero-${key}`)).toHaveAttribute('data-reading', 'none');
          await expect(money.getByTestId(`dinheiro-numero-${key}`)).not.toContainText('R$');
        }
        // Em operação só há produto próprio sem mensalidade: não falta número, a receita recorrente é zero de verdade.
        await expect(money.getByTestId('dinheiro-numero-recorrente')).toHaveText(/^Receita recorrente contratadaR\$\s?0,00nenhuma mensalidade em operação$/);
        await expect(page.getByTestId('visao-infra')).toContainText('Sem leitura');
      }
      if (item.id === 'portfolio') await expect(panel(page)).toContainText(MAIN_EDITED);
      await expectNoSidewaysScroll(page, `${size.name} ${item.label}`);
      if (shoot) await page.screenshot({ path: path.join(PRINTS, `${size.name}-${item.id}.png`), fullPage: true });
    }
    await page.goto('/negocios');
    await page.getByTestId('negocio-cartao').filter({ hasText: MAIN_EDITED }).click();
    await expect(sheet(page).getByRole('heading', { name: MAIN_EDITED })).toBeVisible();
    await expect(sheet(page).getByTestId('linha-do-tempo')).toContainText(NOTE);
    const box = await settledSheet(page);
    await expectNoSidewaysScroll(page, `${size.name} detalhe`);
    expect(Math.abs(box.x + box.width - size.viewport.width), 'painel encostado na borda direita, inteiro na janela').toBeLessThanOrEqual(1);
    if (size.mobile) expect(box.x, 'detalhe em tela cheia no celular').toBeLessThanOrEqual(1);
    else expect(box.width, 'painel lateral no computador').toBeLessThan(size.viewport.width / 2 + 40);
    if (shoot) await page.screenshot({ path: path.join(PRINTS, `${size.name}-detalhe.png`) });
    expect(consoleErrors, 'zero erro de console').toEqual([]);
    await context.close();
  });
}
