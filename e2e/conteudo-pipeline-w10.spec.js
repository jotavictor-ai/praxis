import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa apenas a pilha local descartável.');
test.describe.configure({ mode: 'serial' });

const day = offset => {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

async function seed(request) {
  const agent = { authorization: `Bearer ${process.env.PRAXIS_E2E_API_KEY}`, 'x-praxis-actor': 'athena' };
  const titles = [
    'A primeira corrida começa devagar', 'Rotina real de uma loja de bairro', 'Três ajustes no treino de força',
    'Bastidores da reposição de sexta', 'Série de mobilidade para começar', 'O que muda no corredor de higiene',
    'Como medir progresso sem pressa', 'Perguntas antes de voltar a correr', 'Um detalhe na ponta de gôndola',
  ];
  for (const [index, title] of titles.entries()) {
    const profile = index % 2 ? 'jotav.sg' : 'jotav.fit';
    const format = ['reels', 'carrossel', 'story'][index % 3];
    let response = await request.post('/api/content/cards', { headers: agent, data: {
      title, profile, format, origin: 'briefing', target_date: day(index % 7),
    } });
    expect(response.ok()).toBe(true);
    let card = await response.json();
    const moves = ['pauta', 'roteiro', 'aprovacao'];
    for (const stage of moves.slice(0, Math.min(index, 3))) {
      response = await request.post(`/api/content/cards/${card.id}/move`, { headers: agent, data: { stage, expected_revision: card.revision } });
      expect(response.ok()).toBe(true);
      card = await response.json();
    }
    if (index >= 4) {
      response = await request.post(`/api/content/cards/${card.id}/approve`, { data: { expected_revision: card.revision } });
      expect(response.ok()).toBe(true);
      card = await response.json();
      response = await request.post(`/api/content/cards/${card.id}/move`, { headers: agent, data: {
        stage: 'produzido', expected_revision: card.revision, produced_url: 'https://example.org/material/' + index,
      } });
      expect(response.ok()).toBe(true);
      card = await response.json();
    }
    if (index >= 5) {
      response = await request.post(`/api/content/cards/${card.id}/move`, { headers: agent, data: {
        stage: 'publicado', expected_revision: card.revision,
        published_url: 'https://example.org/publicacao/' + index, published_at: '2026-12-01T12:00:00Z',
      } });
      expect(response.ok()).toBe(true);
      card = await response.json();
    }
    if (index >= 6) {
      response = await request.post(`/api/content/cards/${card.id}/result`, { headers: agent, data: {
        expected_revision: card.revision, result: { alcance: 420 + index, measured_at: '2026-12-02T12:00:00Z' },
      } });
      expect(response.ok()).toBe(true);
    }
  }
  return titles;
}

test('o primeiro uso mantém a criação ao alcance na primeira dobra móvel', async ({ browser }) => {
  const view = await browser.newContext({ baseURL: process.env.PRAXIS_E2E_BASE, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await view.addInitScript(id => { localStorage.setItem('praxis:last-seen-release', id); localStorage.setItem('praxis:pwa-install-dismissed', '1'); }, latestRelease.id);
  expect((await view.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  const page = await view.newPage();
  await page.goto('/conteudo');
  const create = page.getByRole('button', { name: 'Criar a primeira peça' });
  await expect(create).toBeVisible();
  const box = await create.boundingBox();
  expect(box.y + box.height).toBeLessThan(760);
  await view.close();
});

test('o conteúdo apresenta fluxo, peças e semana com dados reais em desktop e celular', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: process.env.PRAXIS_E2E_BASE });
  const request = context.request;
  expect((await request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  const titles = await seed(request);
  await context.close();
  const pages = [];
  for (const width of [1440, 1024, 768, 390]) {
    const view = await browser.newContext({ baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390,
      timezoneId: 'America/Fortaleza', locale: 'pt-BR', reducedMotion: 'reduce' });
    await view.addInitScript(id => { localStorage.setItem('praxis:last-seen-release', id); localStorage.setItem('praxis:pwa-install-dismissed', '1'); }, latestRelease.id);
    expect((await view.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
    const page = await view.newPage();
    await page.goto('/conteudo');
    await expect(page.getByRole('button', { name: titles[0], exact: true })).toBeVisible();
    if ([1440, 390].includes(width)) {
      const dir = join('.agent-context', 'prints');
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: join(dir, `conteudo-w10-${width}.png`), fullPage: true, animations: 'disabled' });
    }
    pages.push({ page, view, width });
  }
  for (const { page, view, width } of pages) {
    await expect(page.getByTestId('content-pipeline')).toBeVisible();
    await expect(page.getByTestId('content-pipeline').getByText('Ideia', { exact: true })).toBeVisible();
    await expect(page.getByTestId('content-pipeline').getByText('Medido', { exact: true })).toBeVisible();
    await expect(page.getByTestId('content-week')).toBeVisible();
    await expect(page.getByTestId('content-week').getByText(titles[0])).toBeVisible();
    await expect(page.getByTestId('content-overview')).toContainText('Para aprovar');
    await expect(page.getByRole('button', { name: titles[0], exact: true }).getByTestId('piece-cover')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    if ([768, 1024].includes(width)) {
      const approval = page.getByTestId('content-pipeline').getByText('Aprovação', { exact: true });
      expect(await approval.evaluate(el => el.getBoundingClientRect().right <= el.closest('button').getBoundingClientRect().right - 2)).toBe(true);
      const cardWidth = await page.getByRole('button', { name: titles[0], exact: true }).evaluate(el => el.getBoundingClientRect().width);
      expect(cardWidth).toBeGreaterThanOrEqual(140);
    }
    if (width === 1440) {
      const tileTops = await page.getByTestId('content-overview').locator('.praxis-stat-tile').evaluateAll(tiles => tiles.map(tile => tile.getBoundingClientRect().top));
      expect(Math.max(...tileTops) - Math.min(...tileTops)).toBeLessThanOrEqual(1);
    }
    if (width === 390) {
      const approvalLabel = page.getByTestId('content-pipeline').getByText('Aprovação', { exact: true });
      expect(await approvalLabel.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(18);
      const card = page.getByRole('button', { name: titles[0], exact: true });
      expect(await card.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await page.getByTestId('content-pipeline').getByRole('button', { name: /^Medido: 3 peças/ }).click();
      await expect(page).toHaveURL(/etapa=medido/);
      expect(await page.locator('#quadro-de-pecas').evaluate(el => el === document.activeElement && el.getBoundingClientRect().top < innerHeight)).toBe(true);
      await page.getByRole('tab', { name: /^Medido/ }).click();
      await expect(page.getByRole('button', { name: titles[6], exact: true })).toBeVisible();
    }
    await view.close();
  }
});
