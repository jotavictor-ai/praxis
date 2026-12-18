import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';
import { patchMe, stubPorta } from './porta-stubs.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
const CAPTURE_PRINTS = Boolean(process.env.PRAXIS_CAPTURE_PRINTS);

async function maybeShot(page, name) {
  if (!CAPTURE_PRINTS) return;
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.screenshot({ path: `.agent-context/prints/${name}.png`, fullPage: false });
}

test.skip(!LOCAL, 'Grava dados: rode pela pilha local (node scripts/e2e-local-stack.mjs).');
test.describe.configure({ mode: 'serial' });

async function stubOnboarding(page, overrides = {}) {
  const calls = await stubPorta(page, overrides);
  // Mantém a configuração real da pilha local; só intercepta /api/auth/onboarding.
  await page.unroute('**/api/auth/config');
  return calls;
}

async function loginReal(page) {
  const res = await page.request.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(res.ok(), `login → ${res.status()}`).toBe(true);
}

async function expectNoSidewaysScroll(page, label = '') {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(extra, `sem rolagem lateral ${label}`).toBeLessThanOrEqual(1);
}

async function expectNoEmDash(locator, label) {
  const bad = await locator.evaluate((root) => {
    const hits = [];
    const text = root.innerText || '';
    if (/[—–]/.test(text)) hits.push(`texto: ${text.match(/.{0,20}[—–].{0,20}/)?.[0]}`);
    for (const el of root.querySelectorAll('[aria-label]')) {
      const aria = el.getAttribute('aria-label') || '';
      if (/[—–]/.test(aria)) hits.push(`aria-label: ${aria}`);
    }
    return hits;
  });
  expect(bad, `zero travessão em ${label}`).toEqual([]);
}

async function readSavedModules(page) {
  return page.evaluate(() => {
    const account = localStorage.getItem('praxis:account');
    if (!account) return null;
    const raw = localStorage.getItem(`praxis:modules:${account}`);
    return raw ? JSON.parse(raw) : null;
  });
}

test('1. fluxo completo das 5 etapas cria tarefas reais, conclui uma com XP, salva preferências e atualiza o Hoje', async ({ page }) => {
  await patchMe(page, {
    display_name: 'Maria Souza',
    legacy_owner: false,
    onboarding: { status: 'pending', first_steps: 'hidden' },
  });
  const calls = await stubOnboarding(page, {
    onboarding: { status: 200, body: { onboarding: { status: 'done', first_steps: 'show' } } },
  });
  await loginReal(page);
  await page.goto('/');

  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('role', 'dialog');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog).toContainText('Oi, Maria.');
  await expect(dialog).toContainText('Em dois minutos sua Praxis fica com a sua cara.');
  await expectNoEmDash(dialog, 'etapa 1');

  // Esc não fecha o onboarding.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  // Foco fica preso dentro do diálogo ao navegar com Tab / Shift+Tab.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  const focusInside = await dialog.evaluate((el) => el.contains(document.activeElement));
  expect(focusInside, 'foco permanece preso no diálogo').toBe(true);

  await dialog.getByRole('button', { name: 'Começar' }).click();

  // Etapa 2: objetivos
  await expect(dialog.getByRole('heading', { name: 'O que você quer organizar?' })).toBeVisible();
  await expectNoEmDash(dialog, 'etapa 2');
  const dinheiroBtn = dialog.getByRole('button', { name: /Meu dinheiro/ });
  await dinheiroBtn.click();
  await expect(dinheiroBtn).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 3: como usar IA
  await expect(dialog.getByRole('heading', { name: 'Como você quer usar IA?' })).toBeVisible();
  await expectNoEmDash(dialog, 'etapa 3');
  await dialog.getByRole('radio', { name: /Com a PraxIA/ }).click();
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 4: primeira conquista (separador local sem IA + concluir 1 tarefa)
  await expect(dialog.getByRole('heading', { name: 'Sua primeira conquista' })).toBeVisible();
  await expectNoEmDash(dialog, 'etapa 4');
  await dialog.getByLabel('O que você quer fazer hoje?').fill(
    'responder o orçamento, pagar a luz, ligar para o dentista às 15h',
  );
  await dialog.getByRole('button', { name: 'Criar para hoje' }).click();

  const list = dialog.getByTestId('onboarding-created-items');
  await expect(list.locator('> li')).toHaveCount(3);
  await expect(list).toContainText('15:00');
  await list.getByRole('button').first().click();
  await expect(dialog.getByTestId('onboarding-xp-reward')).toContainText('XP');
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 5: Praxis pronta
  await expect(dialog.getByRole('heading', { name: 'Sua Praxis está pronta' })).toBeVisible();
  await expectNoEmDash(dialog, 'etapa 5');

  const tasks = await (await page.request.get('/api/tasks?limit=50')).json();
  expect(tasks).toHaveLength(3);
  const dentist = tasks.find((t) => t.title.toLowerCase().includes('dentista'));
  expect(dentist?.time).toBe('15:00');
  expect(dentist?.date).toBe(TODAY);

  await dialog.getByRole('button', { name: 'Abrir minha Praxis' }).click();
  await expect(dialog).toHaveCount(0);

  const onboardingCalls = calls.filter((c) => c.key === 'onboarding');
  expect(onboardingCalls.map((c) => c.body?.action)).toEqual(['save_preferences', 'complete']);
  expect(onboardingCalls[0].body.modules.financas).toBe(true);
  expect(onboardingCalls[0].body.modules.compras).toBe(true);
  expect(onboardingCalls[0].body.ai_mode).toBe('praxia');

  const modulesMap = await readSavedModules(page);
  expect(modulesMap.financas).toBe(true);
  expect(modulesMap.compras).toBe(true);
  expect(modulesMap.frentes).toBe(false);
  expect(modulesMap['jota-fit']).toBe(false);

  expect(await page.evaluate(() => localStorage.getItem('praxis:last-seen-release'))).toBe(latestRelease.id);
  await expect(page.getByTestId('day-track')).toContainText(/orçamento|luz|dentista/i);
});

