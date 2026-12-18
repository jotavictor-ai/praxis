// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const MAIN_ROUTES = [
  '/',
  '/habitos-tarefas',
  '/foco',
  '/revisao-semanal',
  '/metas',
  '/financas',
  '/ideias',
  '/compras',
  '/configuracoes',
];

async function enterApp(page) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const login = await page.request.post('/api/auth/login', {
    data: { password: process.env.PRAXIS_E2E_PASSWORD },
  });
  expect(login.ok()).toBe(true);
}

test('DayStreakPill fica visível no topo em todas as rotas principais no celular e no desktop', async ({ page }) => {
  await enterApp(page);

  for (const vp of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(vp);
    for (const route of MAIN_ROUTES) {
      await page.goto(route);
      const pill = page.locator('[data-testid="day-streak-pill"]:visible');
      await expect(pill, `${vp.width}px em ${route}`).toBeVisible();
      const box = await pill.boundingBox();
      expect(box, `${vp.width}px em ${route} tem boundingBox`).not.toBeNull();
      // Sempre no topo da tela (faixa do header).
      expect(box.y, `${vp.width}px em ${route} no topo`).toBeLessThan(80);
    }
  }
});

test('tocar na pílula abre a trilha 1/3/7/14/30/100 e acende o marco ao fechar o dia', async ({ page }) => {
  await enterApp(page);
  const created = await page.request.post('/api/habits', {
    data: { title: 'Respirar fundo', category: 'saude' },
  });
  expect(created.status()).toBe(201);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  const pill = page.locator('[data-testid="day-streak-pill"]:visible');
  await expect(pill).toHaveText('0');
  await pill.click();

  const sheet = page.getByTestId('streak-milestone-sheet');
  await expect(sheet).toBeVisible();
  const track = sheet.getByTestId('streak-milestone-track');
  for (const milestone of [1, 3, 7, 14, 30, 100]) {
    await expect(track.locator(`[data-milestone="${milestone}"]`)).toBeVisible();
  }
  await expect(sheet.getByTestId('streak-next-summary')).toContainText('Falta 1 dia para o marco de 1 dia');

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Fecha o único hábito do dia -> sequência sobe para 1, chama acende e marco 1 vira Marco atual.
  await page.getByRole('button', { name: 'Concluir Respirar fundo', exact: true }).click();
  await expect(pill).toHaveText('1');
  await expect(pill).toHaveAttribute('data-lit', 'true');

  await pill.click();
  await expect(sheet).toBeVisible();
  await expect(track.locator('[data-milestone="1"]')).toHaveAttribute('data-milestone-state', 'current');
  await expect(track.locator('[data-milestone="1"]')).toContainText('Marco atual');
  await expect(sheet.getByTestId('streak-next-summary')).toContainText('Faltam 2 dias para o marco de 3 dias');
});
