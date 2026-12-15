// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';
import { stubF23 } from './f23-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

const PRINTS_DIR = '.agent-context/prints';

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
}

async function shot(page, filename) {
  mkdirSync(PRINTS_DIR, { recursive: true });
  await page.screenshot({ path: `${PRINTS_DIR}/${filename}.png`, fullPage: false });
}

test('fluxo completo das 5 etapas (360, 390 e 1440), voltar, recarregar no meio, XP sem IA e corpos dos pedidos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { calls } = await stubF23(page, {
    billingState: 'free_billing',
    enforced: true,
    onboardingStatus: 'pending',
    firstSteps: 'hidden',
  });

  await page.goto('/');
  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('role', 'dialog');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.getByTestId('onboarding-step-label')).toHaveText('Etapa 1 de 5');
  await expect(dialog).toContainText('Oi, Maria.');
  await expect(dialog).toContainText('Em dois minutos sua Praxis fica com a sua cara.');

  // Esc não fecha; foco fica preso dentro do diálogo.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  // Mede 360, 390 e 1440 na Etapa 1 + prints 390/1440.
  await expectNoOverflow(page, 'onboarding etapa 1 em 390');
  await shot(page, 'onboarding5-etapa1-390');
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(page, 'onboarding etapa 1 em 360');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoOverflow(page, 'onboarding etapa 1 em 1440');
  await shot(page, 'onboarding5-etapa1-1440');

  // Etapa 2: O que organizar (com selo "no Business" e ainda marcável).
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole('button', { name: 'Começar' }).click();
  await expect(dialog.getByTestId('onboarding-step-label')).toHaveText('Etapa 2 de 5');
  await expect(dialog.getByRole('heading', { name: 'O que você quer organizar?' })).toBeVisible();

  await expect(dialog.getByTestId('goal-plan-badge-trabalho')).toHaveText('no Business');
  await expect(dialog.getByTestId('goal-plan-badge-conteudo')).toHaveText('no Business');

  const dinheiroBtn = dialog.locator('[data-goal-id="dinheiro"]');
  const trabalhoBtn = dialog.locator('[data-goal-id="trabalho"]');
  await dinheiroBtn.click();
  await trabalhoBtn.click();
  await expect(dinheiroBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(trabalhoBtn).toHaveAttribute('aria-pressed', 'true');

  await expectNoOverflow(page, 'onboarding etapa 2 em 390');
  await dialog.locator('.overflow-y-auto').evaluate((el) => { el.scrollTop = 0; });
  await shot(page, 'onboarding5-etapa2-390');
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(page, 'onboarding etapa 2 em 360');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoOverflow(page, 'onboarding etapa 2 em 1440');
  await shot(page, 'onboarding5-etapa2-1440');

  // Etapa 3: Como usar IA + teste de Voltar + recarregar no meio.
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await expect(dialog.getByTestId('onboarding-step-label')).toHaveText('Etapa 3 de 5');
  await expect(dialog.getByRole('heading', { name: 'Como você quer usar IA?' })).toBeVisible();

  // Voltar preserva escolhas da etapa 2.
  await dialog.getByRole('button', { name: 'Voltar' }).click();
  await expect(dialog.getByTestId('onboarding-step-label')).toHaveText('Etapa 2 de 5');
  await expect(dinheiroBtn).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  await dialog.locator('[data-ai-mode="own"]').click();
  await expect(dialog.locator('[data-ai-mode="own"]')).toHaveAttribute('aria-checked', 'true');
  await expect(dialog).toContainText('Configurações › Conexões');

  await expectNoOverflow(page, 'onboarding etapa 3 em 390');
  await shot(page, 'onboarding5-etapa3-390');
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(page, 'onboarding etapa 3 em 360');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoOverflow(page, 'onboarding etapa 3 em 1440');
  await shot(page, 'onboarding5-etapa3-1440');

  // Recarregar a página no meio volta exatamente para a etapa 3 com a escolha preservada.
  await page.reload();
  await expect(dialog.getByTestId('onboarding-step-label')).toHaveText('Etapa 3 de 5');
  await expect(dialog.locator('[data-ai-mode="own"]')).toHaveAttribute('aria-checked', 'true');

  // Etapa 4: Primeira conquista (sem IA, cria tarefas, conclui uma via useTaskStatus -> XP).
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await expect(dialog.getByTestId('onboarding-step-label')).toHaveText('Etapa 4 de 5');
  await expect(dialog.getByRole('heading', { name: 'Sua primeira conquista' })).toBeVisible();

  await dialog.getByLabel('O que você quer fazer hoje?').fill(
    'Responder o orçamento, pagar a luz e ligar para o dentista às 15h',
  );
  await dialog.getByRole('button', { name: 'Criar para hoje' }).click();

  const itemsList = dialog.getByTestId('onboarding-created-items');
  await expect(itemsList.locator('> li')).toHaveCount(3);
  await expect(itemsList).toContainText('15:00');
  // Nunca chama /api/parse-voice nesta etapa.
  expect(calls.filter((c) => c.key === 'parseVoice')).toHaveLength(0);
  expect(calls.filter((c) => c.key === 'createTask')).toHaveLength(3);

  // Marca a primeira tarefa -> ganha XP.
  await itemsList.getByRole('button').first().click();
  await expect(dialog.getByTestId('onboarding-xp-reward')).toBeVisible();
  await expect(dialog.getByTestId('onboarding-xp-reward')).toContainText('+15 XP');
  const updateCalls = calls.filter((c) => c.key === 'updateTask');
  expect(updateCalls).toHaveLength(1);
  expect(updateCalls[0].body).toEqual({ status: 'completed' });

  await expectNoOverflow(page, 'onboarding etapa 4 em 390');
  await shot(page, 'onboarding5-etapa4-390');
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(page, 'onboarding etapa 4 em 360');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoOverflow(page, 'onboarding etapa 4 em 1440');
  await shot(page, 'onboarding5-etapa4-1440');

  // Etapa 5: Praxis pronta -> save_preferences + complete -> abre Hoje.
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await expect(dialog.getByTestId('onboarding-step-label')).toHaveText('Etapa 5 de 5');
  await expect(dialog.getByRole('heading', { name: 'Sua Praxis está pronta' })).toBeVisible();
  await expect(dialog.getByTestId('onboarding-summary-ai')).toHaveText('Com a minha IA');
  await expect(dialog.getByTestId('onboarding-summary-modules')).toContainText('Finanças');
  await expect(dialog.getByTestId('onboarding-summary-modules')).toContainText('Compras');
  await expect(dialog.getByTestId('onboarding-summary-modules')).toContainText('Negócios (no Business)');

  await expectNoOverflow(page, 'onboarding etapa 5 em 390');
  await shot(page, 'onboarding5-etapa5-390');
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(page, 'onboarding etapa 5 em 360');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoOverflow(page, 'onboarding etapa 5 em 1440');
  await shot(page, 'onboarding5-etapa5-1440');

  await dialog.getByRole('button', { name: 'Abrir minha Praxis' }).click();
  await expect(dialog).toHaveCount(0);

  const onboardingCalls = calls.filter((c) => c.key === 'onboarding');
  expect(onboardingCalls.map((c) => c.body?.action)).toEqual(['save_preferences', 'complete']);
  expect(onboardingCalls[0].body.ai_mode).toBe('own');
  expect(onboardingCalls[0].body.goals).toEqual(['dinheiro', 'trabalho']);
  expect(onboardingCalls[0].body.modules.financas).toBe(true);
  expect(onboardingCalls[0].body.modules.compras).toBe(true);
  expect(onboardingCalls[0].body.modules.negocios).toBe(true);
  expect(onboardingCalls[0].body.modules.crm).toBe(true);
  expect(onboardingCalls[0].body.modules.foco).toBe(false);
  expect(onboardingCalls[0].body.modules.frentes).toBe(false);
  expect(onboardingCalls[0].body.modules['jota-fit']).toBe(false);

  // Menu lateral já reflete exatamente as preferências salvas.
  const nav = page.getByRole('navigation', { name: 'Navegação lateral' });
  await expect(nav.getByRole('link', { name: /Finanças/ })).toBeVisible();
  await expect(nav.getByRole('link', { name: /Compras/ })).toBeVisible();
  await expect(nav.getByRole('link', { name: /Negócios/ })).toHaveAttribute('data-plan-locked', 'business');
  await expect(nav.getByRole('link', { name: /Modo Foco/ })).toHaveCount(0);

  expect(await page.evaluate(() => localStorage.getItem('praxis:last-seen-release'))).toBe(latestRelease.id);
});

