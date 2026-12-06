// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { mkdirSync } from 'node:fs';

/** Sem scroll horizontal no viewport mobile (DESIGN.md). */
async function expectNoHorizontalOverflow(page) {
  const bad = await page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth > doc.clientWidth + 2;
  });
  expect(bad).toBe(false);
}

test('app carrega em 390px sem overflow horizontal', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await page
    .getByText(/Entrar|Carregando o Praxis|Agora|Missão do dia|Vitórias do dia|Praxis/i)
    .first()
    .waitFor({ timeout: 60_000 });
  await expectNoHorizontalOverflow(page);
});

test('login visível em 390px (quando auth web ativa)', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle', { timeout: 45_000 }).catch(() => {});
  const login = page.getByRole('button', { name: /Entrar/i });
  const app = page.getByText(/Agora|Missão do dia|Vitórias/i).first();
  const hasLogin = await login.isVisible().catch(() => false);
  const hasApp = await app.isVisible().catch(() => false);
  expect(hasLogin || hasApp).toBeTruthy();
  await expectNoHorizontalOverflow(page);
});

const AUTH_ROUTES = [
  { path: '/', name: 'Hoje' },
  { path: '/frentes', name: 'Frentes' },
  { path: '/negocios', name: 'Negócios' },
  { path: '/compras', name: 'Compras' },
  { path: '/financas', name: 'Finanças' },
  { path: '/crm', name: 'CRM' },
  { path: '/conteudo', name: 'Conteúdo' },
  { path: '/foco', name: 'Foco' },
  { path: '/praxis-ia', name: 'Praxis IA' },
  { path: '/configuracoes', name: 'Configurações' },
  { path: '/captura', name: 'Captura' },
  { path: '/habitos', name: 'Hábitos' },
  { path: '/tarefas', name: 'Tarefas' },
  { path: '/habitos-tarefas', name: 'Hábitos e tarefas (link antigo)' },
  { path: '/metas', name: 'Metas' },
  { path: '/rituais', name: 'Rituais' },
  { path: '/historico', name: 'Histórico' },
  { path: '/capturas', name: 'Capturas' },
  { path: '/conquistas', name: 'Conquistas' },
  { path: '/revisao-semanal', name: 'Revisão' },
];

test('lista móvel cobre as rotas de trabalho omitidas na auditoria', () => {
  const paths = new Set(AUTH_ROUTES.map((route) => route.path));
  for (const path of ['/financas', '/crm', '/conteudo', '/foco', '/praxis-ia', '/configuracoes', '/captura']) {
    expect(paths.has(path), `${path} precisa de verificação a 390 px`).toBe(true);
  }
});

test.describe('rotas autenticadas @390px', () => {
  test.beforeEach(async ({ page }) => {
    const pass =
      process.env.PRAXIS_E2E_PASSWORD ||
      process.env.PRAXIS_APP_PASSWORD ||
      process.env.FORJA_APP_PASSWORD;
    test.skip(!pass, 'Defina PRAXIS_E2E_PASSWORD para testes logados');

    // O diálogo de novidades cobre o Hoje no primeiro acesso. Este cenário mede as rotas após o login.
    await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
    await page.goto('/entrar');
    await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
    await page.getByLabel('Senha').fill(pass);
    await page.getByRole('button', { name: /Entrar/i }).click();
    // A seção de ferramentas está presente mesmo quando o dia está vazio e os títulos das ações variam.
    await expect(page.getByTestId('day-tools')).toBeVisible({ timeout: 45_000 });
  });

  for (const route of AUTH_ROUTES) {
    test(`${route.name} (${route.path}) sem overflow`, async ({ page }) => {
      await page.goto(route.path);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(800);
      await expectNoHorizontalOverflow(page);
      if (process.env.PRAXIS_CAPTURE_PRINTS && ['/financas', '/crm', '/conteudo', '/foco', '/praxis-ia', '/configuracoes', '/captura'].includes(route.path)) {
        mkdirSync('.agent-context/prints', { recursive: true });
        await page.screenshot({ path: `.agent-context/prints/pu10-${route.path.slice(1)}-390.png`, fullPage: true });
        await page.setViewportSize({ width: 1440, height: 900 });
        await expectNoHorizontalOverflow(page);
        await page.screenshot({ path: `.agent-context/prints/pu10-${route.path.slice(1)}-1440.png`, fullPage: true });
      }
    });
  }
});

test('404 ou login em rota inexistente', async ({ page }) => {
  await page.goto('/rota-inexistente-praxis-e2e');
  await page.waitForLoadState('domcontentloaded');
  const notFound = page.getByText(/Página não encontrada/i);
  const login = page.getByRole('button', { name: /Entrar/i });
  await notFound.or(login).first().waitFor({ timeout: 45_000 });
  await expectNoHorizontalOverflow(page);
});
