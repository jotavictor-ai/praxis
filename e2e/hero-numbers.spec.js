import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
});

for (const [path, label] of [
  ['/', 'Faltam hoje'], ['/habitos', 'Progresso de hoje'], ['/tarefas', 'Progresso de hoje'], ['/foco', 'Foco na semana'],
  ['/crm', 'Ações vencidas'], ['/revisao-semanal', 'Tarefas concluídas'],
]) {
  test(`${path} apresenta número principal com período no mesmo bloco`, async ({ page }) => {
    await page.goto(path);
    const hero = page.getByTestId('hero-stat');
    await expect(hero).toBeVisible({ timeout: 3000 });
    await expect(hero).toContainText(label);
    await expect(hero.locator('[data-testid="hero-period"]')).not.toBeEmpty();
    const fontSize = await hero.locator('[data-testid="hero-value"]').evaluate(node => parseFloat(getComputedStyle(node).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(36);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)).toBe(false);
  });
}

test('Foco mostra timer antes de iniciar e ausência de sessões como ausência', async ({ page }) => {
  await page.goto('/foco');
  await expect(page.getByTestId('focus-ready-timer')).toHaveText('25:00', { timeout: 3000 });
  await expect(page.getByTestId('hero-stat')).toContainText('Sem sessão');
  await expect(page.getByTestId('focus-metrics')).toContainText('Média/dia');
  await expect(page.getByTestId('focus-metrics')).toContainText('Hoje');
});

test('Hábitos sem previsão e Revisão sem registro não inventam zero', async ({ page }) => {
  await page.goto('/habitos');
  await expect(page.getByTestId('hero-stat')).toContainText('Sem previsão', { timeout: 3000 });
  await page.goto('/revisao-semanal');
  await expect(page.getByTestId('hero-stat')).toContainText('Sem registro');
});
