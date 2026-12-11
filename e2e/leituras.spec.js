import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a API da pilha descartável.');

test.beforeEach(async ({ page }) => {
  const login = await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
  expect(login.ok()).toBe(true);
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
});

// Mantém o primeiro GET em andamento. Depois permite observar a falha e a releitura na mesma tela.
async function controlarLeitura(page, caminho, dados) {
  let liberar;
  const espera = new Promise(resolve => { liberar = resolve; });
  let falha = true;
  await page.route(caminho, async route => {
    await espera;
    await route.fulfill(falha ? { status: 503, json: { error: 'Falha de leitura' } } : { json: dados });
  });
  return { liberar, recuperar() { falha = false; } };
}

test('a reflexão semanal só pode ser editada depois de recuperar a revisão salva', async ({ page }) => {
  const leitura = await controlarLeitura(page, '**/api/weekly-reviews/current?*', {
    review: { id: 'semana', highlights: 'Concluí a entrega.', overall_score: 4 },
  });
  try {
    await page.goto('/revisao-semanal');
    await expect(page.getByRole('heading', { name: 'Revisão semanal' })).toBeVisible();
    await expect(page.getByText('Ainda não escrita', { exact: false })).toHaveCount(0, { timeout: 2500 });
    await expect(page.getByRole('status', { name: 'Carregando a reflexão da semana' })).toBeVisible();
    leitura.liberar();
    const erro = page.getByRole('alert').filter({ hasText: 'a reflexão da semana' });
    await expect(erro).toBeVisible();
    await expect(page.getByRole('button', { name: /Sua reflexão/ })).toHaveCount(0);
    leitura.recuperar();
    await erro.getByRole('button', { name: 'Tentar novamente' }).click();
    await page.getByRole('button', { name: /Sua reflexão.*Salva/ }).click();
    await expect(page.getByLabel('O que foi bem?')).toHaveValue('Concluí a entrega.');
  } finally {
    leitura.liberar();
  }
});

