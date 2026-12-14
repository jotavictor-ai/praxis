// Porta de entrada, fluxo real de ponta a ponta (QA da A.N.A. na junção das frentes A, B, C e D).
// Sem stubs: Landing, demonstração, convite, onboarding e pedido de acesso falam com a API de verdade
// da pilha local descartável (scripts/e2e-local-stack.mjs).
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';

const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };
const DESKTOP = { viewport: { width: 1440, height: 900 }, mobile: false };

test.skip(!LOCAL, 'Usa a pilha local descartável (scripts/e2e-local-stack.mjs).');
test.describe.configure({ mode: 'serial' });

const fortalezaToday = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

async function newContext(browser, size, { owner = false } = {}) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: size.viewport,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    deviceScaleFactor: 1,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  await context.addInitScript(() => localStorage.setItem('praxis:pwa-install-dismissed', '1'));
  if (owner) {
    await context.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  }
  return context;
}

async function ownerPage(browser, size = DESKTOP) {
  const context = await newContext(browser, size, { owner: true });
  const page = await context.newPage();
  await page.goto('/entrar');
  await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
  return { context, page };
}

async function noSideways(page, label) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${label}: sem rolagem lateral`).toBeLessThanOrEqual(1);
}

test('visitante: Experimentar abre a demonstração real, com tour, faixa honesta e saída que encerra a conta', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await newContext(browser, PHONE);
  const page = await context.newPage();
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Seu dia organizado.');

    const created = page.waitForResponse((r) => r.url().endsWith('/api/auth/demo') && r.request().method() === 'POST');
    await page.locator('#topo').getByRole('button', { name: 'Experimentar agora' }).click();
    expect((await created).status(), 'demonstração criada no servidor').toBe(201);

    const banner = page.getByTestId('demo-mode-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await expect(banner).toContainText('Modo Demonstração');
    await expect(banner).toContainText('Dados inventados');
    await expect(banner).toContainText(/Esta conta some às \d{2}:\d{2}/);

    const me = await (await page.request.get('/api/auth/me')).json();
    expect(me.user.is_demo).toBe(true);
    expect(me.user.username).toMatch(/^visita-[0-9a-f]{8}$/);
    expect(me.user.onboarding).toEqual({ status: 'demo', first_steps: 'hidden' });
    const tasks = await (await page.request.get('/api/tasks?limit=200')).json();
    expect(tasks.length, 'conta de exemplo nasce com as tarefas da semente').toBeGreaterThan(0);

    const card = page.getByTestId('demo-tour-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('1 de 6');
    await card.getByRole('button', { name: 'Próximo' }).click();
    await expect(card).toContainText('2 de 6');
    await expect(page.getByTestId('tour-spotlight')).toBeVisible();
    await noSideways(page, 'demonstração com tour aberto');
    await card.getByRole('button', { name: 'Fechar o tour' }).click();
    await expect(card).toHaveCount(0);

    // A conta de exemplo não enxerga a área de convites do titular.
    const invites = await page.request.get('/api/access/invites');
    expect(invites.status()).toBe(403);
    expect((await invites.json()).code).toBe('owner_only');

    await banner.getByRole('button', { name: 'Sair da demonstração' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Seu dia organizado.', { timeout: 30_000 });
    const after = await page.request.get('/api/auth/me');
    expect(after.status(), 'sessão da demonstração encerrada').toBe(401);
  } finally {
    await context.close();
  }
});

test('convite real: titular gera o link, convidado cria acesso, passa o onboarding e cai no Hoje com primeiros passos', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await ownerPage(browser, DESKTOP);
  const guestContext = await newContext(browser, PHONE);
  const guest = await guestContext.newPage();
  const username = `maria${Date.now().toString(36).slice(-5)}`;
  try {
    // 1. Titular gera o convite em Configurações.
    await owner.page.goto('/configuracoes');
    const section = owner.page.locator('#settings-convites');
    await expect(section.getByRole('heading', { name: 'Convites' })).toBeVisible({ timeout: 30_000 });
    await section.getByRole('button', { name: 'Novo convite' }).click();
    await section.getByLabel('Para quem?').fill('Maria Teste');
    await section.getByRole('button', { name: 'Gerar link' }).click();
    const link = await section.getByTestId('invite-created-card').getByLabel('Link do convite').inputValue();
    expect(link).toMatch(/\/convite\/[A-Za-z0-9_-]{40,}$/);
    const path = new URL(link).pathname;

    // 2. Convidado abre o link e cria o acesso.
    await guest.goto(path);
    await expect(guest.getByRole('heading', { name: 'Você foi convidado para o Praxis' })).toBeVisible({ timeout: 30_000 });
    await expect(guest.getByLabel('Como quer ser chamado?')).toHaveValue('Maria Teste');
    await guest.getByLabel('Usuário').fill(username);
    await guest.getByLabel('Senha', { exact: true }).fill('senha-forte-do-teste');
    await guest.getByRole('checkbox').click();
    await guest.getByRole('button', { name: 'Criar meu acesso' }).click();

    // 3. Onboarding de 3 passos, criando dado de verdade.
    const gate = guest.getByTestId('onboarding-gate');
    await expect(gate.getByRole('heading', { name: 'O que você quer organizar?' })).toBeVisible({ timeout: 30_000 });
    await expect(gate).toContainText('Oi, Maria.');
    const meBefore = await (await guest.request.get('/api/auth/me')).json();
    expect(meBefore.user.onboarding).toEqual({ status: 'pending', first_steps: 'hidden' });
    expect(meBefore.user.username).toBe(username);
    await gate.getByRole('button', { name: /Finanças/ }).click();
    await gate.getByRole('button', { name: 'Continuar', exact: true }).click();

    await expect(gate.getByRole('heading', { name: 'Escolha até 3 hábitos para começar' })).toBeVisible();
    await gate.getByRole('button', { name: 'Beber 2 litros de água', exact: true }).click();
    await gate.getByRole('button', { name: 'Ler 10 minutos', exact: true }).click();
    await gate.getByRole('button', { name: 'Criar hábitos', exact: true }).click();

    await expect(gate.getByRole('heading', { name: 'O que precisa sair hoje?' })).toBeVisible();
    await gate.getByRole('textbox').first().fill('responder o orçamento, pagar a luz, ligar para o dentista às 15h');
    await gate.getByRole('button', { name: 'Organizar', exact: true }).click();
    await expect(gate.getByText('Ficou assim. Desmarque o que não for para hoje.')).toBeVisible({ timeout: 20_000 });
    await gate.getByRole('button', { name: 'Salvar no meu dia', exact: true }).click();
    await expect(gate.getByRole('heading', { name: 'Pronto. Seu dia começa aqui.' })).toBeVisible();
    await gate.getByRole('button', { name: 'Abrir o Hoje', exact: true }).click();
    await expect(gate).toHaveCount(0);

    // 4. O Hoje mostra o que foi criado, a saudação com o nome dela e os primeiros passos.
    await expect(guest.getByTestId('first-steps-card')).toBeVisible({ timeout: 30_000 });
    await expect(guest.getByText(/Últimas atualizações ·/)).toHaveCount(0);
    await expect(guest.locator('main')).toContainText('Maria');
    await expect(guest.locator('main')).not.toContainText('João Victor');
    await expect(guest.getByTestId('habits-glance')).toContainText('Beber 2 litros de água');
    await noSideways(guest, 'Hoje da conta nova');

    const me = await (await guest.request.get('/api/auth/me')).json();
    expect(me.user.onboarding).toEqual({ status: 'done', first_steps: 'show' });
    const habits = await (await guest.request.get('/api/habits')).json();
    expect(habits.map((h) => h.title).sort()).toEqual(['Beber 2 litros de água', 'Ler 10 minutos']);
    const tasks = (await (await guest.request.get('/api/tasks?limit=200')).json());
    expect(tasks.length, 'só as 3 tarefas dela, nada do titular').toBe(3);
    for (const t of tasks) expect(t.date, t.title).toBe(fortalezaToday());
    const dentista = tasks.find((t) => /dentista/i.test(t.title));
    expect.soft(dentista?.time?.slice(0, 5), 'hora dita no texto').toBe('15:00');
    const modules = await guest.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('praxis:modules:'));
      return key ? JSON.parse(localStorage.getItem(key)) : null;
    });
    expect(modules?.financas).toBe(true);
    expect(modules?.crm).toBe(false);

    // 5. Esconder os primeiros passos grava no servidor.
    await guest.getByTestId('first-steps-card').getByRole('button', { name: 'Esconder', exact: true }).click();
    await expect(guest.getByTestId('first-steps-card')).toHaveCount(0);
    expect((await (await guest.request.get('/api/auth/me')).json()).user.onboarding.first_steps).toBe('hidden');

    // 6. Convite usado: o titular vê quem usou e o link não vale mais.
    const list = await (await owner.page.request.get('/api/access/invites')).json();
    const used = list.invites.find((i) => i.name_hint === 'Maria Teste');
    expect(used.status).toBe('used');
    expect(used.used_by_username).toBe(username);
    const replay = await guestContext.browser().newContext({ baseURL: BASE, viewport: PHONE.viewport });
    const replayPage = await replay.newPage();
    await replayPage.goto(path);
    await expect(replayPage.getByRole('heading', { name: 'Esse convite não vale mais' })).toBeVisible({ timeout: 30_000 });
    await replay.close();
  } finally {
    await owner.context.close();
    await guestContext.close();
  }
});

test('pedido de convite real chega ao titular, que gera o convite a partir dele', async ({ browser }) => {
  test.setTimeout(120_000);
  const visitorContext = await newContext(browser, PHONE);
  const visitor = await visitorContext.newPage();
  const name = `Pedro Real ${Date.now().toString(36).slice(-4)}`;
  try {
    await visitor.goto('/pedir-acesso');
    await expect(visitor.getByRole('heading', { name: 'Peça seu convite', level: 1 })).toBeVisible({ timeout: 30_000 });
    await visitor.getByLabel('Seu nome').fill(name);
    await visitor.getByLabel('E-mail ou WhatsApp').fill(`pedro.${Date.now()}@exemplo.com`);
    await visitor.getByRole('button', { name: 'Rotina' }).click();
    await visitor.getByRole('button', { name: 'Pedir convite' }).click();
    await expect(visitor.getByRole('heading', { name: 'Pedido recebido.' })).toBeVisible();
    await noSideways(visitor, '/pedir-acesso');
  } finally {
    await visitorContext.close();
  }

  const owner = await ownerPage(browser, PHONE);
  try {
    const requests = await (await owner.page.request.get('/api/access/requests')).json();
    const mine = requests.requests.find((r) => r.name === name);
    expect(mine, 'pedido gravado').toBeTruthy();
    expect(mine.interests).toEqual(['rotina']);
    expect(mine.status).toBe('new');

    await owner.page.goto('/configuracoes');
    const section = owner.page.locator('#settings-convites');
    await expect(section.getByText(name)).toBeVisible({ timeout: 30_000 });
    const row = section.getByRole('listitem').filter({ hasText: name });
    await row.getByRole('button', { name: 'Gerar convite' }).click();
    await expect(section.getByTestId('invite-created-card').getByLabel('Link do convite')).toHaveValue(/\/convite\//);
    await noSideways(owner.page, 'Configurações com convite gerado');

    const after = await (await owner.page.request.get('/api/access/requests')).json();
    const updated = after.requests.find((r) => r.id === mine.id);
    expect(updated.status).toBe('invited');
    expect(updated.invite_id).toBeTruthy();
  } finally {
    await owner.context.close();
  }
});
