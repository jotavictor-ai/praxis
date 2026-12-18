// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);
const password = process.env.PRAXIS_E2E_PASSWORD;
const user2 = process.env.PRAXIS_E2E_USER2;
const pass2 = process.env.PRAXIS_E2E_PASSWORD2;

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const FORBIDDEN = [
  /n[aã]o consegui encontrar/i,
  /erro ao buscar/i,
  /falha ao buscar/i,
  /lista n[aã]o encontrada/i,
  /[\u2014\u2013]/,
];

async function post(request, path, data) {
  const res = await request.post(`/api/${path}`, { data });
  expect(res.ok(), path).toBeTruthy();
  return res.json();
}

async function prepareSignedIn(page, creds = { password }) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  await post(page.request, 'auth/login', creds);
}

test.beforeAll(async ({ request }) => {
  await post(request, 'auth/login', { password });
  const meditar = await post(request, 'habits', { title: 'Meditar cedo' });
  await post(request, 'habits', { title: 'Ler vinte páginas' });
  await post(request, 'habit-logs', { habit_id: meditar.id, date: today, outcome: 'done' });
  await post(request, 'tasks', { title: 'Fechar proposta do cliente', date: today });
  await post(request, 'tasks', { title: 'Pagar boleto vencido', date: yesterday });
  await post(request, 'focus', { date: today, duration_seconds: 1800 });
});

for (const vp of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`chips aparecem na abertura da conversa e respondem com dados reais da pilha local (${vp.width}px)`, async ({ page }) => {
    await page.setViewportSize(vp);
    await prepareSignedIn(page);

    await page.goto('/');
    await page.getByRole('button', { name: 'Abrir PraxIA', exact: true }).click();

    const drawer = page.getByTestId('praxia-drawer');
    await expect(drawer).toBeVisible();

    const chipsBox = drawer.getByTestId('praxia-drawer-chips');
    await expect(chipsBox).toBeVisible();
    const chipCount = await chipsBox.locator('button').count();
    expect(chipCount, '4 a 6 chips na abertura').toBeGreaterThanOrEqual(4);
    expect(chipCount, '4 a 6 chips na abertura').toBeLessThanOrEqual(6);

    const checks = [
      { label: 'Como estão meus hábitos esta semana?', expectText: /Meditar cedo/ },
      { label: 'O que tenho hoje?', expectText: /Fechar proposta do cliente/ },
      { label: 'Qual tarefa está atrasada?', expectText: /Pagar boleto vencido/ },
      { label: 'Como foi meu foco?', expectText: /30 minutos/ },
    ];

    for (const check of checks) {
      // Volta para abertura da conversa para tocar no chip diretamente
      const novaBtn = drawer.getByRole('button', { name: 'Nova conversa' });
      if (await novaBtn.isVisible().catch(() => false)) {
        await novaBtn.click();
      }
      const chip = drawer.getByTestId('praxia-drawer-chips').getByRole('button', { name: check.label, exact: true });
      await expect(chip).toBeVisible();

      const waitReply = page.waitForResponse((res) => res.url().endsWith('/api/praxia/chat') && res.request().method() === 'POST');
      await chip.click();
      const res = await waitReply;
      expect(res.ok(), check.label).toBeTruthy();

      const replyEl = drawer.getByTestId('praxia-reply-text').last();
      await expect(replyEl).toBeVisible();
      const text = await replyEl.innerText();
      expect(text, check.label).toMatch(check.expectText);
      for (const re of FORBIDDEN) {
        expect(text, `${check.label}: sem frase proibida ${re}`).not.toMatch(re);
      }
    }
  });
}

test('conta vazia recebe explicação clara com primeiro passo (nunca "não consegui encontrar") e chips respeitam módulos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareSignedIn(page, { username: user2, password: pass2 });

  // Desliga módulos finanças e negócios para esta conta
  await page.goto('/');
  await page.evaluate(() => {
    const account = localStorage.getItem('praxis:account');
    if (account) {
      localStorage.setItem(`praxis:modules:${account}`, JSON.stringify({
        hoje: true,
        'habitos-tarefas': true,
        foco: true,
        financas: false,
        negocios: false,
        'praxis-ia': true,
      }));
    }
  });
  await page.reload();

  await page.getByRole('button', { name: 'Abrir PraxIA', exact: true }).click();
  const drawer = page.getByTestId('praxia-drawer');
  const chips = drawer.getByTestId('praxia-drawer-chips');

  // Sem finanças e negócios: exatamente 4 chips centrais
  await expect(chips.locator('button')).toHaveCount(4);
  await expect(chips.getByRole('button', { name: 'Quanto posso gastar?' })).toHaveCount(0);
  await expect(chips.getByRole('button', { name: 'Como estão meus negócios?' })).toHaveCount(0);

  // Toca no chip de hábitos e confirma mensagem de conta vazia honesta + primeiro passo
  await chips.getByRole('button', { name: 'Como estão meus hábitos esta semana?', exact: true }).click();
  const reply = drawer.getByTestId('praxia-reply-text').last();
  await expect(reply).toBeVisible();
  const text = await reply.innerText();
  expect(text).toMatch(/ainda não/i);
  expect(text).toMatch(/hábito/i);
  for (const re of FORBIDDEN) {
    expect(text).not.toMatch(re);
  }
});