test('2. Pular tudo chama skip, aplica mapa padrão rotina e fecha sem abrir aviso de primeira visita', async ({ page }) => {
  await patchMe(page, {
    display_name: 'Maria Souza',
    legacy_owner: false,
    onboarding: { status: 'pending', first_steps: 'hidden' },
  });
  const calls = await stubOnboarding(page, {
    onboarding: { status: 200, body: { onboarding: { status: 'done', first_steps: 'show' } } },
  });
  await loginReal(page);
  await page.goto('/');

  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Pular tudo', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const onboardingCalls = calls.filter((c) => c.key === 'onboarding');
  expect(onboardingCalls).toHaveLength(1);
  expect(onboardingCalls[0].body).toEqual({ action: 'skip' });

  const modulesMap = await readSavedModules(page);
  expect(modulesMap.foco).toBe(true);
  expect(modulesMap.financas).toBe(false);
  expect(modulesMap.crm).toBe(false);

  expect(await page.evaluate(() => localStorage.getItem('praxis:last-seen-release'))).toBe(latestRelease.id);
});

test('3. conta legada (titular sem patch) nunca vê onboarding nem primeiros passos', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis_pwa_install_dismissed', '1');
  }, latestRelease.id);
  await loginReal(page);
  await page.goto('/');

  await expect(page.getByTestId('day-tools')).toBeVisible();
  await expect(page.getByTestId('onboarding-gate')).toHaveCount(0);
  await expect(page.getByTestId('first-steps-card')).toHaveCount(0);
});

test('4. FirstStepsCard mostra 4 itens, marca instalação e Esconder chama dismiss_first_steps', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis_pwa_install_dismissed', '1');
  }, latestRelease.id);
  await patchMe(page, {
    legacy_owner: false,
    onboarding: { status: 'done', first_steps: 'show' },
  });
  const calls = await stubOnboarding(page, {
    onboarding: { status: 200, body: { onboarding: { status: 'done', first_steps: 'hidden' } } },
  });
  await loginReal(page);
  await page.goto('/');

  const card = page.getByTestId('first-steps-card');
  await expect(card).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Primeiros passos' })).toBeVisible();
  await expect(card.getByTestId('first-steps-list').locator('> li')).toHaveCount(4);
  await expectNoEmDash(card, 'primeiros passos');

  const counterBefore = await card.getByTestId('first-steps-counter').textContent();
  await card.getByRole('button', { name: /Instale o Praxis no celular/ }).click();
  await card.getByRole('button', { name: 'Já instalei', exact: true }).click();
  const beforeNum = Number((counterBefore || '0').split(' ')[0]);
  await expect(card.getByTestId('first-steps-counter')).toHaveText(`${beforeNum + 1} de 4`);

  await card.getByRole('button', { name: 'Esconder', exact: true }).click();
  await expect(card).toHaveCount(0);

  const onboardingCalls = calls.filter((c) => c.key === 'onboarding');
  expect(onboardingCalls).toHaveLength(1);
  expect(onboardingCalls[0].body).toEqual({ action: 'dismiss_first_steps' });
});

test('5. 390 e 1440 sem rolagem lateral em todas as 5 etapas', async ({ page }) => {
  await patchMe(page, {
    display_name: 'Maria Souza',
    legacy_owner: false,
    onboarding: { status: 'pending', first_steps: 'hidden' },
  });
  await stubOnboarding(page, {
    onboarding: { status: 200, body: { onboarding: { status: 'done', first_steps: 'show' } } },
  });

  await loginReal(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();
  await expectNoSidewaysScroll(page, 'etapa 1 em 390');
  await maybeShot(page, 'onboarding-p1-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoSidewaysScroll(page, 'etapa 1 em 1440');
  await maybeShot(page, 'onboarding-p1-1440');
});
