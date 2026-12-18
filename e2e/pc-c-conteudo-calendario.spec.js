import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { fortalezaDateKey } from '../src/lib/dates.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR', serviceWorkers: 'block' });

async function loginClient(page, context) {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const res = await page.request.post('/api/auth/login', {
    data: { username: process.env.PRAXIS_E2E_USER2, password: process.env.PRAXIS_E2E_PASSWORD2 },
  });
  expect(res.ok(), `login cliente falhou: ${res.status()}`).toBe(true);
  return errors;
}

async function expectNoOverflow(page, label) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${label}: sem rolagem lateral`).toBeLessThanOrEqual(1);
}

test('calendário de posts: arrastar muda data, 4 etapas por cor, PraxIA grava rascunho sem sobrescrever e respeita 360/390/1440', async ({ browser }) => {
  test.setTimeout(90_000);
  const today = fortalezaDateKey();
  const [y, m, d] = today.split('-').map(Number);
  const startDay = d >= 20 ? 10 : d;
  const targetDay = startDay + 2;
  const dateA = `${y}-${String(m).padStart(2, '0')}-${String(startDay).padStart(2, '0')}`;
  const dateB = `${y}-${String(m).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
  const dateC = `${y}-${String(m).padStart(2, '0')}-${String(startDay + 1).padStart(2, '0')}`;

  // 1) Desktop 1440: cria post, arrasta entre dias, testa PraxIA simulada + franquia esgotada, anota resultado e arrasta no Quadro.
  const desktopCtx = await browser.newContext({
    baseURL: process.env.PRAXIS_E2E_BASE,
    viewport: { width: 1440, height: 900 },
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  const page = await desktopCtx.newPage();
  const errors = await loginClient(page, desktopCtx);

  const originalScript = 'Texto original escrito pela cliente.';
  const createdRes = await page.request.post('/api/content/cards', {
    data: {
      title: 'Post de bastidores da semana',
      profile: 'Instagram',
      format: 'reels',
      target_date: dateA,
      script_text: originalScript,
    },
  });
  expect(createdRes.status()).toBe(201);
  const card = await createdRes.json();

  // Simula /api/praxia/chat sem chamar IA externa real.
  let chatCalls = [];
  let quotaExhausted = false;
  await page.route('**/api/praxia/usage', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      used_today: quotaExhausted ? 20 : 1,
      limit_today: 20,
      resets_at: '2026-12-19T03:00:00.000Z',
    }),
  }));
  await page.route('**/api/praxia/chat', async route => {
    const body = route.request().postDataJSON();
    chatCalls.push(body);
    const reply = body.message.includes('roteiro')
      ? 'Gancho: comece mostrando o resultado pronto.\n1. Bastidor.\n2. Detalhe.\n3. Chamada.'
      : 'Ideia sugerida: compare o antes e depois em 20 segundos.';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ reply, route: 'chat', actions: [] }),
    });
  });

  await page.goto('/conteudo');
  await expect(page.getByTestId('content-calendar-month')).toBeVisible();
  await expect(page.getByTestId('content-client-metrics')).toContainText('Posts no mês');
  await expect(page.getByTestId('content-client-metrics')).toContainText('Sem dado');
  await expectNoOverflow(page, 'conteudo 1440');

  // Etapa por cor: cartão nasce em Ideia.
  const cardChip = page.getByTestId(`calendar-card-${card.id}`);
  await expect(cardChip).toBeVisible();
  await expect(cardChip).toHaveAttribute('data-simple-stage', 'ideia');

  // Arrastar cartão de dateA para dateB muda target_date na API e na tela.
  const targetCell = page.getByTestId(`calendar-day-${dateB}`);
  await cardChip.dragTo(targetCell);
  await expect(targetCell.getByTestId(`calendar-card-${card.id}`)).toBeVisible();
  const afterDrag = await (await page.request.get(`/api/content/cards/${card.id}`)).json();
  expect(afterDrag.target_date).toBe(dateB);

  // Abre detalhe e testa PraxIA sem sobrescrever texto existente.
  await targetCell.getByTestId(`calendar-card-${card.id}`).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('card-script-text')).toContainText(originalScript);

  await dialog.getByRole('button', { name: 'Pedir ideia à PraxIA' }).click();
  await expect(dialog.getByTestId('praxia-draft-card')).toBeVisible();
  await expect(dialog.getByTestId('praxia-draft-card')).toContainText('Ideia sugerida: compare o antes e depois');
  // Original segue intocado!
  await expect(dialog.getByTestId('card-script-text')).toContainText(originalScript);
  expect(chatCalls.length).toBe(1);
  expect(chatCalls[0].message).toContain('Post de bastidores da semana');

  // Descartar remove rascunho e mantém original intacto.
  await dialog.getByRole('button', { name: 'Descartar' }).click();
  await expect(dialog.getByTestId('praxia-draft-card')).toHaveCount(0);
  await expect(dialog.getByTestId('card-script-text')).toContainText(originalScript);

  // Pedir roteiro e aceitar rascunho aplica ao texto salvo.
  await dialog.getByRole('button', { name: 'Fazer roteiro' }).click();
  await expect(dialog.getByTestId('praxia-draft-card')).toContainText('Gancho: comece mostrando o resultado pronto.');
  await dialog.getByRole('button', { name: 'Aceitar rascunho' }).click();
  await expect(dialog.getByTestId('praxia-draft-card')).toHaveCount(0);
  await expect(dialog.getByTestId('card-script-text')).toContainText('Gancho: comece mostrando o resultado pronto.');

  // Sem franquia de IA: botão explica e NÃO chama /api/praxia/chat.
  quotaExhausted = true;
  await page.reload();
  const reloadedDialog = page.getByRole('dialog');
  await expect(reloadedDialog).toBeVisible();
  const callsBefore = chatCalls.length;
  await reloadedDialog.getByRole('button', { name: 'Pedir ideia à PraxIA' }).click();
  await expect(reloadedDialog.getByTestId('praxia-content-notice')).toContainText(/franquia/i);
  expect(chatCalls.length).toBe(callsBefore);

  // Resultado manual opcional atualiza métrica do topo.
  await reloadedDialog.getByLabel('Visualizações').fill('650');
  await reloadedDialog.getByLabel('Comentários').fill('12');
  await reloadedDialog.getByRole('button', { name: 'Salvar resultado' }).click();
  await reloadedDialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(page.getByTestId('content-client-metrics')).toContainText('650');

  // Alterna para Quadro e arrasta cartão entre etapas (de Resultado para Gravar).
  await page.getByRole('button', { name: 'Quadro', exact: true }).click();
  const boardCard = page.getByTestId(`board-card-${card.id}`);
  await expect(boardCard).toHaveAttribute('data-simple-stage', 'resultado');
  await boardCard.dragTo(page.getByTestId('board-stage-gravar'));
  await expect(page.getByTestId('board-stage-gravar').getByTestId(`board-card-${card.id}`)).toBeVisible();
  expect(errors).toEqual([]);
  await desktopCtx.close();

  // 2) Celular 390 e 360: visão semana sem barra lateral e troca de dia por toque.
  for (const width of [390, 360]) {
    const mobileCtx = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 360 ? 780 : 844 },
      isMobile: true,
      hasTouch: true,
      timezoneId: 'America/Fortaleza',
      locale: 'pt-BR',
    });
    const mPage = await mobileCtx.newPage();
    const mErrors = await loginClient(mPage, mobileCtx);
    await mPage.goto('/conteudo');
    await expect(mPage.getByTestId('content-calendar-week')).toBeVisible();
    await expectNoOverflow(mPage, `conteudo semana ${width}`);

    if (width === 390) {
      // No celular, trocar o dia por toque atualiza target_date.
      const mobileCard = mPage.getByTestId(`mobile-calendar-card-${card.id}`);
      await expect(mobileCard).toBeVisible();
      await mobileCard.getByRole('button', { name: /Mudar dia de/ }).click();
      await mobileCard.locator('input[type="date"]').fill(dateC);
      await mobileCard.getByRole('button', { name: 'Salvar dia' }).click();
      await expect(mPage.getByTestId(`calendar-week-day-${dateC}`).getByTestId(`mobile-calendar-card-${card.id}`)).toBeVisible();
    }
    expect(mErrors).toEqual([]);
    await mobileCtx.close();
  }
});
