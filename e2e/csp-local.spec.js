import { test, expect } from './crm-local.js';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');

test('CSP efetiva preserva login e rotas principais e bloqueia script embutido', async ({ page, context }) => {
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.__cspViolations.push(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });

  const login = await page.goto('/entrar');
  expect(login.headers()['content-security-policy']).toContain("script-src 'self'");
  expect(login.headers()['content-security-policy-report-only']).toBeUndefined();
  await page.getByLabel('Senha').fill(process.env.PRAXIS_E2E_PASSWORD);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByTestId('day-tools')).toBeVisible();

  const routes = [
    ['/', () => page.getByTestId('day-tools')],
    ['/captura', () => page.getByRole('heading', { name: 'Descarregar meu dia em áudio' })],
    ['/habitos-tarefas', () => page.getByRole('heading', { name: 'Tarefas', exact: true })],
    ['/crm', () => page.getByRole('heading', { name: 'CRM' })],
    ['/conteudo', () => page.getByRole('heading', { name: 'Conteúdo' })],
    ['/financas', () => page.getByRole('heading', { name: 'Finanças' })],
  ];
  for (const [route, marker] of routes) {
    const response = await page.goto(route);
    expect(response.headers()['content-security-policy'], route).toContain("default-src 'self'");
    await expect(marker()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => window.__cspViolations), route).toEqual([]);
  }

  await page.evaluate(() => {
    const injected = document.createElement('script');
    injected.textContent = 'window.__unsafeInlineRan = true';
    document.head.appendChild(injected);
  });
  await expect.poll(() => page.evaluate(() => window.__cspViolations.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__unsafeInlineRan)).toBeUndefined();
});
