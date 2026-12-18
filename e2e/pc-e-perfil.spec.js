import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const todayFortaleza = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());

async function expectCleanLayout(page) {
  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const hOverflow = doc.scrollWidth > doc.clientWidth + 1;
    const leaky = [];
    for (const el of document.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 2) {
        leaky.push(el.tagName);
      }
    }
    const bodyText = document.body.innerText || '';
    return {
      hOverflow,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      leakyCount: leaky.length,
      hasEmBreve: /em breve/i.test(bodyText),
    };
  });
  expect(metrics.hOverflow, `overflow horizontal ${metrics.scrollWidth} > ${metrics.clientWidth}`).toBe(false);
  expect(metrics.leakyCount, 'nenhum contêiner interno deve abrir barra horizontal').toBe(0);
  expect(metrics.hasEmBreve, 'nenhum texto "Em breve" deve aparecer').toBe(false);
}

test('perfil reúne capa, avatar, nível, conquistas destacadas, coleção, comunidade condicional e layout limpo em 360/390/1440', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  expect((await page.request.post('/api/auth/login', {
    data: { password: process.env.PRAXIS_E2E_PASSWORD },
  })).ok()).toBe(true);

  // Conclui uma tarefa hoje e checa conquistas para liberar "Primeira Vitória"
  const today = todayFortaleza();
  const createdTask = await page.request.post('/api/tasks', {
    data: { title: 'Concluir primeira tarefa do perfil', date: today, status: 'completed', source: 'manual' },
  });
  expect(createdTask.status()).toBe(201);
  expect((await page.request.post('/api/gamification/check-achievements')).ok()).toBe(true);

  // Destaca a primeira conquista desbloqueada em /conquistas
  await page.goto('/conquistas');
  await expect(page.getByRole('heading', { name: 'Conquistas' })).toBeVisible();
  const firstFeatureBtn = page.getByRole('button', { name: /^Destacar$/i }).first();
  await expect(firstFeatureBtn).toBeVisible();
  await firstFeatureBtn.click();
  await expect(page.getByTestId('featured-count')).toContainText('1/3 destacadas no perfil');

  // Navega para /perfil a partir do botão "Abrir perfil"
  await page.getByRole('link', { name: 'Abrir perfil' }).click();
  await expect(page).toHaveURL(/\/perfil$/);
  await expect(page.getByTestId('profile-card')).toBeVisible();
  await expect(page.locator('[data-cover-id]').first()).toBeVisible();
  await expect(page.locator('[data-frame-id]').first()).toBeVisible();
  await expect(page.getByTestId('profile-name')).toBeVisible();
  await expect(page.getByTestId('profile-level-badge')).toContainText(/Nível \d+/);
  await expect(page.getByTestId('profile-coins')).toBeVisible();
  await expect(page.getByTestId('profile-featured')).toContainText('Primeira Tarefa');
  await expect(page.getByTestId('profile-collection')).toBeVisible();

  // Botão da comunidade segue exatamente PRAXIS_COMMUNITY_URL
  const expectedCommunity = process.env.PRAXIS_EXPECT_COMMUNITY_URL || '';
  if (expectedCommunity) {
    const link = page.getByTestId('community-link');
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', expectedCommunity);
    await expect(link).toHaveAttribute('target', '_blank');
  } else {
    await expect(page.getByTestId('community-link')).toHaveCount(0);
  }

  // Confere entrada "Perfil" no menu lateral em desktop (1440px)
  await page.setViewportSize({ width: 1440, height: 900 });
  const sideNav = page.getByRole('navigation', { name: 'Navegação lateral' });
  await expect(sideNav.getByRole('link', { name: 'Perfil' })).toHaveAttribute('href', '/perfil');
  await expect(sideNav.getByRole('link', { name: 'Perfil' })).toHaveAttribute('aria-current', 'page');

  // Verifica ausência de overflow horizontal e de "Em breve" nas 3 larguras e nas 3 abas
  const captureShots = process.env.PRAXIS_PC_E_SHOTS === '1';
  if (captureShots) mkdirSync('.agent-context/prints', { recursive: true });

  for (const [width, height] of [[360, 800], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const [aba, marker] of [
      ['', 'profile-collection'],
      ['?aba=loja', 'shop-panel'],
      ['?aba=ranking', 'ranking-panel'],
    ]) {
      await page.goto(`/perfil${aba}`);
      await expect(page.getByTestId(marker)).toBeVisible();
      await expectCleanLayout(page);
      if (captureShots) {
        const slug = aba ? aba.replace('?aba=', '') : 'visao';
        await page.screenshot({
          path: `.agent-context/prints/pc-e-perfil-${slug}-${width}.png`,
          fullPage: true,
          animations: 'disabled',
        });
      }
    }
  }
});