test('sem marcar objetivos aplica padrão rotina, opção "Repetir todo dia" cria hábito e Pular tudo funciona', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { calls } = await stubF23(page, {
    billingState: 'beta',
    enforced: false,
    onboardingStatus: 'pending',
  });

  await page.goto('/');
  const dialog = page.getByTestId('onboarding-gate');
  await dialog.getByRole('button', { name: 'Começar' }).click();
  // Etapa 2: não marca nada -> padrão rotina
  await expect(dialog).toContainText('Sem marcar nada, começamos com Rotina e hábitos.');
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  // Etapa 3: escolhe manual
  await dialog.locator('[data-ai-mode="manual"]').click();
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  // Etapa 4: marca "Repetir todo dia" -> cria hábito e conclui
  await dialog.getByLabel('O que você quer fazer hoje?').fill('Beber 2 litros de água');
  await dialog.getByLabel('Repetir todo dia como hábito').click();
  await dialog.getByRole('button', { name: 'Criar hábitos' }).click();
  await expect(dialog.getByTestId('onboarding-created-items')).toContainText('Hábito diário');
  await dialog.getByTestId('onboarding-created-items').getByRole('button').first().click();
  await expect(dialog.getByTestId('onboarding-xp-reward')).toContainText('+15 XP');
  expect(calls.filter((c) => c.key === 'createHabit')).toHaveLength(1);
  expect(calls.filter((c) => c.key === 'createHabitLog')).toHaveLength(1);

  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await dialog.getByRole('button', { name: 'Abrir minha Praxis' }).click();
  await expect(dialog).toHaveCount(0);

  const saveCall = calls.find((c) => c.key === 'onboarding' && c.body?.action === 'save_preferences');
  expect(saveCall.body.goals).toEqual(['rotina']);
  expect(saveCall.body.ai_mode).toBe('manual');
  expect(saveCall.body.modules.foco).toBe(true);
  expect(saveCall.body.modules.financas).toBe(false);
});

