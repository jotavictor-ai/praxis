import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const todayFortaleza = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());

async function preparePage(page) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
}

test('ranking mensal é estritamente opt-in, garante apelido único, isola dados e apaga ao sair', async ({ browser, baseURL }) => {
  const ctxA = await browser.newContext({ baseURL, timezoneId: 'America/Fortaleza' });
  const ctxB = await browser.newContext({ baseURL, timezoneId: 'America/Fortaleza' });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  try {
    await preparePage(pageA);
    await preparePage(pageB);

    // Login nas duas contas isoladas
    expect((await pageA.request.post('/api/auth/login', {
      data: { password: process.env.PRAXIS_E2E_PASSWORD },
    })).ok()).toBe(true);
    expect((await pageB.request.post('/api/auth/login', {
      data: { username: process.env.PRAXIS_E2E_USER2, password: process.env.PRAXIS_E2E_PASSWORD2 },
    })).ok()).toBe(true);

    // Conta A gera 120 XP reais no mês, mas ainda NÃO entrou no ranking
    const today = todayFortaleza();
    for (let i = 0; i < 2; i += 1) {
      const res = await pageA.request.post('/api/focus', {
        data: { task_title: `Bloco privado A ${i + 1}`, date: today, duration_seconds: 3600 },
      });
      expect(res.status()).toBe(201);
    }

    // Conta B abre o ranking e vê lista vazia (ninguém aparece sem opt-in)
    await pageB.goto('/perfil?aba=ranking');
    await expect(pageB.getByTestId('ranking-panel')).toBeVisible();
    await expect(pageB.getByText('Ninguém entrou nesta temporada ainda')).toBeVisible();

    // Conta A entra no ranking com apelido único 'MestreAlfa'
    await pageA.goto('/perfil?aba=ranking');
    await expect(pageA.getByTestId('ranking-optin-card')).toBeVisible();
    await pageA.getByTestId('ranking-nickname-input').fill('MestreAlfa');
    await pageA.getByTestId('ranking-join-btn').click();
    await expect(pageA.getByTestId('ranking-my-status')).toBeVisible();
    await expect(pageA.getByTestId('ranking-my-position')).toHaveText('#1');
    await expect(pageA.getByTestId('ranking-my-nickname')).toHaveText('MestreAlfa');

    // Conta B tenta usar o mesmo apelido (case-insensitive) -> erro claro de apelido em uso
    await pageB.getByTestId('ranking-nickname-input').fill('mestrealfa');
    await pageB.getByTestId('ranking-join-btn').click();
    await expect(pageB.getByTestId('ranking-error')).toContainText('já está em uso');

    // Conta B ganha 180 XP no mês e entra com apelido próprio 'FocoBeta'
    for (let i = 0; i < 3; i += 1) {
      const res = await pageB.request.post('/api/focus', {
        data: { task_title: `Bloco B ${i + 1}`, date: today, duration_seconds: 3600 },
      });
      expect(res.status()).toBe(201);
    }
    await pageB.getByTestId('ranking-nickname-input').fill('FocoBeta');
    await pageB.getByTestId('ranking-join-btn').click();

    await expect(pageB.getByTestId('ranking-my-position')).toHaveText('#1');
    await expect(pageB.getByTestId('ranking-row-1')).toContainText('FocoBeta');
    await expect(pageB.getByTestId('ranking-row-1')).toContainText('180 XP');
    await expect(pageB.getByTestId('ranking-row-2')).toContainText('MestreAlfa');
    await expect(pageB.getByTestId('ranking-row-2')).toContainText('120 XP');

    // Resposta da API não vaza títulos privados nem credenciais de outra conta
    const boardJson = JSON.stringify(await (await pageB.request.get('/api/gamification/ranking')).json());
    expect(boardJson).not.toMatch(/Bloco privado A|visita\.e2e/i);

    // Conta A sai do ranking -> some imediatamente do placar
    await pageA.getByTestId('ranking-leave-btn').click();
    await expect(pageA.getByTestId('ranking-optin-card')).toBeVisible();

    await pageB.reload();
    await expect(pageB.getByTestId('ranking-row-1')).toContainText('FocoBeta');
    await expect(pageB.getByTestId('ranking-row-2')).toHaveCount(0);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
