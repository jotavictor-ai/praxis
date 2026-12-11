// Negócios › Atividade (Mission Control, fase 5B): bloco Atividade na visão geral e os acabamentos da QA
// (resumo longo do Pior agora, "sem horas" na margem, mês fora da URL ao trocar de aba, botão Fechar).
// Parte de banco vazio e cria a própria massa com autores diferentes: a sessão (Jota) e a chave de agente
// da pilha com X-Praxis-Actor ana, alfred e midas, cada um no que a matriz deixa gravar, e o Argos no
// lote de infra. Grava dados, então roda só na pilha descartável:
//   npm run build && node scripts/e2e-local-stack.mjs -- npx playwright test e2e/negocios-atividade.spec.js
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { monthLabel, shiftMonth } from '../src/lib/businessMoney.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const AGENT_KEY = process.env.PRAXIS_E2E_API_KEY || '';
const PRINTS = path.resolve('.agent-context/prints');
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(d);
const MONTH = dayKey(new Date()).slice(0, 7);
const PREV = shiftMonth(MONTH, -1);

const CLIENT = 'Padaria Bom Pão';
const MENU = 'Cardápio digital';
const AGENT = 'Agente de atendimento';
const ANA_NOTE = 'Rodou o primeiro dia sem erro';
const ALFRED_DECISION = 'Retomar a proposta em janeiro';
const MONITOR = { key: 'agente:bom-pao', name: 'Agente Bom Pão' };
// Resumo técnico de várias linhas, como o Argos manda: no celular, sem recolher, ocupa a tela toda.
const LONG_SUMMARY = [
  'Falha no healthcheck: GET /health devolveu 502 Bad Gateway em 3 de 3 tentativas.',
  'Último deploy: 2026-12-01 22:40 (commit 8f3a2c1).',
  'Processo node reiniciado 4 vezes nos últimos 15 minutos (OOM killer, limite 512 MB).',
  'Fila de mensagens do WhatsApp com 37 itens pendentes; mais antigo há 22 minutos.',
  'Disco do volume /data em 91%; logs de 1,8 GB em /data/logs.',
  'Última resposta boa: 2026-12-02 06:58.',
].join('\n');
const LONG_SUMMARY_END = 'Última resposta boa';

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