test('Pular tudo chama skip e fecha o onboarding imediatamente', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { calls } = await stubF23(page, {
    billingState: 'beta',
    enforced: false,
    onboardingStatus: 'pending',
  });
  await page.goto('/');
  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Pular tudo' }).click();
  await expect(dialog).toHaveCount(0);
  const onboardingCalls = calls.filter((c) => c.key === 'onboarding');
  expect(onboardingCalls).toHaveLength(1);
  expect(onboardingCalls[0].body).toEqual({ action: 'skip' });
});

test('roteiro cronometrado com ritmo humano simulado (1,5 s por etapa) conclui em até 2 minutos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubF23(page, {
    billingState: 'beta',
    enforced: false,
    onboardingStatus: 'pending',
  });

  const startedAt = Date.now();
  await page.goto('/');
  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();

  // Etapa 1
  await page.waitForTimeout(1500);
  await dialog.getByRole('button', { name: 'Começar' }).click();

  // Etapa 2
  await page.waitForTimeout(1500);
  await dialog.locator('[data-goal-id="rotina"]').click();
  await dialog.locator('[data-goal-id="estudos"]').click();
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 3
  await page.waitForTimeout(1500);
  await dialog.locator('[data-ai-mode="praxia"]').click();
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 4
  await page.waitForTimeout(1500);
  await dialog.getByLabel('O que você quer fazer hoje?').fill('Ler 15 minutos e revisar resumo');
  await dialog.getByRole('button', { name: 'Criar para hoje' }).click();
  await dialog.getByTestId('onboarding-created-items').getByRole('button').first().click();
  await expect(dialog.getByTestId('onboarding-xp-reward')).toBeVisible();
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 5
  await page.waitForTimeout(1500);
  await dialog.getByRole('button', { name: 'Abrir minha Praxis' }).click();
  await expect(dialog).toHaveCount(0);

  const elapsedMs = Date.now() - startedAt;
  expect(elapsedMs, `tempo total do onboarding (${elapsedMs} ms) deve ser <= 120000 ms`).toBeLessThanOrEqual(120_000);
});
