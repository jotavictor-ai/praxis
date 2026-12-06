import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const base = process.env.PRAXIS_E2E_BASE;
const shots = path.resolve('.agent-context/scratch/shots');
const endpoint = 'https://push.example.invalid/aparelho-sintetico';
const sizes = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];
test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Use a pilha descartável da Praxis.');
test.describe.configure({ mode: 'serial' });

async function capture(page, card, name, size) {
  await card.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, 'push-' + name + '-' + size.width + 'x' + size.height + '.png'), animations: 'disabled' });
}

async function session(browser, size, state) {
  const ctx = await browser.newContext({ baseURL: base, viewport: size, deviceScaleFactor: 1,
    isMobile: size.width === 390, hasTouch: size.width === 390, timezoneId: 'America/Fortaleza', locale: 'pt-BR',
    ...(state === 'instalar' ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1' } : {}) });
  try {
    const login = await ctx.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
    expect(login.status()).toBe(200);
    await ctx.addInitScript(({ release, state }) => {
      localStorage.setItem('praxis:last-seen-release', release);
      localStorage.setItem('praxis:pwa-install-dismissed', '1');
      if (state === 'sem-suporte') Object.defineProperty(window, 'PushManager', { value: undefined });
      window.permissionRequests = 0;
      const request = Notification.requestPermission.bind(Notification);
      Notification.requestPermission = (...args) => { window.permissionRequests++; return request(...args); };
    }, { release: latestRelease.id, state });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const { targetInfo } = await cdp.send('Target.getTargetInfo');
    await cdp.send('Browser.setPermission', { permission: { name: 'notifications' }, origin: base,
      setting: state === 'bloqueadas' ? 'denied' : 'granted', browserContextId: targetInfo.browserContextId });
    return { ctx, page, cdp, card: page.getByRole('region', { name: 'Notificações' }) };
  } catch (err) { await ctx.close(); throw err; }
}

for (const size of sizes) {
  for (const [state, title] of [['sem-suporte', 'Sem suporte'], ['prontas', 'Não ativadas'],
    ['bloqueadas', 'Bloqueadas'], ['instalar', 'Instale na Tela de Início']]) {
    test(size.width + ' px: ' + title + ', sem pedido automático', async ({ browser }) => {
      const { ctx, page, card } = await session(browser, size, state);
      try {
        await page.goto('/configuracoes');
        await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
        await expect(card.getByRole('button', { name: 'Ativar neste aparelho' })).toHaveCount(state === 'prontas' ? 1 : 0);
        expect(await page.evaluate(() => window.permissionRequests)).toBe(0);
        expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
        if (state === 'bloqueadas') await expect(card).toContainText('configurações do navegador');
        if (state === 'instalar') await expect(card).toContainText('Adicionar à Tela de Início');
        await capture(page, card, state, size);
        if (state === 'prontas') {
          await card.getByText('Preferências dos lembretes', { exact: true }).click();
          const closing = card.getByRole('switch', { name: 'Fechamento do dia' });
          await closing.check();
          await card.getByLabel('Horário do fechamento').fill('20:45');
          await card.getByRole('button', { name: 'Salvar preferências' }).click();
          await expect(card).toContainText('Preferências salvas.');
          await page.reload();
          await card.getByText('Preferências dos lembretes', { exact: true }).click();
          await expect(closing).toBeChecked();
          await expect(card.getByLabel('Horário do fechamento')).toHaveValue('20:45');
          await capture(page, card, 'preferencias', size);
          await ctx.request.put('/api/push/preferences', { data: { closing_enabled: false, closing_time: '20:30' } });
        }
      } finally { await ctx.close(); }
    });
  }

  test(size.width + ' px: ativar, exibir o aviso pelo worker e desativar', async ({ browser }) => {
    const { ctx, page, cdp, card } = await session(browser, size, 'ativas');
    try {
      // Substitui apenas o cadastro remoto do navegador. Nenhum endpoint real é criado ou contactado.
      await ctx.addInitScript(endpoint => {
        let sub = null;
        PushManager.prototype.getSubscription = async () => sub;
        PushManager.prototype.subscribe = async () => {
          sub = { endpoint, toJSON: () => ({ endpoint, keys: {} }), unsubscribe: async () => { sub = null; return true; } };
          return sub;
        };
      }, endpoint);
      let active = false, registrationId;
      cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
        for (const r of registrations) if (r.scopeURL === base + '/' && !r.isDeleted) registrationId = r.registrationId;
      });
      await cdp.send('ServiceWorker.enable');
      await page.route('**/api/push/subscriptions', async route => {
        expect(route.request().postDataJSON().endpoint).toBe(endpoint);
        active = route.request().method() === 'POST';
        await route.fulfill({ status: active ? 200 : 204, ...(active ? { json: { id: 'sintetico' } } : {}) });
      });
      await page.route('**/api/push/status', async route => {
        const headers = { ...route.request().headers() };
        const local = headers['x-praxis-push-endpoint'];
        delete headers['x-praxis-push-endpoint'];
        const res = await route.fetch({ headers });
        await route.fulfill({ json: { ...await res.json(), activeDevices: Number(active), subscribed: active && local === endpoint } });
      });
      await page.route('**/api/push/test', async route => {
        await cdp.send('ServiceWorker.deliverPushMessage', { origin: base, registrationId,
          data: JSON.stringify({ title: 'Praxis', body: 'O aviso de teste chegou a este aparelho.', url: '/configuracoes', tag: 'praxis-teste' }) });
        await route.fulfill({ json: { delivered: 1, failed: 0 } });
      });
      await page.goto('/configuracoes');
      await card.getByRole('button', { name: 'Ativar neste aparelho' }).click();
      await expect(card.getByRole('heading', { name: 'Ativas', exact: true })).toBeVisible();
      await capture(page, card, 'ativas', size);
      await expect.poll(() => registrationId).toBeTruthy();
      await card.getByRole('button', { name: 'Enviar teste' }).click();
      await expect(card).toContainText('Teste enviado a 1 aparelho.');
      await expect.poll(() => page.evaluate(async () => {
        const worker = await navigator.serviceWorker.ready;
        const [notice] = await worker.getNotifications({ tag: 'praxis-teste' });
        return notice ? [notice.title, notice.body, new URL(notice.data.url).pathname] : null;
      })).toEqual(['Praxis', 'O aviso de teste chegou a este aparelho.', '/configuracoes']);
      await card.getByRole('button', { name: 'Desativar neste aparelho' }).click();
      await expect(card.getByRole('heading', { name: 'Não ativadas' })).toBeVisible();
    } finally { await ctx.close(); }
  });
}
