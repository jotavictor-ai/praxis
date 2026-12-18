import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const todayFortaleza = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());

test('loja de gamificação: ganhar moedas, comprar tema, equipar e bloquear saldo negativo', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  const login = await page.request.post('/api/auth/login', {
    data: { password: process.env.PRAXIS_E2E_PASSWORD },
  });
  expect(login.ok()).toBe(true);

  // Ganha 200 XP reais em 4 blocos de foco de 50 min (50 XP cada = 200 XP = 20 moedas).
  const today = todayFortaleza();
  for (let i = 0; i < 4; i += 1) {
    const res = await page.request.post('/api/focus', {
      data: { task_title: `Bloco loja ${i + 1}`, date: today, duration_seconds: 3000 },
    });
    expect(res.status()).toBe(201);
  }

  await page.goto('/perfil?aba=loja');
  await expect(page.getByTestId('shop-panel')).toBeVisible();
  await expect(page.getByTestId('shop-coins-balance')).toContainText('20 moedas');

  // Compra o tema Âmbar Quente (20 moedas)
  const ambarCard = page.getByTestId('shop-item-theme_ambar');
  await expect(ambarCard).toBeVisible();
  await ambarCard.getByRole('button', { name: /Comprar por 20 moedas/i }).click();
  await expect(page.getByTestId('shop-coins-balance')).toContainText('0 moedas');

  // Idempotência via API: recomprar item já possuído não cobra de novo
  const repeatBuy = await page.request.post('/api/gamification/shop/buy', {
    data: { item_id: 'theme_ambar' },
  });
  expect(repeatBuy.status()).toBe(200);
  const repeatBody = await repeatBuy.json();
  expect(repeatBody.already_owned).toBe(true);
  expect(repeatBody.coins_balance).toBe(0);

  // Sem moedas suficientes: botão desabilitado na tela e API recusa com 409 sem deixar saldo negativo
  const prataCard = page.getByTestId('shop-item-theme_prata');
  await expect(prataCard.getByRole('button', { name: /Faltam 25 moedas/i })).toBeDisabled();
  const poorBuy = await page.request.post('/api/gamification/shop/buy', {
    data: { item_id: 'theme_prata' },
  });
  expect(poorBuy.status()).toBe(409);
  const poorBody = await poorBuy.json();
  expect(poorBody.code).toBe('insufficient_coins');
  expect(poorBody.coins_balance).toBe(0);

  // Equipa o tema comprado e verifica aplicação nas variáveis CSS e persistência após reload
  await ambarCard.getByRole('button', { name: /^Equipar$/i }).click();
  await expect(ambarCard.getByRole('button', { name: /^Equipado$/i })).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => ({
      theme: document.documentElement.dataset.praxisTheme || '',
      primary: document.documentElement.style.getPropertyValue('--primary').trim(),
    })))
    .toEqual({ theme: 'theme_ambar', primary: '32 76% 58%' });

  await page.reload();
  await expect(page.getByTestId('shop-panel')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.praxisTheme || ''))
    .toBe('theme_ambar');
});
