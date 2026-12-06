// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');
test.describe.configure({ mode: 'serial' });

const ROUTES = [
  '/', '/habitos-tarefas', '/habitos', '/tarefas', '/praxis-ia', '/ideias', '/compras',
  '/financas', '/frentes', '/projetos', '/crm', '/conteudo', '/negocios', '/foco',
  '/metas', '/rituais', '/historico', '/configuracoes', '/captura', '/compartilhar',
  '/capturas', '/conquistas', '/revisao-semanal', '/mais',
];
const PRINT_ROUTES = new Set(['/', '/habitos', '/tarefas', '/foco', '/financas', '/historico']);

async function signIn(page) {
  await page.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  await page.goto('/entrar');
  await page.getByLabel('Senha').fill(process.env.PRAXIS_E2E_PASSWORD || '');
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
}

for (const path of ROUTES) {
  test(`${path} sem overflow e com controles de 44 px`, async ({ page }) => {
    await signIn(page);
    await page.goto(path);
    await expect(page.locator('.praxis-route-fade')).toBeVisible();
    await expect(page.locator('main h1').first()).toBeVisible();
    const audit = await page.evaluate(() => {
      const doc = document.documentElement;
      const small = [...document.querySelectorAll('.praxis-app button, .praxis-app a[href], .praxis-app [role="combobox"]')]
        .filter(el => !el.matches('[role="checkbox"], [role="switch"]') && !el.closest('.sr-only'))
        .map(el => ({ el, rect: el.getBoundingClientRect() }))
        .filter(({ el, rect }) => {
          const style = getComputedStyle(el);
          return style.visibility === 'visible' && style.display !== 'none'
            && rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < innerWidth;
        })
        .filter(({ rect }) => rect.width < 43.5 || rect.height < 43.5)
        .map(({ el, rect }) => `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || ''} (${Math.round(rect.width)}×${Math.round(rect.height)})`);
      return { overflow: doc.scrollWidth - doc.clientWidth, small };
    });
    expect(audit.overflow, `${path}: rolagem horizontal`).toBeLessThanOrEqual(2);
    expect(audit.small, `${path}: alvos menores que 44 px`).toEqual([]);
    if (PRINT_ROUTES.has(path)) {
      mkdirSync('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-depois-${path === '/' ? 'hoje' : path.slice(1)}-390.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(desktopOverflow, `${path}: rolagem horizontal a 1440 px`).toBeLessThanOrEqual(2);
    if (PRINT_ROUTES.has(path)) {
      await page.screenshot({ path: `.agent-context/prints/w7-depois-${path === '/' ? 'hoje' : path.slice(1)}-1440.png`, fullPage: true });
    }
  });
}

test('landing e entrada públicas cabem em 390 px', async ({ page }) => {
  for (const path of ['/', '/entrar']) {
    await page.goto(path);
    await expect(page.locator('h1').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(2);
  }
});

for (const path of ['/jota-fit/treino', '/treinos', '/nutricao']) {
  test(`${path} redireciona sem chamar o app externo`, async ({ page }) => {
    await signIn(page);
    await page.route('https://jota-fit.web.app/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Destino interceptado</title>' }));
    await page.goto(path);
    await page.waitForURL('https://jota-fit.web.app/');
    await expect(page).toHaveTitle('Destino interceptado');
  });
}
