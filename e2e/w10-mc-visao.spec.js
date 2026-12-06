import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { fortalezaDateKey } from '../src/lib/dates.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.describe.configure({ mode: 'serial' });
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR' });

const PRINTS = join('.agent-context', 'prints');
const dayAgo = (today, n) => new Date(Date.parse(today + 'T12:00:00-03:00') - n * 86_400_000).toISOString().slice(0, 10);

test('visão geral vira painel de comando com estado, variação e atividade legível em 1440 e 390', async ({ browser }) => {
  const today = fortalezaDateKey();
  const synthetic = [0, 0, 1, 1, 2, 2, 3, 4, 4, 5, 6, 6, 8, 9, 12, 13]
    .map((offset, index) => ({ id: `mc-dia-${index}`, kind: 'nota', actor: index % 2 ? 'ana' : 'joao', created_at: `${dayAgo(today, offset)}T12:00:00-03:00` }));
  const screens = [];
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
      reducedMotion: 'reduce',
    });
    await context.addInitScript(id => {
      localStorage.setItem('praxis:last-seen-release', id);
      localStorage.setItem('praxis:pwa-install-dismissed', '1');
    }, latestRelease.id);
    const page = await context.newPage();
    expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
    if (width === 1440) {
      const client = await page.request.post('/api/business/clients', { data: { name: 'Casa Aurora', slug: 'casa-aurora-w10', kind: 'empresa', status: 'ativo' } });
      expect(client.ok()).toBe(true);
      const { id: clientId } = await client.json();
      for (const [title, slug, stage, category] of [
        ['Agente Aurora', 'agente-aurora-w10', 'operacao', 'agente_ia'],
        ['Atendimento Aurora', 'atendimento-aurora-w10', 'implantacao', 'agente_ia'],
        ['Expansão Aurora', 'expansao-aurora-w10', 'negociacao', 'software'],
      ]) {
        const deal = await page.request.post('/api/business/deals', { data: { title, slug, stage, category, type: 'servico_recorrente', client_id: clientId } });
        expect(deal.ok()).toBe(true);
      }
      const headers = { Authorization: `Bearer ${process.env.PRAXIS_E2E_API_KEY}`, 'X-Praxis-Actor': 'midas' };
      expect((await page.request.post('/api/business/money/ingest/midas', { headers, data: {
        generated_at: new Date().toISOString(),
        deals: [{ slug: 'agente-aurora-w10', monthly_cents: 85000 }, { slug: 'expansao-aurora-w10', est_value_cents: 240000 }],
      } })).ok()).toBe(true);
      expect((await page.request.post('/api/infra/ingest/argos', {
        headers: { Authorization: `Bearer ${process.env.PRAXIS_E2E_API_KEY}`, 'X-Praxis-Actor': 'argos' },
        data: {
          generated_at: new Date().toISOString(),
          monitors: [{ key: 'agente:aurora-w10', kind: 'agente', name: 'Agente Aurora', expected_every_minutes: 15, deal_slugs: ['agente-aurora-w10'] }],
          readings: [{ monitor_key: 'agente:aurora-w10', checked_at: new Date().toISOString(), status: 'ok', summary: 'Atendimento disponível' }],
        },
      })).ok()).toBe(true);
    }
    await page.route('**/api/business/activity?**', route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('limit') === '100' && !params.has('kind')) return route.fulfill({ json: synthetic });
      return route.continue();
    });
    await page.goto('/negocios');
    await expect(page.getByTestId('numeros-negocios')).toBeVisible();
    await expect(page.getByRole('figure', { name: /16 registros nos 30 dias/ })).toBeVisible();
    mkdirSync(PRINTS, { recursive: true });
    const phase = await page.getByTestId('mc-command-hero').count() ? 'depois' : 'antes';
    await page.screenshot({ path: join(PRINTS, `mc-${phase}-${width}.png`), fullPage: true, animations: 'disabled' });
    screens.push({ page, context, width });
  }
  for (const { page, context, width } of screens) {
    const hero = page.getByTestId('mc-command-hero');
    await expect(hero).toContainText('3');
    await expect(hero).toContainText('2 no portfólio');
    await expect(page.getByTestId('mc-activity-trend')).toContainText('+8');
    await expect(page.getByTestId('mc-activity-heatmap').locator('svg rect')).toHaveCount(30);
    await expect(page.getByTestId('mc-agent-fronts')).toContainText('Agente Aurora');
    await expect(page.getByTestId('mc-agent-fronts').getByRole('button', { name: /Agente Aurora/ })).toContainText('Tudo certo');
    await expect(page.getByTestId('mc-agent-fronts').getByRole('button', { name: /Atendimento Aurora/ })).toContainText('Sem monitor ligado');
    for (const control of [
      page.locator('section[aria-labelledby="visao-portfolio"]').getByRole('button', { name: 'Ver tudo' }),
      page.locator('section[aria-labelledby="visao-oportunidades"]').getByRole('button', { name: 'Ver tudo' }),
      page.getByTestId('visao-atividade').getByTestId('atividade-linha').first().getByRole('button'),
    ]) {
      expect((await control.boundingBox()).height, `alvo de toque em ${width}px`).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await context.close();
  }
});

test('atividade sem registros mostra ilustração e ação contextual', async ({ page, context }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  expect((await page.request.post('/api/business/deals', { data: {
    title: 'Negócio sem atividade W10', slug: 'sem-atividade-w10', type: 'produto_proprio', category: 'software', stage: 'operacao',
  } })).ok()).toBe(true);
  await page.route('**/api/business/activity?**', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('limit') === '100' && !params.has('kind')) return route.fulfill({ json: [] });
    return route.continue();
  });
  await page.goto('/negocios');
  const empty = page.getByTestId('negocios-atividade-vazia');
  await expect(empty).toBeVisible();
  await expect(empty.getByTestId('mc-activity-empty-art')).toBeVisible();
  await expect(empty.getByRole('button', { name: 'Criar negócio' })).toBeVisible();
});