test('preferências ainda não lidas não oferecem salvar as durações padrão', async ({ page }) => {
  const leitura = await controlarLeitura(page, '**/api/user/settings', {
    full_name: 'Pessoa de teste', pomodoro_focus: 45, pomodoro_break: 10,
  });
  try {
    await page.goto('/configuracoes');
    await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
    const salvar = page.getByRole('button', { name: 'Salvar Configurações' });
    await expect(salvar).toHaveCount(0, { timeout: 2500 });
    await expect(page.getByRole('status', { name: 'Carregando as preferências' })).toBeVisible();
    leitura.liberar();
    const erro = page.getByRole('alert').filter({ hasText: 'as preferências' });
    await expect(erro).toBeVisible();
    await expect(salvar).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sair da conta' })).toBeVisible();
    leitura.recuperar();
    await erro.getByRole('button', { name: 'Tentar novamente' }).click();
    await expect(page.getByText('Pessoa de teste', { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox').filter({ hasText: '45 min' })).toBeVisible();
    await expect(salvar).toBeEnabled();
  } finally {
    leitura.liberar();
  }
});

test('backup vazio só aparece depois de uma leitura concluída', async ({ page }) => {
  const leitura = await controlarLeitura(page, '**/api/ops/backup-meta', { last: null });
  try {
    await page.goto('/configuracoes');
    await expect(page.getByText('Backup (servidor)', { exact: true })).toBeVisible();
    const vazio = page.getByText('Nenhum backup registrado ainda.', { exact: false });
    await expect(vazio).toHaveCount(0, { timeout: 2500 });
    leitura.liberar();
    const erro = page.getByRole('alert').filter({ hasText: 'o backup' });
    await expect(erro).toBeVisible();
    await expect(vazio).toHaveCount(0);
    leitura.recuperar();
    await erro.getByRole('button', { name: 'Tentar novamente' }).click();
    await expect(vazio).toBeVisible();
  } finally {
    leitura.liberar();
  }
});

test('falhar ao salvar Pomodoro mantém a duração escolhida para a nova tentativa', async ({ page }) => {
  let recusar = true;
  await page.route('**/api/user/settings', route => {
    if (recusar && route.request().method() === 'PUT') {
      return route.fulfill({ status: 503, json: { error: 'Falha simulada ao salvar' } });
    }
    return route.continue();
  });
  await page.goto('/configuracoes');
  const duracao = page.getByRole('combobox').first();
  await duracao.click();
  await page.getByRole('option', { name: '45 min', exact: true }).click();
  const salvar = page.getByRole('button', { name: 'Salvar Configurações' });
  await salvar.click();
  const erro = page.getByRole('alert').filter({ hasText: /salvar as durações/i });
  await expect(erro).toBeVisible({ timeout: 2500 });
  await expect(duracao).toHaveText('45 min');
  recusar = false;
  await salvar.click();
  await expect(erro).toHaveCount(0);
  await expect(page.getByText('Configurações salvas!', { exact: true })).toBeVisible();
  await page.reload();
  await expect(duracao).toHaveText('45 min');
});

test('o leitor de tela distingue a duração do foco e da pausa', async ({ page }) => {
  await page.goto('/configuracoes');
  await expect(page.getByText('Pomodoro', { exact: true })).toBeVisible();
  for (const nome of ['Duração do foco (minutos)', 'Duração da pausa (minutos)']) {
    const seletor = page.getByRole('combobox', { name: nome, exact: true });
    await expect(seletor).toBeVisible({ timeout: 2500 });
    await seletor.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(seletor).toBeFocused();
  }
});

test('a troca de foto de perfil aceita Tab e Enter', async ({ page }) => {
  await page.goto('/configuracoes');
  await expect(page.getByText('Perfil', { exact: true })).toBeVisible();
  // O Chromium precisa armar a captura do seletor antes da ativação nativa por Enter.
  const seletorAberto = page.waitForEvent('filechooser');
  // A navegação por seções foi acrescentada no Master Polish 2.0 (81b864e): o Tab passa pelos links dela antes da foto.
  await page.getByRole('navigation', { name: 'Seções de Configurações' }).getByRole('link').last().focus();
  await page.keyboard.press('Tab');
  const arquivo = page.locator('input[type="file"]');
  await expect(arquivo).toBeFocused({ timeout: 2500 });
  await expect(arquivo).toHaveAccessibleName('Alterar foto do perfil');
  const [escolha] = await Promise.all([seletorAberto, page.keyboard.press('Enter')]);
  expect(escolha.isMultiple()).toBe(false);
});

for (const emSessao of [false, true]) {
  test(`sessões de hoje oferecem nova tentativa ${emSessao ? 'durante a sessão' : 'ao preparar o foco'}`, async ({ page }) => {
    // 5d34bc3 passou a ler todos os dias sem ?date= e, ao preparar, mostra o bloco do histórico com o quadro Hoje.
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
    const leitura = await controlarLeitura(page, '**/api/focus/daily*', [{ date: hoje, total_seconds: 780, sessions: 2 }]);
    try {
      await page.goto('/foco');
      await expect(page.getByRole('heading', { name: 'Modo Foco' })).toBeVisible();
      if (emSessao) await page.getByRole('button', { name: /^Iniciar / }).click();
      leitura.liberar();
      const erro = page.getByRole('alert').filter({ hasText: emSessao ? 'as sessões de hoje' : 'o histórico de foco' });
      await expect(erro).toBeVisible({ timeout: 4500 });
      if (emSessao) await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible();
      leitura.recuperar();
      await erro.getByRole('button', { name: 'Tentar novamente' }).click();
      if (emSessao) {
        const sessoes = page.locator('.praxis-stat-tile').filter({ hasText: 'Sessões hoje' });
        await expect(sessoes.locator('.praxis-stat-value')).toHaveText('2');
      } else {
        const hojeTile = page.locator('.praxis-stat-tile').filter({ hasText: /^Hoje/ });
        await expect(hojeTile.locator('.praxis-stat-value')).toHaveText('13 min');
      }
    } finally {
      leitura.liberar();
    }
  });
}

test('o botão de gravar tem o mesmo nome da instrução visível', async ({ page }) => {
  await page.goto('/captura');
  await expect(page.getByText('Toque para gravar', { exact: true })).toBeVisible();
  const gravar = page.getByRole('button', { name: 'Toque para gravar', exact: true });
  await expect(gravar).toBeVisible({ timeout: 2500 });
  await gravar.focus();
  await expect(gravar).toBeFocused();
});

test('Compras identifica filtros, ações por item e prazo do formulário', async ({ page }) => {
  await page.route('**/api/purchases?*', route => route.fulfill({ json: [
    { id: 'caderno', title: 'Caderno de teste', horizon: 'short', status: 'want', url: 'https://example.invalid/caderno' },
  ] }));
  await page.goto('/compras');
  await expect(page.getByText('Caderno de teste', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Excluir Caderno de teste' })).toBeVisible({ timeout: 2500 });
  await expect(page.getByRole('link', { name: 'Abrir link de Caderno de teste' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Filtrar por situação' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Filtrar por prazo' })).toBeVisible();
  await page.getByRole('button', { name: 'Novo item', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Prazo', exact: true })).toBeVisible();
});

test('Ideias identifica o filtro e associa os campos às perguntas do formulário', async ({ page }) => {
  await page.goto('/ideias');
  await expect(page.getByRole('combobox', { name: 'Filtrar ideias por situação' })).toBeVisible({ timeout: 2500 });
  await page.getByRole('button', { name: 'Nova ideia', exact: true }).first().click();
  const dialogo = page.getByRole('dialog', { name: 'Nova ideia' });
  await expect(dialogo.getByRole('textbox', { name: 'O que você quer lembrar?' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialogo.getByRole('textbox', { name: 'Contexto (opcional)' })).toBeFocused();
});

test('a contagem de assinaturas só aparece depois de ler a lista', async ({ page }) => {
  const leitura = await controlarLeitura(page, '**/api/finance/subscriptions*', []);
  const secao = page.locator('#financas-assinaturas');
  try {
    await page.goto('/financas?aba=assinaturas');
    await expect(secao.getByRole('heading', { name: 'Assinaturas' })).toBeVisible();
    await expect(secao.getByText('0 ativas', { exact: true })).toHaveCount(0, { timeout: 1500 });
    leitura.liberar();
    const erro = secao.getByRole('alert');
    await expect(erro).toBeVisible();
    await expect(secao.getByText('0 ativas', { exact: true })).toHaveCount(0);
    leitura.recuperar();
    await erro.getByRole('button', { name: 'Tentar novamente' }).click();
    await expect(secao.getByText('0 ativas', { exact: true })).toBeVisible();
  } finally {
    leitura.liberar();
  }
});

test.describe('semana de Fortaleza em aparelho a UTC', () => {
  test.use({ timezoneId: 'UTC' });

  test('Esta semana abre a revisão do domingo de Fortaleza e volta a ela ao navegar', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-16T02:59:59Z'));
    const pedido = page.waitForRequest(req => req.url().includes('/api/weekly-reviews/current?'));
    await page.goto('/revisao-semanal');
    expect(new URL((await pedido).url()).searchParams.get('date')).toBe('2026-11-09');
    const atual = page.getByRole('button', { name: 'Esta semana' });
    await expect(atual).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Próxima semana' })).toBeDisabled();
    await page.getByRole('button', { name: 'Semana anterior' }).click();
    await expect(atual).toBeEnabled();
    await atual.click();
    await expect(atual).toBeDisabled();
    await expect(page.getByText(/Resumo automático · 09 nov/i)).toBeVisible();
  });
});

test('um rascunho de reflexão não pode ser enviado pela semana errada', async ({ page }) => {
  await page.route('**/api/weekly-reviews/current?*', route => route.fulfill({ json: { review: null } }));
  await page.goto('/revisao-semanal');
  await page.getByRole('button', { name: /Sua reflexão/ }).click();
  const campo = page.getByLabel('O que foi bem?');
  await campo.fill('Entrega da semana anterior.');
  const mudou = page.waitForResponse(res => res.url().includes('/api/weekly-reviews/current?'));
  await page.getByRole('button', { name: 'Semana anterior' }).click();
  await mudou;
  await expect(campo).toHaveValue('', { timeout: 2000 });
});

async function verificarReenvioDeFormulario(page, { rota, novo, campo, salvar, endpoint }) {
  let soltar;
  const espera = new Promise(resolve => { soltar = resolve; });
  const enviados = [];
  await page.route(endpoint, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const pedido = route.request().postDataJSON();
    enviados.push(pedido);
    if (enviados.length === 1) {
      await espera;
      return route.fulfill({ status: 503, json: { error: 'Falha de gravação' } });
    }
    return route.fulfill({ json: { ...pedido, id: 'teste' } });
  });
  const titulo = 'Revisar o caderno';
  try {
    await page.goto(rota);
    await page.getByRole('button', { name: novo, exact: true }).first().click();
    const dialogo = page.getByRole('dialog');
    const entrada = dialogo.getByLabel(campo);
    const botao = dialogo.getByRole('button', { name: salvar, exact: true });
    await entrada.fill(titulo);
    await botao.click();
    await expect(botao).toBeDisabled({ timeout: 1800 });
    await entrada.press('Enter');
    soltar();
    await expect(dialogo.getByRole('alert')).toContainText('Tente novamente.');
    expect(enviados).toHaveLength(1);
    await expect(entrada).toHaveValue(titulo);
    await botao.click();
    await expect(dialogo).toHaveCount(0);
    expect(enviados[1]).toEqual(enviados[0]);
  } finally {
    soltar();
  }
}

test('Compras conserva o item após falha e só envia de novo no segundo pedido', async ({ page }) => {
  await verificarReenvioDeFormulario(page, {
    rota: '/compras', novo: 'Novo item', campo: 'O que você quer comprar?', salvar: 'Salvar', endpoint: '**/api/purchases',
  });
});

test('Ideias conserva o rascunho após falha e só envia de novo no segundo pedido', async ({ page }) => {
  await verificarReenvioDeFormulario(page, {
    rota: '/ideias', novo: 'Nova ideia', campo: 'O que você quer lembrar?', salvar: 'Salvar ideia', endpoint: '**/api/tasks',
  });
});
