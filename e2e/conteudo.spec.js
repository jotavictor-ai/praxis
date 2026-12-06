import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'O quadro de teste usa a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR', serviceWorkers: 'block' });

async function entrar(page, context, data = { password: process.env.PRAXIS_E2E_PASSWORD }) {
  const erros = [];
  page.on('pageerror', error => erros.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') erros.push(msg.text()); });
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data })).ok()).toBe(true);
  return erros;
}

async function prova(page, nome) {
  const width = page.viewportSize().width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  const dialog = page.getByRole('dialog');
  if (await dialog.count()) {
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  const dir = process.env.PRAXIS_CONTENT_SHOTS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await page.mouse.move(width - 6, 10);
    await expect(page.locator('[data-sonner-toast]:visible')).toHaveCount(0, { timeout: 10000 });
    await page.screenshot({ path: join(dir, 'conteudo-' + width + '-' + nome + '.png'), animations: 'disabled' });
  }
}

async function prepararQuadro(request, profile) {
  const titles = profile === 'jotav.fit'
    ? ['O que levar no treino de rua', 'Quanto descansar entre séries', 'Por onde começar o aquecimento', 'O ritmo de uma corrida leve']
    : ['Um novo uso para a ponta de gôndola', 'Reposição antes do fim de semana', 'Como ler o giro da semana', 'Uma visita à seção de higiene'];
  const headers = { authorization: 'Bearer ' + process.env.PRAXIS_E2E_API_KEY, 'x-praxis-actor': 'athena' };
  async function post(path, data) {
    const response = await request.post('/api/content/cards' + path, { headers, data });
    expect(response.ok()).toBe(true);
    return response.json();
  }
  for (const [i, title] of titles.entries()) {
    let card = await post('', { title, profile, format: i % 2 ? 'story' : 'reels', origin: 'briefing', target_date: '2026-12-' + (13 + i) });
    for (const stage of ['pauta', 'roteiro', 'aprovacao'].slice(0, i)) {
      card = await post('/' + card.id + '/move', { stage, expected_revision: card.revision });
    }
  }
  return titles;
}

for (const width of [390, 1440]) {
  test.describe('quadro vazio, ' + width + ' px', () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1, isMobile: width === 390, hasTouch: width === 390 });
    test('abre pelo menu e mostra a chamada para a primeira peça', async ({ page, context }) => {
      const erros = await entrar(page, context);
      await page.goto('/conteudo');
      if (width === 390) await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('link', { name: 'Conteúdo', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Conteúdo', exact: true })).toBeVisible();
      await expect(page.getByText('Seu quadro ainda está vazio')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Criar a primeira peça' })).toBeVisible();
      if (width === 390) await expect(page.getByRole('tab')).toHaveCount(7);
      else await expect(page.getByRole('heading', { name: 'Medido', exact: true })).toBeVisible();
      await prova(page, 'vazio');
      expect(erros).toEqual([]);
    });
    test('distingue carregamento e erro do vazio e respeita a conta que só consulta', async ({ page, context }) => {
      const erros = await entrar(page, context, { username: process.env.PRAXIS_E2E_USER2, password: process.env.PRAXIS_E2E_PASSWORD2 });
      // Só a leitura do quadro é atrasada e recebe uma resposta de falha. A tentativa seguinte usa a API real.
      await page.addInitScript(() => {
        const normal = window.fetch.bind(window);
        window.estadoLeituraTeste = 'espera';
        window.fetch = async (input, options) => {
          const url = new URL(input instanceof Request ? input.url : input, location.origin);
          if (url.pathname === '/api/content/cards') {
            if (window.estadoLeituraTeste === 'espera') await new Promise(resolve => window.addEventListener('falhar-quadro', resolve, { once: true }));
            if (window.estadoLeituraTeste === 'erro') return new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } });
          }
          return normal(input, options);
        };
      });
      await page.goto('/conteudo');
      await expect(page.getByRole('status', { name: 'Carregando o quadro de conteúdo' })).toBeVisible();
      await expect(page.getByText('Seu quadro ainda está vazio')).toHaveCount(0);
      await page.evaluate(() => { window.estadoLeituraTeste = 'erro'; window.dispatchEvent(new Event('falhar-quadro')); });
      await expect(page.getByRole('button', { name: 'Tentar novamente' })).toBeVisible();
      await expect(page.getByText('Seu quadro ainda está vazio')).toHaveCount(0);
      await page.evaluate(() => { window.estadoLeituraTeste = 'normal'; });
      await page.getByRole('button', { name: 'Tentar novamente' }).click();
      await expect(page.getByText('Seu quadro ainda está vazio')).toBeVisible();
      await expect(page.getByRole('button', { name: /Nova peça|Criar a primeira peça/ })).toHaveCount(0);
      await expect(page.getByText('As peças aparecem aqui quando a equipe registra uma ideia.')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(erros).toEqual([]);
    });
  });
}

