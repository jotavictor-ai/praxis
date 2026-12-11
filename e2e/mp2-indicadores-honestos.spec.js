// Master Polish 2.0, auditoria de 11/12/2026: indicadores que afirmavam o que não tinham lido.
// Cada teste prova, na tela real, que sem leitura o produto diz que não leu, e que com leitura mostra o dado lido.
//   npm run build && node scripts/e2e-local-stack.mjs -- playwright test e2e/mp2-indicadores-honestos.spec.js
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Grava dados: usa a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR', viewport: { width: 1440, height: 900 } });

const AGENT = (actor) => ({ Authorization: `Bearer ${process.env.PRAXIS_E2E_API_KEY}`, 'X-Praxis-Actor': actor });

async function login(page, context) {
  await context.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
}

test('Negócios: sem leitura do quadro dos agentes, o indicador não afirma que está tudo confirmado', async ({ page, context }) => {
  await login(page, context);
  expect((await page.request.post('/api/business/deals', { data: {
    title: 'Negócio do indicador', slug: 'indicador-mp2', type: 'produto_proprio', category: 'software', stage: 'operacao',
  } })).ok()).toBe(true);

  let mode = 'erro';
  await page.route('**/api/ops/agent-board*', async (route) => {
    if (mode === 'erro') return route.fulfill({ status: 500, json: { error: 'falha provocada' } });
    if (mode === 'indisponivel') return route.fulfill({ json: { available: false, columns: [], summary: {} } });
    const real = await route.fetch();
    const json = await real.json().catch(() => ({}));
    return route.fulfill({ json: { ...json, available: true, summary: { ...(json.summary || {}), open_count: 2 } } });
  });

  for (const current of ['erro', 'indisponivel']) {
    mode = current;
    await page.goto('/negocios');
    const hero = page.getByTestId('mc-command-hero');
    await expect(hero, `quadro em ${current}`).toContainText('Sem leitura do quadro dos agentes', { timeout: 20_000 });
    await expect(hero).toContainText('Valores a confirmar');
    await expect(hero).not.toContainText('Tudo confirmado');
    await expect(hero).not.toContainText('Decisões pendentes');
  }

  mode = 'lido';
  await page.goto('/negocios');
  const hero = page.getByTestId('mc-command-hero');
  await expect(hero).toContainText('A confirmar e no quadro');
  await expect(hero).toContainText('2 itens abertos no quadro dos agentes');
  await expect(hero).not.toContainText('Sem leitura do quadro');
});

test('Configurações: a Central de Agentes só afirma conferência que o servidor declara', async ({ page, context }) => {
  await login(page, context);
  const card = page.getByRole('region', { name: 'Central de Agentes e Permissões' });

  // 1. Rota no ar: áreas sem conferência aparecem com todas as letras, e nenhum selo promete governança.
  await page.goto('/configuracoes');
  const unchecked = card.getByTestId('agents-unchecked');
  await expect(unchecked).toBeVisible({ timeout: 20_000 });
  for (const area of ['Rotina', 'Frentes', 'Finanças manuais']) await expect(unchecked).toContainText(area);
  await expect(card).toContainText('Permissões declaradas');
  await expect(card).toContainText('Só nas áreas listadas por agente');
  await expect(card).not.toContainText('Governança ativa');
  const real = await (await page.request.get('/api/ops/governance')).json();
  expect(real.auth_posture.actor_check).toBe('partial');
  for (const actor of real.actors) {
    for (const domain of actor.domains) expect(real.unchecked_domains, `${actor.id} com área não conferida`).not.toContain(domain);
  }

  // 2. Rota fora do ar: diz que não leu e não lista fronteira nenhuma.
  await page.route('**/api/ops/governance*', (route) => route.fulfill({ status: 500, json: { error: 'falha provocada' } }));
  await page.reload();
  await expect(card).toContainText('Não foi possível ler as permissões dos agentes.', { timeout: 20_000 });
  await expect(card).not.toContainText('Exigem sessão humana');
  await expect(card).not.toContainText('Permissões declaradas');
  await expect(card.getByTestId('agents-unchecked')).toHaveCount(0);
  await page.unroute('**/api/ops/governance*');

  // 3. Servidor antigo, sem dizer onde confere: lista os agentes e não afirma controle.
  await page.route('**/api/ops/governance*', async (route) => {
    const json = await (await route.fetch()).json();
    delete json.unchecked_domains;
    delete json.auth_posture.actor_check;
    return route.fulfill({ json });
  });
  await page.reload();
  await expect(card).toContainText('Sem dado do servidor', { timeout: 20_000 });
  await expect(card).toContainText('Agentes declarados');
  await expect(card).not.toContainText('Agentes e áreas conferidas');
  await expect(card).not.toContainText('Exigem sessão humana');
});

test('CRM: o selo da carteira mostra a data e o autor da última carga, nunca uma fonte fixa', async ({ page, context }) => {
  await login(page, context);
  const before = await (await page.request.get('/api/crm/summary')).json();
  expect(before.last_import, 'sem importação, o resumo devolve null').toBeNull();

  expect((await page.request.post('/api/crm/import', { headers: AGENT('ana'), data: {
    dry_run: false, empresas: [{ id: 'mp2-selo', trade_name: 'Conta do selo', na_carteira: true }],
  } })).ok()).toBe(true);
  const after = await (await page.request.get('/api/crm/summary')).json();
  expect(after.last_import?.actor).toBe('ana');
  const stamp = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit' })
    .format(new Date(after.last_import.applied_at));

  await page.goto('/crm');
  const badge = page.getByTestId('crm-last-import');
  await expect(badge).toContainText(`Carga de ${stamp}`, { timeout: 20_000 });
  await expect(badge).toContainText('A.N.A.');
  await expect(badge).not.toContainText('Power BI');
  await expect(badge).not.toContainText('Atualizado');

  // Resumo sem o campo (servidor antigo): o selo diz que não há data, em vez de inventar.
  await page.route('**/api/crm/summary*', async (route) => {
    const json = await (await route.fetch()).json();
    delete json.last_import;
    return route.fulfill({ json });
  });
  await page.reload();
  await expect(badge).toContainText('Sem data da carga', { timeout: 20_000 });
  await expect(badge).not.toContainText('Carga de');
});
