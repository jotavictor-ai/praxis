import { verificarContrasteAA } from './contraste.js';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { fortalezaDateKey } from '../src/lib/dates.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'A massa pertence à pilha descartável.');
test.describe.configure({ mode: 'serial' });
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR' });

const login = (request) => request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
const panel = (page) => page.getByRole('tabpanel');
const withinWidth = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize().width);

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await login(page.request)).ok()).toBe(true);
});

async function send(request, route, data, actor) {
  const headers = actor && { Authorization: `Bearer ${process.env.PRAXIS_E2E_API_KEY}`, 'X-Praxis-Actor': actor };
  const res = await request.post(route, { data, headers });
  expect(res.ok(), route + ' · ' + res.status()).toBe(true);
  return res.json();
}

test('sem envio, Dinheiro e Infra explicam a origem dos dados e abrem a orientação', async ({ page }) => {
  for (const [tab, actor] of [['dinheiro', 'Midas'], ['infra', 'Argos']]) {
    await page.goto('/negocios?aba=' + tab);
    await expect(panel(page)).toContainText('Sem leitura');
    await expect(panel(page)).toContainText(actor);
    await expect(panel(page).locator('figure')).toHaveCount(0);
    await panel(page).getByText('Ver como os dados chegam').click();
    await expect(panel(page).locator('details[open] p')).toBeVisible();
    await withinWidth(page);
  }
});

test('cinco abas com dados, gráficos identificados, valores visíveis e detalhe do monitor', async ({ page }) => {
  const request = page.request;
  const client = await send(request, '/api/business/clients', { name: 'Oficina de teste', slug: 'oficina-n2', kind: 'empresa', status: 'ativo' });
  const makeDeal = (title, slug, stage) => send(request, '/api/business/deals', { title, slug, stage, type: 'servico_recorrente', category: 'software', client_id: client.id });
  await makeDeal('Atendimento de teste', 'atendimento-n2', 'operacao');
  await makeDeal('Proposta de teste', 'proposta-n2', 'negociacao');
  const day = fortalezaDateKey();
  await send(request, '/api/business/money/ingest/midas', {
    generated_at: new Date().toISOString(),
    deals: [{ slug: 'atendimento-n2', monthly_cents: 125000 }, { slug: 'proposta-n2', est_value_cents: 350000 }],
    receivables: [{ deal_slug: 'atendimento-n2', kind: 'mensalidade', amount_cents: 125000, received_on: day, due_on: day, status: 'recebida', external_ref: 'n2-rec' }],
    costs: [{ key: 'infra-n2', name: 'Hospedagem de teste', amount_cents: 20000, cadence: 'mensal', category: 'infra', allocations: [{ deal_slug: 'atendimento-n2', share_bps: 5000 }] }],
  }, 'midas');
  const now = Date.now();
  const monitorKey = 'site:oficina-n2';
  await send(request, '/api/infra/ingest/argos', {
    generated_at: new Date(now).toISOString(),
    monitors: [{ key: monitorKey, kind: 'site', name: 'Oficina de teste', expected_every_minutes: 15 }],
    readings: [9, 2].map((minutes, index) => ({
      monitor_key: monitorKey, checked_at: new Date(now - minutes * 60000).toISOString(),
      status: index ? 'ok' : 'atencao', summary: 'Checagem de teste', metrics: index ? { latency_ms: 128 } : null,
    })),
  }, 'argos');

  for (const [tab, title, value] of [
    ['visao', 'Funil de negócios', 'R$ 3,5 mil'],
    ['portfolio', 'Mensalidades por cliente', 'R$ 1.250'],
    ['oportunidades', 'Oportunidades por estágio', 'R$ 3.500'],
    // O gráfico passou a se chamar Fluxo em seis meses no commit 2bfe83a.
    ['dinheiro', 'Fluxo em seis meses', 'R$ 1.050'],
    ['infra', 'Monitores por grupo', 'Sites'],
  ]) {
    await page.goto('/negocios?aba=' + tab);
    const figure = panel(page).locator('figure[aria-label]').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await expect(figure).toBeVisible();
    await expect(figure).toContainText(value);
    if (tab === 'visao') await verificarContrasteAA(panel(page).locator('[data-testid^="visao-estagio-"] h3 .tabular-nums').first());
    if (tab === 'dinheiro') await verificarContrasteAA(panel(page).locator('h3 .font-normal.tabular-nums').first());
    if (tab === 'infra') {
      await verificarContrasteAA(panel(page).locator('[data-testid^="infra-grupo-"] h3 .tabular-nums').first());
      await verificarContrasteAA(panel(page).locator('[data-highlight="false"] dd').first(), 3);
    }
    await withinWidth(page);
  }
  const history = panel(page).locator('figure').filter({ hasText: 'Histórico do monitor' });
  // O histórico do monitor trocou as linhas do Recharts por barras de estado no commit 2bfe83a: uma barra por leitura.
  await expect(history.getByTestId('infra-historico-barras').locator('span')).toHaveCount(2);
  await history.locator('summary').click();
  await expect(history.getByRole('table')).toContainText('128 ms');
  await withinWidth(page);
  await page.getByTestId('infra-monitor').first().getByRole('button').first().click();
  await expect(page.getByTestId('infra-detalhe').locator('figure[aria-label]')).toBeVisible();
  await withinWidth(page);
});

