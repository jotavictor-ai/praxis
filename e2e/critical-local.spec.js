import { test, expect } from './crm-local.js';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');

test('login, voz sem provedor, CRM simulado e navegação móvel', async ({ page, context }) => {
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  await page.goto('/entrar');
  await page.getByLabel('Senha').fill(process.env.PRAXIS_E2E_PASSWORD);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByTestId('day-tools')).toBeVisible();

  await page.goto('/captura');
  await expect(page.getByRole('heading', { name: 'Descarregar meu dia em áudio' })).toBeVisible();
  const voice = await page.request.post('/api/parse-voice', { data: { text: 'Estudar hoje' } });
  expect(voice.status()).toBe(200);
  expect((await voice.json()).parser).toBe('heuristic');

  const create = async (path, data) => {
    const response = await page.request.post('/api/crm' + path, { data });
    expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
    return response.json();
  };
  const account = await create('/accounts', { name: 'Conta do teste CI', in_portfolio: 1 });
  await create(`/accounts/${account.id}/contacts`, { name: 'Contato CI', phone: '5511999999999' });
  const campaign = await create('/campaigns', {
    name: 'Simulação do teste CI', audience: ['carteira'], template: 'Olá, {loja}.', mode: 'simulado',
  });
  const preview = await create('/campaigns/preview', { id: campaign.id, revision: campaign.revision });
  expect(preview.count).toBe(1);
  await create(`/campaigns/${campaign.id}/enqueue`, { revision: campaign.revision, preview_token: preview.preview_token });
  await page.goto('/crm?aba=disparos');
  await expect(page.getByText('Simulação do teste CI')).toBeVisible();
  const list = await (await page.request.get('/api/crm/campaigns')).json();
  expect(list.server_mode).toBe('simulado');
  expect(list.campaigns.some(row => row.id === campaign.id && row.mode === 'simulado')).toBe(true);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(2);
});