/** Gravação pela sessão do navegador (autor joao, "Jota" na tela). */
async function api(page, method, url, data) {
  const res = await page.request.fetch(url, { method, data });
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

/** Gravação de agente: a chave da pilha com o autor declarado, como cada agente chama de verdade. */
async function as(actor, page, method, url, data) {
  const res = await page.request.fetch(url, {
    method,
    data,
    headers: { authorization: `Bearer ${AGENT_KEY}`, 'x-praxis-actor': actor },
  });
  expect(res.ok(), `${actor}: ${method} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const sheet = (page) => page.getByTestId('painel-negocios');
const block = (page) => page.getByTestId('visao-atividade');
const rows = (page) => block(page).getByTestId('atividade-linha');
const chip = (page, name) => block(page).getByTestId('atividade-filtro').getByRole('button', { name, exact: true });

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

/**
 * Todo texto visível dos cartões a pelo menos `min` px de cada borda do cartão. Linha escondida por
 * recorte (texto recolhido em três linhas, por exemplo) não está na tela e não conta.
 */
async function textTooCloseToEdges(page, selector, min = 10) {
  return page.evaluate(({ selector: sel, min: gap }) => {
    const problems = [];
    const clipOf = (el, card) => {
      for (let at = el; at && at !== card; at = at.parentElement) {
        if (getComputedStyle(at).overflow !== 'visible') return at.getBoundingClientRect();
      }
      return null;
    };
    for (const card of document.querySelectorAll(sel)) {
      const box = card.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent.trim();
        if (!text || node.parentElement.closest('.sr-only')) continue;
        const clip = clipOf(node.parentElement, card);
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (!r.width || !r.height) continue;
          if (clip && (r.top >= clip.bottom - 0.5 || r.bottom <= clip.top + 0.5)) continue;
          const least = Math.min(r.left - box.left, box.right - r.right, r.top - box.top, box.bottom - r.bottom);
          if (least < gap) problems.push(`${card.dataset.testid}: "${text.slice(0, 32)}" a ${least.toFixed(1)} px`);
        }
      }
    }
    return problems;
  }, { selector, min });
}

/** Print só do bloco, recortado do print de página inteira (o print de elemento pega a barra de abas presa por cima). */
async function shootBlock(page, file) {
  const box = await block(page).boundingBox();
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.screenshot({ path: file, fullPage: true, clip: { x: box.x, y: box.y + scrollY, width: box.width, height: box.height } });
}

/** Autor e texto de cada linha do bloco, na ordem da tela. */
async function readRows(page) {
  return rows(page).evaluateAll((items) => items.map((li) => ({
    actor: li.dataset.actor,
    who: li.querySelector('[data-testid="atividade-autor"]')?.textContent.trim(),
    text: li.textContent.replace(/\s+/g, ' ').trim(),
  })));
}

/** Pedidos de leitura da atividade que a tela faz (para provar que o filtro e o Ver mais vão à API). */
function watchActivity(page) {
  const seen = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.pathname === '/api/business/activity') seen.push(Object.fromEntries(url.searchParams));
  });
  return seen;
}

test('banco vazio: sem nenhuma gravação o bloco Atividade não aparece', async ({ browser }) => {
  expect(AGENT_KEY, 'a pilha local passa a chave de agente').toBeTruthy();
  const { context, page } = await openSession(browser, PHONE);
  await expect(page.getByText('Nenhum cliente nem negócio ainda')).toBeVisible();
  await expect(block(page)).toHaveCount(0);
  await expect(page.getByTestId('visao-atividade-erro')).toHaveCount(0);
  await context.close();
});

test('massa com quatro autores: cada linha com o autor certo, o resumo, o registro e quando', async ({ browser }) => {
  const { context, page, consoleErrors } = await openSession(browser, PHONE);
  // Sessão: cliente e o cardápio (dois "criado" do Jota).
  const client = await api(page, 'POST', '/api/business/clients', { name: CLIENT, kind: 'empresa', status: 'ativo' });
  const menu = await api(page, 'POST', '/api/business/deals', {
    slug: 'cardapio-bom-pao', title: MENU, type: 'projeto', category: 'site', stage: 'potencial', client_id: client.id,
  });
  // A.N.A.: cria o agente (em operação) e registra uma nota nele.
  await as('ana', page, 'POST', '/api/business/deals', {
    slug: 'agente-bom-pao', title: AGENT, type: 'servico_recorrente', category: 'agente_ia', stage: 'operacao', client_id: client.slug,
  });
  await as('ana', page, 'POST', '/api/business/events', { entity_type: 'deal', entity_id: 'agente-bom-pao', kind: 'nota', summary: ANA_NOTE });
  // Alfred: troca o estágio do cardápio e anota uma decisão no cliente.
  await as('alfred', page, 'POST', `/api/business/deals/${menu.id}/stage`, { stage: 'negociacao', expected_revision: menu.revision });
  await as('alfred', page, 'POST', '/api/business/events', { entity_type: 'client', entity_id: client.slug, kind: 'decisao', summary: ALFRED_DECISION });
  // Midas: o lote de dinheiro grava a mensalidade (sem horas de suporte) e um custo rateado.
  await as('midas', page, 'POST', '/api/business/money/ingest/midas', {
    generated_at: new Date().toISOString(),
    deals: [{ slug: 'agente-bom-pao', monthly_cents: 60000 }],
    costs: [{ key: 'vps-bom-pao', name: 'VPS', amount_cents: 8000, cadence: 'mensal', category: 'infra', allocations: [{ deal_slug: 'agente-bom-pao', share_bps: 5000 }] }],
  });

  await page.reload();
  await expect(rows(page)).toHaveCount(7);
  const lines = await readRows(page);
  expect(lines.map((line) => line.actor)).toEqual(['midas', 'alfred', 'alfred', 'ana', 'ana', 'joao', 'joao']);
  expect(lines.map((line) => line.who)).toEqual(['Midas', 'Alfred', 'Alfred', 'A.N.A.', 'A.N.A.', 'Jota', 'Jota']);
  expect(lines[0].text).toContain('Dinheiro alterado por Midas: mensalidade');
  expect(lines[0].text).toContain(AGENT);
  expect(lines[1].text).toContain(ALFRED_DECISION);
  expect(lines[1].text).toContain(CLIENT);
  // Troca de estágio sem nota: com os rótulos da tela, nunca o código da API.
  expect(lines[2].text).toContain('Potencial → Negociação');
  expect(lines[2].text).not.toContain('negociacao');
  expect(lines[3].text).toContain(ANA_NOTE);
  expect(lines[6].text).toContain(`Cliente criado: ${CLIENT}`);
  for (const line of lines) expect(line.text).toMatch(/hoje às \d{1,2}h(\d{2})?/);
  // Poucos itens: nada de "Ver mais".
  await expect(block(page).getByTestId('atividade-ver-mais')).toHaveCount(0);
  // Chips: Todos e só quem aparece, na ordem da tela.
  await expect(block(page).getByTestId('atividade-filtro').getByRole('button')).toHaveText(['Todos', 'A.N.A.', 'Alfred', 'Midas', 'Jota']);
  await expect(chip(page, 'Todos')).toHaveAttribute('aria-pressed', 'true');
  expect(consoleErrors, 'zero erro de console').toEqual([]);
  await context.close();
});

test('filtro por agente refaz a consulta na API e mostra só aquele autor', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP);
  const seen = watchActivity(page);
  await expect(rows(page)).toHaveCount(7);

  const asked = page.waitForRequest((req) => req.url().includes('/api/business/activity') && new URL(req.url()).searchParams.get('actor') === 'alfred');
  await chip(page, 'Alfred').click();
  await asked;
  await expect(chip(page, 'Alfred')).toHaveAttribute('aria-pressed', 'true');
  await expect(block(page)).toHaveAttribute('data-actor', 'alfred');
  await expect(rows(page)).toHaveCount(2);
  expect((await readRows(page)).map((line) => line.who)).toEqual(['Alfred', 'Alfred']);
  // Os chips continuam todos: filtrar não esconde os outros autores.
  await expect(block(page).getByTestId('atividade-filtro').getByRole('button')).toHaveCount(5);

  await chip(page, 'Jota').click();
  await expect(rows(page)).toHaveCount(2);
  expect((await readRows(page)).every((line) => line.who === 'Jota')).toBe(true);
  expect(seen.some((q) => q.actor === 'joao' && q.limit === '10')).toBe(true);

  await chip(page, 'Todos').click();
  await expect(rows(page)).toHaveCount(7);
  await context.close();
});

test('Ver mais traz a página seguinte pelo cursor, sem repetir item, e some quando acaba', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  // Mais 8 notas da A.N.A. (15 gravações no total): duas páginas de 10.
  for (let i = 1; i <= 8; i += 1) {
    await as('ana', page, 'POST', '/api/business/events', { entity_type: 'deal', entity_id: 'agente-bom-pao', kind: 'nota', summary: `Acompanhamento ${i}` });
  }
  const seen = watchActivity(page);
  await page.reload();
  await expect(rows(page)).toHaveCount(10);
  const first = await rows(page).evaluateAll((items) => items.map((li) => li.textContent));
  expect(first[0]).toContain('Acompanhamento 8');

  const more = block(page).getByTestId('atividade-ver-mais');
  await expect(more).toBeVisible();
  const next = page.waitForRequest((req) => req.url().includes('/api/business/activity') && new URL(req.url()).searchParams.has('before'));
  await more.click();
  const cursor = new URL((await next).url()).searchParams.get('before');
  expect(cursor).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  await expect(rows(page)).toHaveCount(15);
  const all = await rows(page).evaluateAll((items) => items.map((li) => li.textContent));
  expect(new Set(all).size, 'nenhuma linha repetida').toBe(15);
  expect(all.slice(0, 10)).toEqual(first);
  expect(all.at(-1)).toContain(`Cliente criado: ${CLIENT}`);
  await expect(more).toHaveCount(0);
  // A sondagem dos autores (limit=1 por autor) também lê sem cursor: conta só a página do bloco (limit=10).
  expect(seen.filter((q) => !q.before && !q.actor && q.limit === '10').length, 'a primeira página não foi pedida de novo').toBe(1);
  await context.close();
});

test('chip de autor que só tem gravação na segunda página aparece pela sondagem e filtra', async ({ browser }) => {
  // Depois das 8 notas extras, a primeira página (10) não tem nenhuma gravação do Jota: as duas dele estão na segunda.
  const { context, page } = await openSession(browser, DESKTOP);
  // A contagem começa depois de a primeira carga assentar: sem esta espera, as leituras da tela aberta pelo
  // login ainda saem depois de o observador entrar e somam com as da recarga (medido: duas sondagens por autor).
  await expect(rows(page)).toHaveCount(10);
  const seen = watchActivity(page);
  await page.reload();
  await expect(rows(page)).toHaveCount(10);
  expect((await readRows(page)).some((line) => line.actor === 'joao'), 'primeira página sem o Jota').toBe(false);
  // Todo autor com gravação ganha chip; quem não tem (Argos, Sêneca, Athena) não ganha.
  await expect(block(page).getByTestId('atividade-filtro').getByRole('button')).toHaveText(['Todos', 'A.N.A.', 'Alfred', 'Midas', 'Jota']);
  const probes = seen.filter((q) => q.limit === '1');
  expect(probes.map((q) => q.actor).sort(), 'uma sondagem por autor conhecido').toEqual(['alfred', 'ana', 'argos', 'athena', 'joao', 'midas', 'seneca']);
  expect(probes.every((q) => !q.before)).toBe(true);

  await chip(page, 'Jota').click();
  await expect(block(page)).toHaveAttribute('data-actor', 'joao');
  await expect(rows(page)).toHaveCount(2);
  expect((await readRows(page)).map((line) => line.who)).toEqual(['Jota', 'Jota']);
  await context.close();
});

test('a sondagem não segura o bloco: sem resposta ou com falha, vale a lista carregada', async ({ browser }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { context, page, consoleErrors } = await openSession(browser, PHONE, {
    before: (p) => p.route('**/api/business/activity**', async (route) => {
      if (new URL(route.request().url()).searchParams.get('limit') !== '1') return route.fallback();
      await held;
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error","message":"e2e"}' });
    }),
  });
  // Sondagem presa: as linhas e os chips da página carregada já estão na tela.
  await expect(rows(page)).toHaveCount(10);
  await expect(block(page).getByTestId('atividade-filtro').getByRole('button')).toHaveText(['Todos', 'A.N.A.', 'Alfred', 'Midas']);
  // Sondagem falhou: continua o comportamento de antes, sem erro no bloco.
  release();
  await expect.poll(() => consoleErrors.filter((text) => /status of 500/.test(text)).length).toBeGreaterThan(0);
  await expect(block(page).getByTestId('atividade-filtro').getByRole('button')).toHaveText(['Todos', 'A.N.A.', 'Alfred', 'Midas']);
  await expect(rows(page)).toHaveCount(10);
  await expect(page.getByTestId('visao-atividade-erro')).toHaveCount(0);
  await context.close();
});

test('tocar no negócio ou no cliente da linha abre o detalhe', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  // Depois das notas extras, a troca de estágio está na segunda página.
  await block(page).getByTestId('atividade-ver-mais').click();
  const stageRow = rows(page).filter({ hasText: 'Potencial → Negociação' });
  await stageRow.getByRole('button').click();
  await expect(sheet(page).getByRole('heading', { name: MENU })).toBeVisible();
  await expect(sheet(page).getByTestId('detalhe-estagio')).toContainText('Negociação');
  // A linha do tempo usa o mesmo nome da Atividade para o dono: "Jota", nunca "João" nem "Você".
  const created = sheet(page).getByTestId('linha-do-tempo').locator('li').filter({ hasText: `Negócio criado: ${MENU}` });
  await expect(created).toContainText('Jota');
  await expect(sheet(page).getByTestId('linha-do-tempo')).not.toContainText(/João|Você/);
  await sheet(page).getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet(page)).toHaveCount(0);

  await rows(page).filter({ hasText: ALFRED_DECISION }).getByRole('button').click();
  await expect(sheet(page).getByRole('heading', { name: CLIENT })).toBeVisible();
  await expect(sheet(page).getByTestId('linha-do-tempo')).toContainText(ALFRED_DECISION);
  await context.close();
});

test('com dado mas sem atividade lida, o bloco não aparece e a visão geral segue inteira', async ({ browser }) => {
  let served = 0;
  const { context, page } = await openSession(browser, PHONE, {
    before: (p) => p.route('**/api/business/activity**', (route) => {
      served += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }),
  });
  await expect(page.getByTestId('numeros-negocios')).toBeVisible();
  await expect(page.getByTestId('grupo-cliente').filter({ hasText: CLIENT })).toBeVisible();
  await expect.poll(() => served, { message: 'a leitura da atividade foi respondida' }).toBeGreaterThan(0);
  await expect(page.locator('[role="status"][aria-label="Carregando a atividade"]')).toHaveCount(0);
  await expect(block(page)).toHaveCount(0);
  await context.close();
});

test('falha de leitura provocada: erro com Tentar novamente no bloco, sem derrubar a visão geral', async ({ browser }) => {
  let failing = true;
  const { context, page } = await openSession(browser, PHONE, {
    before: (p) => p.route('**/api/business/activity**', (route) => (failing
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error","message":"e2e"}' })
      : route.fallback())),
  });
  const failure = page.getByTestId('visao-atividade-erro');
  await expect(failure).toBeVisible({ timeout: 20_000 });
  await expect(failure).toContainText('a atividade');
  await expect(block(page)).toHaveCount(0);
  // O resto da visão geral fica de pé.
  await expect(page.getByTestId('numeros-negocios')).toBeVisible();
  await expect(page.getByTestId('grupo-cliente').filter({ hasText: CLIENT })).toBeVisible();
  await expect(page.getByTestId('visao-dinheiro')).toBeVisible();
  await expect(page.getByTestId('negocios-erro')).toHaveCount(0);

  failing = false;
  await failure.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(rows(page)).toHaveCount(10);
  await expect(failure).toHaveCount(0);
  await context.close();
});

test('Infra, Pior agora: resumo longo recolhido em três linhas, ver tudo abre no lugar e ver menos recolhe', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE);
  await as('argos', page, 'POST', '/api/infra/ingest/argos', {
    generated_at: new Date().toISOString(),
    monitors: [{ key: MONITOR.key, kind: 'agente', name: MONITOR.name, host_label: 'VPS Hermes', expected_every_minutes: 15, deal_slugs: ['agente-bom-pao'] }],
    readings: [{ monitor_key: MONITOR.key, status: 'falha', summary: LONG_SUMMARY, checked_at: new Date(Date.now() - 2 * 60_000).toISOString() }],
  });
  await page.goto('/negocios?aba=infra');
  const summary = page.getByTestId('infra-pior-resumo');
  await expect(summary).toHaveAttribute('data-open', 'false');
  const lineHeight = await summary.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  const closed = (await summary.boundingBox()).height;
  expect(closed, 'recolhido em até três linhas').toBeLessThanOrEqual(lineHeight * 3 + 1);
  const toggle = page.getByTestId('infra-pior').getByRole('button', { name: 'ver tudo' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(summary).toHaveAttribute('data-open', 'true');
  const open = (await summary.boundingBox()).height;
  expect(open, 'aberto, o texto inteiro').toBeGreaterThan(closed + lineHeight * 2);
  const less = page.getByTestId('infra-pior').getByRole('button', { name: 'ver menos' });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  await expectNoSidewaysScroll(page, '390 Pior agora aberto');
  await less.click();
  await expect(summary).toHaveAttribute('data-open', 'false');
  expect((await summary.boundingBox()).height).toBeLessThanOrEqual(lineHeight * 3 + 1);

  // O histórico do monitor continua com o texto inteiro.
  await page.getByTestId('infra-pior').getByRole('button', { name: MONITOR.name }).click();
  const history = page.getByTestId('painel-infra');
  await expect(history).toBeVisible();
  const last = history.getByText(LONG_SUMMARY_END, { exact: false }).last();
  await expect(last).toBeVisible();
  await expect(last).toHaveCSS('-webkit-line-clamp', 'none');
  await context.close();
});

test('Dinheiro, margem por negócio: hora vazia diz "sem horas" e nenhum texto de Negócios tem travessão', async ({ browser }) => {
  const { context, page } = await openSession(browser, DESKTOP, { path: '/negocios?aba=dinheiro' });
  const support = page.getByTestId('margem-linha').filter({ hasText: AGENT }).getByTestId('margem-suporte');
  await expect(support).toHaveText('sem horas');
  for (const target of ['/negocios', '/negocios?aba=portfolio', '/negocios?aba=oportunidades', '/negocios?aba=dinheiro', '/negocios?aba=infra']) {
    await page.goto(target);
    await expect(page.getByRole('tabpanel')).not.toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('tabpanel').locator('[role="status"][aria-busy="true"]')).toHaveCount(0);
    const text = await page.locator('main').innerText();
    expect(text, `${target}: sem travessão`).not.toMatch(/[—–]/);
  }
  await context.close();
});

test('mês fora da URL ao sair da aba Dinheiro; o voltar do navegador devolve o mês', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: `/negocios?aba=dinheiro&mes=${PREV}` });
  const picker = page.getByTestId('dinheiro-mes');
  await expect(picker).toContainText(monthLabel(PREV));
  await tab(page, 'Visão geral').click();
  await expect(page).toHaveURL(/\/negocios$/);
  await tab(page, 'Infra').click();
  await expect(page).toHaveURL(/\/negocios\?aba=infra$/);
  await tab(page, 'Dinheiro').click();
  await expect(page).toHaveURL(/\/negocios\?aba=dinheiro$/);
  await expect(picker).toContainText(monthLabel(MONTH));
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`aba=dinheiro&mes=${PREV}$`));
  await expect(picker).toContainText(monthLabel(PREV));
  await context.close();
});

test('painéis e diálogos de Negócios fecham por um botão chamado Fechar', async ({ browser }) => {
  const { context, page } = await openSession(browser, PHONE, { path: '/negocios?aba=dinheiro' });
  await page.getByTestId('custo').filter({ hasText: 'VPS' }).getByRole('button', { name: 'Ratear VPS' }).click();
  const dialog = page.getByTestId('dialogo-rateio');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto('/negocios');
  await rows(page).filter({ hasText: 'Acompanhamento 8' }).getByRole('button').click();
  await expect(sheet(page).getByRole('heading', { name: AGENT })).toBeVisible();
  await expect(sheet(page).getByRole('button', { name: 'Close' })).toHaveCount(0);
  await sheet(page).getByRole('button', { name: 'Fechar', exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
  await context.close();
});

for (const size of SIZES) {
  test(`${size.name} px: bloco, detalhe e falha sem rolagem lateral, texto longe da borda e zero erro de console`, async ({ browser }) => {
    const { context, page, consoleErrors } = await openSession(browser, size);
    const shoot = size.name !== '360';
    if (shoot) fs.mkdirSync(PRINTS, { recursive: true });
    await expect(rows(page)).toHaveCount(10);
    await expect(page.getByRole('tabpanel')).not.toHaveAttribute('aria-busy', 'true');
    await expectNoSidewaysScroll(page, `${size.name} visão geral`);
    expect(await textTooCloseToEdges(page, '[data-testid="visao-atividade"]'), `${size.name} bloco: texto a 10 px da borda`).toEqual([]);
    if (shoot) {
      await page.screenshot({ path: path.join(PRINTS, `atividade-${size.name}-visao.png`), fullPage: true });
      await shootBlock(page, path.join(PRINTS, `atividade-${size.name}-bloco.png`));
    }
    await chip(page, 'Alfred').click();
    await expect(rows(page)).toHaveCount(2);
    await expectNoSidewaysScroll(page, `${size.name} filtro`);
    if (shoot) await shootBlock(page, path.join(PRINTS, `atividade-${size.name}-filtro.png`));
    await chip(page, 'Todos').click();
    await block(page).getByTestId('atividade-ver-mais').click();
    await expect(rows(page)).toHaveCount(15);
    await expect(rows(page).last().getByTestId('atividade-autor')).toHaveText('Jota');
    await expectNoSidewaysScroll(page, `${size.name} ver mais`);
    if (shoot) await shootBlock(page, path.join(PRINTS, `atividade-${size.name}-jota.png`));
    expect(await textTooCloseToEdges(page, '[data-testid="visao-atividade"]'), `${size.name} bloco aberto: texto a 10 px da borda`).toEqual([]);

    await rows(page).filter({ hasText: 'Potencial → Negociação' }).getByRole('button').click();
    await expect(sheet(page).getByRole('heading', { name: MENU })).toBeVisible();
    await settledSheet(page);
    await expectNoSidewaysScroll(page, `${size.name} detalhe`);
    if (shoot) await page.screenshot({ path: path.join(PRINTS, `atividade-${size.name}-detalhe.png`) });
    await sheet(page).getByRole('button', { name: 'Fechar', exact: true }).click();

    await page.goto('/negocios?aba=infra');
    await expect(page.getByTestId('infra-pior-resumo')).toBeVisible();
    await expectNoSidewaysScroll(page, `${size.name} infra`);
    expect(await textTooCloseToEdges(page, '[data-testid="infra-pior"]'), `${size.name} Pior agora: texto a 10 px da borda`).toEqual([]);
    if (shoot) await page.getByTestId('infra-pior').screenshot({ path: path.join(PRINTS, `atividade-${size.name}-pior-agora.png`) });

    // Estado sem leitura: a atividade falha e o bloco mostra o erro no lugar dele.
    await page.route('**/api/business/activity**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error","message":"e2e"}' }));
    await page.goto('/negocios');
    await expect(page.getByTestId('visao-atividade-erro')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('numeros-negocios')).toBeVisible();
    await expectNoSidewaysScroll(page, `${size.name} falha`);
    if (shoot) await page.screenshot({ path: path.join(PRINTS, `atividade-${size.name}-sem-leitura.png`), fullPage: true });
    // A falha provocada sai no console do navegador como recurso 500: não conta como erro da tela.
    expect(consoleErrors.filter((text) => !/status of 500/.test(text)), 'zero erro de console').toEqual([]);
    await context.close();
  });
}
