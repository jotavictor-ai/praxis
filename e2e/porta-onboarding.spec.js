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

test('1. fluxo completo dos 3 passos cria hábitos e tarefas reais, guarda módulos e atualiza o Hoje', async ({ page }) => {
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
  await expect(dialog).toContainText('Oi, Maria. Vamos deixar o Praxis com a sua cara.');
  await expect(dialog.getByRole('heading', { name: 'O que você quer organizar?' })).toBeVisible();
  await expectNoEmDash(dialog, 'passo 1');

  // Esc não fecha o onboarding.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  // Foco fica preso dentro do diálogo ao navegar com Tab / Shift+Tab.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  const focusInside = await dialog.evaluate((el) => el.contains(document.activeElement));
  expect(focusInside, 'foco permanece preso no diálogo').toBe(true);

  // Passo 1: escolhe Finanças e continua.
  const financasBtn = dialog.getByRole('button', { name: /Finanças/ });
  await financasBtn.click();
  await expect(financasBtn).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Continuar', exact: true }).click();

  // Passo 2: escolhe 2 hábitos e cria.
  await expect(dialog.getByRole('heading', { name: 'Escolha até 3 hábitos para começar' })).toBeVisible();
  await expectNoEmDash(dialog, 'passo 2');
  await dialog.getByRole('button', { name: 'Beber 2 litros de água', exact: true }).click();
  await dialog.getByRole('button', { name: 'Ler 10 minutos', exact: true }).click();
  await expect(dialog.getByTestId('onboarding-habits-counter')).toHaveText('2 de 3');
  await dialog.getByRole('button', { name: 'Criar hábitos', exact: true }).click();

  // Passo 3: escreve três ações, organiza (parser heurístico) e salva.
  await expect(dialog.getByRole('heading', { name: 'O que precisa sair hoje?' })).toBeVisible();
  await expectNoEmDash(dialog, 'passo 3');

  // Confere pela API que os 2 hábitos foram criados como check simples diário.
  const habits = await (await page.request.get('/api/habits?status=active')).json();
  const habitTitles = habits.map((h) => h.title);
  expect(habitTitles).toEqual(expect.arrayContaining(['Beber 2 litros de água', 'Ler 10 minutos']));
  for (const title of ['Beber 2 litros de água', 'Ler 10 minutos']) {
    const created = habits.find((h) => h.title === title);
    expect(created.kind).toBe('simple');
    expect(created.tracking_mode).toBe('check');
    expect(created.frequency).toBe('daily');
  }

  await dialog.getByPlaceholder(/responder o orçamento/i).fill(
    'Responder o orçamento; pagar a luz e ligar para o dentista às 15h',
  );
  await dialog.getByRole('button', { name: 'Organizar', exact: true }).click();

  await expect(dialog.getByText('Ficou assim. Desmarque o que não for para hoje.')).toBeVisible();
  await expect(dialog.getByText('15:00')).toBeVisible();
  await dialog.getByRole('button', { name: 'Salvar no meu dia', exact: true }).click();

  // Fim
  await expect(dialog.getByRole('heading', { name: 'Pronto. Seu dia começa aqui.' })).toBeVisible();
  await expect(dialog).toContainText('O que você criou já está no Hoje.');
  await expectNoEmDash(dialog, 'fim');

  // Confere pela API que as 3 tarefas existem com a data de hoje e categoria padrão da conta.
  const tasks = await (await page.request.get('/api/tasks?limit=50')).json();
  expect(tasks).toHaveLength(3);
  const createdTitles = tasks.map((t) => t.title.toLowerCase());
  expect(createdTitles.some((t) => t.includes('orçamento'))).toBe(true);
  expect(createdTitles.some((t) => t.includes('luz'))).toBe(true);
  expect(createdTitles.some((t) => t.includes('dentista'))).toBe(true);
  for (const t of tasks) {
    expect(t.date).toBe(TODAY);
    expect(t.category).toBe('pessoal');
  }

  await dialog.getByRole('button', { name: 'Abrir o Hoje', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Confere chamada onboarding complete e módulos salvos.
  const onboardingCalls = calls.filter((c) => c.key === 'onboarding');
  expect(onboardingCalls).toHaveLength(1);
  expect(onboardingCalls[0].body).toEqual({ action: 'complete' });

  const modulesMap = await readSavedModules(page);
  expect(modulesMap.financas).toBe(true);
  expect(modulesMap.crm).toBe(false);
  expect(modulesMap.conteudo).toBe(false);
  expect(modulesMap['jota-fit']).toBe(false);
  expect(modulesMap.frentes).toBe(false);
  expect(modulesMap.foco).toBe(true);
  expect(modulesMap.hoje).toBe(true);
  expect(modulesMap['habitos-tarefas']).toBe(true);

  // Aviso de primeira visita marcado como visto e não abre por cima.
  expect(await page.evaluate(() => localStorage.getItem('praxis:last-seen-release'))).toBe(latestRelease.id);
  await page.waitForTimeout(1500);
  await expect(page.getByText(/Últimas atualizações ·/)).toHaveCount(0);

  // O Hoje já mostra o que foi criado sem recarregar a página.
  await expect(page.getByTestId('habits-glance')).toContainText('Beber 2 litros de água');
  await expect(page.getByTestId('day-track')).toContainText(/orçamento|luz|dentista/i);
});

test('2. Pular tudo chama skip, aplica mapa padrão e fecha sem abrir aviso de primeira visita', async ({ page }) => {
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
  await page.waitForTimeout(1500);
  await expect(page.getByText(/Últimas atualizações ·/)).toHaveCount(0);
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
  await expect(card.getByRole('link', { name: /Marque um hábito de hoje/ })).toHaveAttribute('href', '/habitos');
  await expect(card.getByRole('link', { name: /Conclua uma tarefa/ })).toHaveAttribute('href', '/tarefas');
  await expect(card.getByRole('link', { name: /Faça uma pergunta à praxIA/ })).toHaveAttribute('href', '/praxis-ia');
  await expectNoEmDash(card, 'primeiros passos');

  const counterBefore = await card.getByTestId('first-steps-counter').textContent();
  await card.getByRole('button', { name: /Instale o Praxis no celular/ }).click();
  await expect(card).toContainText('No iPhone: Compartilhar e depois Adicionar à Tela de Início.');
  await card.getByRole('button', { name: 'Já instalei', exact: true }).click();
  const beforeNum = Number((counterBefore || '0').split(' ')[0]);
  await expect(card.getByTestId('first-steps-counter')).toHaveText(`${beforeNum + 1} de 4`);

  await card.getByRole('button', { name: 'Esconder', exact: true }).click();
  await expect(card).toHaveCount(0);

  const onboardingCalls = calls.filter((c) => c.key === 'onboarding');
  expect(onboardingCalls).toHaveLength(1);
  expect(onboardingCalls[0].body).toEqual({ action: 'dismiss_first_steps' });
});

test('5. 390 e 1440 sem rolagem lateral, CTA visível no celular e erro de criação mostra mensagem do COPY', async ({ page }) => {
  await patchMe(page, {
    display_name: 'Maria Souza',
    legacy_owner: false,
    onboarding: { status: 'pending', first_steps: 'hidden' },
  });
  await stubOnboarding(page, {
    onboarding: { status: 200, body: { onboarding: { status: 'done', first_steps: 'show' } } },
  });
  let failHabits = true;
  await page.route('**/api/habits', (route) => {
    if (failHabits && route.request().method() === 'POST') {
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"falha"}' });
    }
    return route.fallback();
  });

  await loginReal(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();

  // Passo 1 em 390 e 1440
  const continueBtn = dialog.getByRole('button', { name: 'Continuar', exact: true });
  await expect(continueBtn).toBeVisible();
  const box390 = await continueBtn.boundingBox();
  expect(box390.y + box390.height, 'botão principal visível no celular sem rolar').toBeLessThanOrEqual(844);
  await expectNoSidewaysScroll(page, 'onboarding passo 1 em 390');
  await maybeShot(page, 'onboarding-p1-390');

  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoSidewaysScroll(page, 'onboarding passo 1 em 1440');
  await maybeShot(page, 'onboarding-p1-1440');

  // Passo 2 com erro simulado mostra mensagem do COPY e permite tentar de novo sem duplicar
  await page.setViewportSize({ width: 390, height: 844 });
  await continueBtn.click();
  await dialog.getByRole('button', { name: 'Treinar', exact: true }).click();
  await maybeShot(page, 'onboarding-p2-390');
  await dialog.getByRole('button', { name: 'Criar hábitos', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'Não deu para criar os hábitos agora. Tente de novo ou pule este passo.',
  );
  await expectNoSidewaysScroll(page, 'onboarding passo 2 em 390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoSidewaysScroll(page, 'onboarding passo 2 em 1440');

  // Toque duplo ao tentar criar de novo não dispara POST duplicado.
  failHabits = false;
  let postHabitCount = 0;
  await page.unroute('**/api/habits');
  await page.route('**/api/habits', async (route) => {
    if (route.request().method() === 'POST') {
      postHabitCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return route.fallback();
  });
  const createHabitsBtn = dialog.getByRole('button', { name: 'Criar hábitos', exact: true });
  await createHabitsBtn.evaluate((el) => {
    el.click();
    el.click();
  });
  await expect(dialog.getByRole('heading', { name: 'O que precisa sair hoje?' })).toBeVisible();
  expect(postHabitCount, 'toque duplo envia apenas 1 criação de hábito').toBe(1);

  // Passo 3 em 390 e 1440 (incluindo lista organizada)
  await dialog.getByPlaceholder(/responder o orçamento/i).fill('Revisar relatório e ligar para Ana às 16h');
  await dialog.getByRole('button', { name: 'Organizar', exact: true }).click();
  await expect(dialog.getByText('Ficou assim. Desmarque o que não for para hoje.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSidewaysScroll(page, 'onboarding passo 3 em 390');
  await maybeShot(page, 'onboarding-p3-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoSidewaysScroll(page, 'onboarding passo 3 em 1440');
  await maybeShot(page, 'onboarding-p3-1440');

  await dialog.getByRole('button', { name: 'Pular este passo', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Pronto. Seu dia começa aqui.' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Abrir o Hoje', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Hoje com FirstStepsCard em 390 e 1440 sem rolagem lateral e compacto no celular
  await expect(page.getByTestId('first-steps-card')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSidewaysScroll(page, 'Hoje com primeiros passos em 390');
  await maybeShot(page, 'hoje-first-steps-390');
  const firstStepsBox = await page.getByTestId('first-steps-card').boundingBox();
  expect(firstStepsBox.height, 'FirstStepsCard compacto no celular').toBeLessThanOrEqual(270);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoSidewaysScroll(page, 'Hoje com primeiros passos em 1440');
  await maybeShot(page, 'hoje-first-steps-1440');
});

test('6. passo 3 com o texto exato do placeholder (vírgulas) mostra etiqueta 15:00 e salva dentista com time 15:00', async ({ page }) => {
  await loginReal(page);

  // Limpa tarefas deixadas por testes anteriores para provar criação real desta rodada (evita 409 de duplicata).
  const existingTasks = await (await page.request.get('/api/tasks?limit=50')).json();
  for (const task of existingTasks) {
    const del = await page.request.delete(`/api/tasks/${task.id}`);
    expect(del.ok(), `limpar tarefa ${task.id} → ${del.status()}`).toBe(true);
  }
  expect(await (await page.request.get('/api/tasks?limit=50')).json()).toHaveLength(0);

  await patchMe(page, {
    display_name: 'Maria Souza',
    legacy_owner: false,
    onboarding: { status: 'pending', first_steps: 'hidden' },
  });
  await stubOnboarding(page, {
    onboarding: { status: 200, body: { onboarding: { status: 'done', first_steps: 'show' } } },
  });

  await page.goto('/');

  const dialog = page.getByTestId('onboarding-gate');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Escolha até 3 hábitos para começar' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'O que precisa sair hoje?' })).toBeVisible();

  await dialog.getByPlaceholder(/responder o orçamento/i).fill(
    'responder o orçamento, pagar a luz, ligar para o dentista às 15h',
  );
  await dialog.getByRole('button', { name: 'Organizar', exact: true }).click();

  await expect(dialog.getByText('Ficou assim. Desmarque o que não for para hoje.')).toBeVisible();
  const draftItems = dialog.locator('ul > li');
  await expect(draftItems).toHaveCount(3);
  await expect(draftItems.nth(2).getByRole('textbox')).toHaveValue('ligar para o dentista');
  await expect(draftItems.nth(2).getByText('15:00', { exact: true })).toBeVisible();

  await dialog.getByRole('button', { name: 'Salvar no meu dia', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Pronto. Seu dia começa aqui.' })).toBeVisible();

  const tasks = await (await page.request.get('/api/tasks?limit=50')).json();
  expect(tasks).toHaveLength(3);
  const dentist = tasks.find((t) => t.title.toLowerCase().includes('dentista'));
  expect(dentist, 'tarefa do dentista criada na API').toBeTruthy();
  expect(dentist.time).toBe('15:00');
  expect(dentist.title.toLowerCase()).not.toContain('às 15h');
  expect(dentist.title).toBe('ligar para o dentista');
  expect(dentist.date).toBe(TODAY);

  const others = tasks.filter((t) => t.id !== dentist.id);
  expect(others).toHaveLength(2);
  for (const task of others) {
    expect(task.time ?? null).toBeNull();
    expect(task.date).toBe(TODAY);
  }
});