test('leitura vencida aparece como Sem leitura, com o histórico acessível', async ({ page }) => {
  await page.route('**/api/infra/overview', async (route) => {
    const response = await route.fetch();
    const overview = await response.json();
    for (const group of overview.groups) {
      for (const monitor of group.monitors) monitor.checked_at = new Date(Date.now() - 3600000).toISOString();
    }
    await route.fulfill({ response, json: overview });
  });
  await page.goto('/negocios?aba=infra');
  await expect(panel(page)).toContainText('Sem leitura atual');
  await expect(page.getByTestId('infra-monitor')).toHaveAttribute('data-state', 'sem_leitura');
  await expect(panel(page).locator('figure')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ver detalhe do monitor' }).click();
  await expect(page.getByTestId('infra-detalhe-agora')).toContainText('Última leitura');
  await withinWidth(page);
});

test('atividade conta as páginas até o começo da janela de 30 dias', async ({ page }) => {
  const now = Date.now();
  const makeEvent = (i, at) => ({
    id: 'evento-n2-' + i, kind: 'nota', actor: 'joao', summary: 'Registro de teste',
    created_at: new Date(at).toISOString(), entity: null,
  });
  const first = Array.from({ length: 100 }, (_, i) => makeEvent(i, now - i * 1000));
  const second = [makeEvent(100, now - 86_400_000), makeEvent(101, now - 31 * 86_400_000)];
  let usedCursor = false;
  await page.route('**/api/business/activity?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('limit') !== '100' || params.has('kind')) return route.continue();
    usedCursor ||= params.get('before') === first.at(-1).created_at;
    return route.fulfill({ json: params.has('before') ? second : first });
  });
  await page.goto('/negocios');
  const chart = panel(page).getByRole('figure', { name: /101 registros nos 30 dias/ });
  await expect(chart).toBeVisible();
  expect(usedCursor).toBe(true);
  await chart.locator('summary').click();
  await expect(chart.locator('dl > div')).toHaveCount(30);
  await withinWidth(page);
});

test('erro em um resumo antigo permite reler a série sem perder o mês nem as margens', async ({ page }) => {
  const current = fortalezaDateKey().slice(0, 7);
  let fail = true;
  await page.route('**/api/business/money/summary?**', (route) => {
    const month = new URL(route.request().url()).searchParams.get('month');
    if (fail && month !== current) return route.fulfill({ status: 503, json: { error: 'indisponivel' } });
    return route.continue();
  });
  await page.goto('/negocios?aba=dinheiro');
  await expect(page.getByTestId('dinheiro-numeros')).toBeVisible();
  const retry = panel(page).getByRole('alert').filter({ hasText: 'histórico dos seis meses' });
  await expect(retry).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('margem-linha').first()).toBeVisible();
  fail = false;
  await retry.getByRole('button', { name: 'Tentar novamente' }).click();
  // O gráfico passou a se chamar Fluxo em seis meses no commit 2bfe83a.
  await expect(panel(page).getByRole('heading', { name: 'Fluxo em seis meses' })).toBeVisible();
  await withinWidth(page);
});

test('Dinheiro e Infra só baixam o código próprio quando a aba é aberta', async ({ page }) => {
  const scripts = [];
  page.on('request', req => {
    if (req.resourceType() === 'script') scripts.push(new URL(req.url()).pathname);
  });
  await page.goto('/negocios', { waitUntil: 'networkidle' });
  for (const [nome, arquivo] of [['Dinheiro', 'BusinessMoneyTab'], ['Infra', 'InfraTab']]) {
    const baixou = () => scripts.some(caminho => caminho.includes('/assets/' + arquivo + '-'));
    expect(baixou()).toBe(false);
    await page.getByRole('tab', { name: nome, exact: true }).click();
    await expect.poll(baixou, { timeout: 3500 }).toBe(true);
    await expect(page.getByRole('tab', { name: nome, exact: true })).toHaveAttribute('aria-selected', 'true');
  }
});
