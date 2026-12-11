import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR', serviceWorkers: 'block' });

async function login(page, context, data = { password: process.env.PRAXIS_E2E_PASSWORD }) {
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data })).ok()).toBe(true);
}

test('Ideias vazias permite limpar a busca e iniciar a primeira ideia', async ({ page, context }) => {
  await login(page, context, { username: process.env.PRAXIS_E2E_USER2, password: process.env.PRAXIS_E2E_PASSWORD2 });
  await page.goto('/ideias');
  await expect(page.getByText('Nenhuma ideia ainda')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Buscar ideias' }).fill('ainda não existe');
  await expect(page.getByText('Nenhuma ideia para esta busca')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Limpar busca' })).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: 'Limpar busca' }).click();
  await expect(page.getByText('Nenhuma ideia ainda')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nova ideia' }).last()).toBeVisible();
});

test('Desfazer não sobrescreve uma ficha alterada em outra leitura', async ({ page, context }) => {
  await login(page, context);
  const created = await page.request.post('/api/content/cards', { data: {
    title: 'Peça com revisão concorrente', profile: 'jotav.fit', format: 'reels', origin: 'briefing',
  } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  await page.goto('/conteudo?peca=' + encodeURIComponent(id));
  const detail = page.getByRole('dialog');
  await detail.getByRole('button', { name: 'Levar para Pauta' }).click();
  await expect(detail.getByRole('button', { name: 'Desfazer' })).toBeVisible();
  const current = await (await page.request.get('/api/content/cards/' + id)).json();
  const edited = await page.request.patch('/api/content/cards/' + id, { data: {
    expected_revision: current.revision, title: 'Peça atualizada em outra leitura',
  } });
  expect(edited.status()).toBe(200);
  await detail.getByRole('button', { name: 'Desfazer' }).click();
  await expect(detail.getByText('A peça mudou desde a sua leitura. Confira a ficha atualizada.')).toBeVisible();
  expect((await (await page.request.get('/api/content/cards/' + id)).json()).stage).toBe('pauta');
});

async function shot(page, name, width) {
  const phase = process.env.PRAXIS_W10_SHOT_PHASE;
  if (!phase) return;
  const dir = join('.agent-context', 'prints', phase);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}-${width}.png`), animations: 'disabled' });
}

for (const width of [390, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1, isMobile: width === 390, hasTouch: width === 390 });

    test('Conteúdo encontra uma peça e desfaz uma mudança reversível de etapa', async ({ page, context }) => {
      await login(page, context);
      const selected = `Guia de uma corrida tranquila ${width}`;
      const other = `Como preparar a semana ${width}`;
      for (const title of [selected, other]) {
        expect((await page.request.post('/api/content/cards', { data: {
          title, profile: 'jotav.fit', format: 'reels', origin: 'briefing', target_date: '2026-12-15',
        } })).status()).toBe(201);
      }
      await page.goto('/conteudo?perfil=jotav.fit');
      // A data fixa 2026-12-15 entrou na agenda de 7 dias (cf577bf), que repete a peça com data no nome: nome exato isola o cartão do quadro.
      await expect(page.getByRole('button', { name: selected, exact: true })).toBeVisible();
      await expect(page.getByText('Para aprovar', { exact: true })).toBeVisible({ timeout: 5000 });
      await shot(page, 'conteudo-quadro', width);
      const search = page.getByRole('searchbox', { name: 'Buscar peças' });
      await expect(search).toBeVisible({ timeout: 5000 });
      expect((await search.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await search.fill('corrida');
      await expect(page.getByRole('button', { name: selected, exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: other, exact: true })).toHaveCount(0);
      await search.fill('sem resultado');
      await expect(page.getByText('Nenhuma peça para esta busca')).toBeVisible();
      await page.getByRole('button', { name: 'Limpar busca' }).click();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      expect(await page.getByRole('button', { name: selected, exact: true }).evaluate(el => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThanOrEqual(0.001);
      await page.getByRole('button', { name: selected, exact: true }).click();
      const detail = page.getByRole('dialog');
      await expect(detail.getByRole('heading', { name: selected })).toBeVisible();
      await expect(detail.getByRole('progressbar', { name: 'Avanço da peça' })).toHaveAttribute('aria-valuenow', '1');
      await shot(page, 'conteudo-ficha', width);
      await detail.getByRole('button', { name: 'Levar para Pauta' }).click();
      await expect(detail.getByText('Pauta', { exact: true }).first()).toBeVisible();
      await expect(detail.getByRole('button', { name: 'Desfazer' })).toBeVisible({ timeout: 5000 });
      await detail.getByRole('button', { name: 'Desfazer' }).click();
      await expect(detail.getByText('Ideia', { exact: true }).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    });

    test('Ideias combina busca e situação sem perder a lista', async ({ page, context }) => {
      await login(page, context);
      const titleFor = name => `${name} ${width}`;
      for (const [title, idea_status] of [
        [titleFor('Ritmo leve para começar'), 'capturada'],
        [titleFor('Ritmo de treino para revisar'), 'promissora'],
        [titleFor('Lista de compras antiga'), 'arquivada'],
      ]) {
        expect((await page.request.post('/api/tasks', { data: {
          title, category: 'ideias', priority: 'low', status: 'pending', source: 'manual_idea', idea_status, date: null, time: null,
        } })).ok()).toBe(true);
      }
      await page.goto('/ideias');
      const card = name => page.locator('.praxis-card-title').filter({ hasText: titleFor(name) });
      await expect(card('Ritmo leve para começar')).toBeVisible();
      await shot(page, 'ideias-biblioteca', width);
      const search = page.getByRole('searchbox', { name: 'Buscar ideias' });
      await expect(search).toBeVisible({ timeout: 5000 });
      expect((await search.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await search.fill('ritmo');
      await expect(card('Ritmo leve para começar')).toBeVisible();
      await expect(card('Ritmo de treino para revisar')).toBeVisible();
      await page.getByRole('combobox', { name: 'Filtrar ideias por situação' }).click();
      await page.getByRole('option', { name: 'Promissora', exact: true }).click();
      await expect(card('Ritmo de treino para revisar')).toBeVisible();
      await expect(card('Ritmo leve para começar')).toHaveCount(0);
      await search.fill('inexistente');
      await expect(page.getByText('Nenhuma ideia para esta busca')).toBeVisible();
      await page.getByRole('button', { name: 'Limpar busca' }).click();
      await expect(card('Ritmo de treino para revisar')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    });
  });
}