for (const width of [390, 1440]) {
  test.describe('peça de conteúdo, ' + width + ' px', () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1, isMobile: width === 390, hasTouch: width === 390 });
    test('cria, revisa, registra a publicação e mede a peça', async ({ page, context }) => {
      const erros = await entrar(page, context);
      const title = width === 390 ? 'Uma volta à corrida com calma' : 'Como escolher o mix da semana';
      const profile = width === 390 ? 'jotav.fit' : 'jotav.sg';
      const examples = await prepararQuadro(page.request, profile);
      await page.goto('/conteudo');
      await page.getByRole('button', { name: 'Nova peça', exact: true }).click();
      const form = page.getByRole('dialog');
      await form.getByLabel('Título', { exact: true }).fill(title);
      await form.getByLabel('Perfil', { exact: true }).selectOption(profile);
      await form.getByLabel('Formato', { exact: true }).selectOption('carrossel');
      await form.getByLabel('Origem', { exact: true }).selectOption('briefing');
      await form.getByLabel('Data alvo').fill('2026-12-12');
      await form.getByLabel('Link de referência').fill('https://example.org/referencia');
      await form.getByRole('button', { name: 'Criar peça', exact: true }).click();
      await expect(form).toHaveCount(0);
      await page.getByLabel('Filtrar por perfil').selectOption(profile === 'jotav.fit' ? 'jotav.sg' : 'jotav.fit');
      await expect(page.getByText(title, { exact: true })).toHaveCount(0);
      await page.getByLabel('Filtrar por perfil').selectOption(profile);
      const card = page.getByRole('button', { name: title, exact: true });
      await expect(card).toBeVisible();
      await expect(card).toContainText('@' + profile);
      await expect(card).toContainText('Íris');
      await expect(card).toContainText('Carrossel');
      await expect(card).toContainText('12/12');
      await expect(page.getByRole('button', { name: examples[0], exact: true })).toBeVisible();
      if (width === 390) await expect(page.getByRole('tab', { name: /^Ideia/ })).toContainText('2');
      else await expect(page.getByRole('button', { name: examples[3], exact: true })).toBeVisible();
      await prova(page, 'quadro');
      await card.click();
      await expect(page).toHaveURL(/peca=/);
      const id = new URL(page.url()).searchParams.get('peca');
      const detail = page.getByRole('dialog');
      const btn = name => detail.getByRole('button', { name, exact: true });
      await expect(detail.getByRole('heading', { name: title })).toBeVisible();
      await expect(detail.getByRole('link', { name: 'Abrir referência' })).toHaveAttribute('href', 'https://example.org/referencia');
      await btn('Editar ficha').click();
      await detail.getByLabel('Roteiro ou legenda').fill('Abra com uma pergunta e mostre um exemplo.');
      await detail.getByLabel('Link do roteiro').fill('https://example.org/roteiro');
      await btn('Salvar alterações').click();
      await expect(detail.getByText('Abra com uma pergunta e mostre um exemplo.')).toBeVisible();
      await prova(page, 'ficha');
      await btn('Levar para Pauta').click();
      await btn('Levar para Roteiro').click();
      await btn('Enviar para aprovação').click();
      await expect(btn('Aprovar')).toBeVisible();
      await prova(page, 'acoes');
      await btn('Reprovar').click();
      await detail.getByLabel('Motivo').fill('Troque o exemplo de abertura.');
      await prova(page, 'reprovar');
      await btn('Confirmar reprovação').click();
      await expect(detail.getByText('Troque o exemplo de abertura.', { exact: true })).toBeVisible();
      await btn('Levar para Roteiro').click();
      await btn('Enviar para aprovação').click();
      await btn('Pedir ajuste').click();
      await detail.getByLabel('Motivo').fill('Encurte a segunda frase.');
      await btn('Confirmar ajuste').click();
      await btn('Enviar para aprovação').click();
      await btn('Aprovar').click();
      await detail.getByLabel('Comentário (opcional)').fill('Pode produzir.');
      await btn('Confirmar aprovação').click();
      await expect(detail.getByText('Aprovada para produção', { exact: true })).toBeVisible();
      await expect(btn('Registrar produção')).toHaveCount(0);
      const path = '/api/content/cards/' + id;
      const current = await (await page.request.get(path)).json();
      const produce = await page.request.post(path + '/move', { headers: {
        authorization: 'Bearer ' + process.env.PRAXIS_E2E_API_KEY, 'x-praxis-actor': 'athena',
      }, data: { expected_revision: current.revision, stage: 'produzido', produced_url: 'https://example.org/entrega.mp4' } });
      expect(produce.status()).toBe(200);
      await page.reload();
      await expect(detail.getByRole('link', { name: 'Abrir material produzido' })).toBeVisible();
      await btn('Registrar publicação').click();
      await detail.getByLabel('Link da publicação').fill('https://example.org/post/' + id);
      await detail.getByLabel('Data e hora da publicação').fill('2026-12-04T14:30');
      await prova(page, 'publicacao');
      await btn('Confirmar publicação').click();
      await expect(detail.getByRole('link', { name: 'Abrir publicação' })).toHaveAttribute('href', 'https://example.org/post/' + id);
      await btn('Gravar resultado').click();
      await detail.getByLabel('Alcance', { exact: true }).fill('420');
      await detail.getByLabel('Comentários', { exact: true }).fill('0');
      await detail.getByLabel('Data e hora da medição').fill('2026-12-05T18:00');
      await detail.getByLabel('Aprendizado').fill('Repetir a abertura curta.');
      await prova(page, 'resultado');
      await btn('Salvar resultado').click();
      await expect(detail.getByText('Repetir a abertura curta.', { exact: true })).toBeVisible();
      await expect(detail.getByText('420', { exact: true })).toBeVisible();
      await btn('Lembrar de revisar').click();
      await detail.getByLabel('Data da revisão').fill('2026-12-14');
      await detail.getByLabel('Horário da revisão').fill('10:30');
      await prova(page, 'lembrete');
      await btn('Criar tarefa').click();
      await expect(page.getByText('Tarefa de revisão criada.', { exact: true })).toBeVisible();
      const tasks = await (await page.request.get('/api/tasks?date=2026-12-14')).json();
      expect(tasks.some(task => task.title.includes(title) && task.time === '10:30')).toBe(true);
      await btn('Fechar').click();
      if (width === 390) await page.getByRole('tab', { name: /^Medido/ }).click();
      else await page.getByLabel('Filtrar por etapa').selectOption('medido');
      await expect(card).toBeVisible();
      expect((await (await page.request.get(path)).json()).stage).toBe('medido');
      await prova(page, 'medido');
      expect(erros).toEqual([]);
    });
  });
}
