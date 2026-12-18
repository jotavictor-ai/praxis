import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
const password = process.env.PRAXIS_E2E_PASSWORD;
const shots = process.env.PRAXIS_P3_SHOTS;
const questions = ['Como estão meus hábitos esta semana?', 'O que tenho hoje?', 'Qual tarefa está atrasada?', 'Como foi meu foco?'];
const chatMessages = questions;
const names = ['habitos-semana', 'hoje', 'atrasadas', 'foco'];
const habit = 'Leitura diária';
const task = 'Leitura da proposta';
const idea = 'Leitura em grupo';
const project = 'Clube de leitura';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha de teste descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

async function post(request, path, data) {
  const res = await request.post('/api/' + path, { data });
  expect(res.ok(), path).toBeTruthy();
  return res.json();
}
async function get(request, path) {
  const res = await request.get('/api/' + path);
  expect(res.ok(), path).toBeTruthy();
  return res.json();
}
async function signedIn(page) {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  await post(page.request, 'auth/login', { password });
}
async function shot(page, name) {
  const width = page.viewportSize().width;
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  if (shots) {
    await mkdir(shots, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: shots + '/' + width + '-' + name + '.png', scale: 'css', animations: 'disabled' });
  }
}

test.beforeAll(async ({ request }) => {
  await post(request, 'auth/login', { password });
  if ((await get(request, 'projects')).some(p => p.slug === 'clube-leitura')) return;
  await post(request, 'habits', { title: habit });
  const water = await post(request, 'habits', { title: 'Beber água' });
  await post(request, 'habit-logs', { habit_id: water.id, date: today, outcome: 'done' });
  await post(request, 'tasks', { title: task, date: today });
  const later = await post(request, 'tasks', { title: 'Agendar a revisão', date: today });
  await post(request, 'tasks/' + later.id + '/not-today', {});
  await post(request, 'tasks', { title: 'Separar as anotações' });
  await post(request, 'tasks', { title: 'Preparar a pauta', date: today, status: 'in_progress' });
  await post(request, 'tasks', { title: 'Enviar o resumo', date: today, status: 'completed' });
  await post(request, 'tasks', { title: idea, category: 'ideias' });
  await post(request, 'projects', { slug: 'clube-leitura', name: project });
  await post(request, 'focus', { date: today, duration_seconds: 1500 });
});

for (const width of [390, 1440]) {
  test.describe(String(width), () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390 });
    test('chips e busca levam aos registros da conta', async ({ page }) => {
      await signedIn(page);
      await page.goto('/');
      await page.getByTestId('day-tools').getByRole('link', { name: 'PraxIA' }).click();
      const thread = page.getByTestId('praxia-thread');
      for (const [index, title] of questions.entries()) {
        const chatDone = page.waitForResponse((res) => res.url().endsWith('/api/praxia/chat') && res.request().method() === 'POST');
        await page.getByRole('button', { name: title, exact: true }).click();
        const uiRes = await chatDone;
        expect(uiRes.ok(), title).toBeTruthy();
        expect(uiRes.request().postDataJSON().message).toBe(chatMessages[index]);
        const userMessage = thread.getByTestId('praxia-msg-user').nth(index);
        const answer = thread.getByTestId('praxia-msg-assistant').nth(index);
        await expect(userMessage).toHaveText(title);
        await expect(answer).toHaveAttribute('data-route', 'local');
        await expect(answer.getByTestId('praxia-reply-text')).toContainText([/Leitura diária/, /Leitura da proposta/, /Nenhuma tarefa atrasada/, /25 minutos/][index]);
        const chat = await post(page.request, 'praxia/chat', { message: chatMessages[index] });
        expect(chat.route).toBe('local');
        const { facts } = chat;
        const evidence = answer.getByTestId('praxia-evidence');
        await expect(evidence.getByTestId('praxia-period')).toContainText(facts.week_start ? `${facts.week_start.slice(8, 10)}/${facts.week_start.slice(5, 7)} a ` : 'Hoje, ');
        if (facts.habits) await expect(evidence.getByTestId('fact-habits')).toHaveText(`${facts.habits.done} de ${facts.habits.due} hábitos previstos`);
        if (facts.tasks) await expect(evidence.getByTestId('fact-tasks')).toContainText(`${facts.tasks.open} ${facts.tasks.open === 1 ? 'tarefa' : 'tarefas'} em aberto`);
        if (facts.focus) await expect(evidence.getByTestId('fact-focus')).toContainText(`${facts.focus.sessions} ${facts.focus.sessions === 1 ? 'sessão' : 'sessões'} de foco`);
        if (facts.streak_days != null) await expect(evidence.getByTestId('fact-streak')).toContainText(`${facts.streak_days} ${facts.streak_days === 1 ? 'dia' : 'dias'} de sequência`);
        await shot(page, 'ia-' + names[index]);
      }
      const openSearch = async () => {
        await expect(page.getByRole('dialog')).toHaveCount(0);
        if (width === 390) await page.getByRole('button', { name: 'Buscar na Praxis' }).click();
        else await page.keyboard.press('Control+k');
        const search = page.getByRole('dialog', { name: 'Busca global' });
        await search.getByRole('combobox').fill('leitura');
        await expect(search.getByRole('option')).toHaveCount(4);
        return search;
      };
      let search = await openSearch();
      await shot(page, 'busca');
      await search.getByRole('option', { name: new RegExp(task) }).click();
      await expect(page.getByRole('dialog').getByLabel('Título da tarefa')).toHaveValue(task);
      // A busca global ainda está saindo da tela por alguns ms; o Escape tem de ir para o painel aberto.
      await expect(page.getByRole('dialog', { name: 'Busca global' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.goto('/praxis-ia');
      await expect(page.getByRole('heading', { name: 'PraxIA', exact: true })).toBeVisible();
      search = await openSearch();
      await search.getByRole('option', { name: new RegExp(habit) }).click();
      await expect(page.getByRole('dialog').getByPlaceholder('Ex.: Beber água')).toHaveValue(habit);
      // A busca global ainda está saindo da tela por alguns ms; o Escape tem de ir para o painel aberto.
      await expect(page.getByRole('dialog', { name: 'Busca global' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      search = await openSearch();
      await search.getByRole('option', { name: new RegExp(project, 'i') }).click();
      await expect(page.getByRole('dialog').getByRole('heading', { name: project })).toBeVisible();
      // A busca global ainda está saindo da tela por alguns ms; o Escape tem de ir para o painel aberto.
      await expect(page.getByRole('dialog', { name: 'Busca global' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      search = await openSearch();
      await search.getByRole('option', { name: new RegExp(idea) }).click();
      await expect(page.getByRole('heading', { name: 'Ideia selecionada' })).toBeVisible();
      await expect(page.getByText(idea, { exact: true }).first()).toBeVisible();
    });

    test('quadro conserva a lente e permite mover e concluir pelo detalhe', async ({ page }) => {
      await signedIn(page);
      const row = await post(page.request, 'tasks', { title: width === 390 ? 'Conferir a agenda' : 'Revisar o cronograma', date: today, recurrence: 'daily' });
      await page.goto('/tarefas');
      await page.getByRole('button', { name: 'Planejar' }).click();
      await page.getByRole('button', { name: 'Quadro', exact: true }).click();
      await page.goto('/praxis-ia');
      await page.goto('/tarefas');
      await expect(page.getByRole('button', { name: 'Quadro', exact: true })).toHaveAttribute('aria-pressed', 'true');

      const columns = ['A fazer', 'Em andamento', 'Feito'];
      if (width === 390) {
        for (const [i, name] of columns.entries()) {
          const button = page.getByRole('navigation', { name: 'Colunas do quadro' }).getByRole('button', { name: new RegExp('^' + name) });
          await button.click();
          await expect(button).toHaveAttribute('aria-current', 'true');
          await shot(page, 'quadro-' + ['a-fazer', 'em-andamento', 'feito'][i]);
        }
        await page.getByRole('navigation', { name: 'Colunas do quadro' }).getByRole('button', { name: /^A fazer/ }).click();
      } else {
        await expect(page.getByRole('region', { name: 'Feito', exact: true }).getByText('Enviar o resumo')).toBeVisible();
        await shot(page, 'quadro');
      }
      await page.getByRole('button', { name: 'Editar ' + row.title }).click();
      const panel = page.getByRole('dialog', { name: 'Detalhes da tarefa' });
      const move = panel.getByRole('combobox', { name: 'Mover tarefa para' });
      await move.selectOption({ label: 'Em andamento' });
      await expect.poll(async () => (await get(page.request, 'tasks/' + row.id)).status).toBe('in_progress');
      const before = await get(page.request, 'gamification');
      await move.selectOption({ label: 'Feito' });
      await expect.poll(async () => (await get(page.request, 'tasks/' + row.id)).status).toBe('completed');
      expect((await get(page.request, 'gamification')).xp_total).toBeGreaterThan(before.xp_total);
      const rows = await get(page.request, 'tasks?limit=200&status=pending');
      expect(rows.filter(t => t.recurrence_parent_id === row.id)).toHaveLength(1);
    });

    test('aviso de duplicado deixa usar o hábito ou criar outra tarefa', async ({ page }) => {
      await signedIn(page);
      await page.goto('/habitos');
      await page.getByRole('button', { name: 'Novo hábito' }).first().click();
      const form = page.getByRole('dialog', { name: 'Novo hábito' });
      await form.getByPlaceholder('Ex.: Beber água').fill(' LEITURA   DIARIA ');
      await form.locator('button[type=submit]').click();
      const duplicate = page.getByRole('dialog', { name: /Já existe/ });
      await expect(duplicate).toContainText(habit);
      await shot(page, 'duplicado-habito');
      await duplicate.getByRole('button', { name: 'Usar o existente' }).click();
      await expect(page.getByRole('dialog', { name: 'Editar hábito' }).getByPlaceholder('Ex.: Beber água')).toHaveValue(habit);
      const habits = await get(page.request, 'habits');
      expect(habits.filter(h => h.title === habit)).toHaveLength(1);
      await page.goto('/tarefas?lens=board');
      await page.getByRole('button', { name: 'Tarefa', exact: true }).click();
      const taskForm = page.getByRole('dialog', { name: 'Nova Tarefa' });
      await taskForm.getByPlaceholder('Título da tarefa').fill('Separar as ANOTACOES');
      await taskForm.locator('button[type=submit]').click();
      await expect(duplicate).toContainText('Separar as anotações');
      await shot(page, 'duplicado-tarefa');
      const created = page.waitForResponse(r => r.url().endsWith('/api/tasks') && r.request().method() === 'POST' && r.status() === 201);
      await duplicate.getByRole('button', { name: 'Criar mesmo assim' }).click();
      expect((await created).request().postDataJSON().allow_duplicate).toBe(true);
      await expect(duplicate).toHaveCount(0);
    });
  });
}

test('resposta sem registros ainda mostra período e não inventa contagens', async ({ page }) => {
  await signedIn(page);
  await page.route('**/api/praxia/chat', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      reply: 'Ainda não tenho dado de foco nesta semana.',
      route: 'local',
      actions: [],
      usage: { used_today: 0, limit_today: null, resets_at: `${today}T03:00:00.000Z` },
      facts: { week_start: today, through: today, focus: null },
    }),
  }));
  await page.goto('/praxis-ia');
  await page.getByRole('button', { name: 'Como foi meu foco?' }).click();
  await expect(page.getByTestId('praxia-msg-user').last()).toHaveText('Como foi meu foco?');
  await expect(page.getByTestId('praxia-reply-text').last()).toHaveText('Ainda não tenho dado de foco nesta semana.');
  const evidence = page.getByTestId('praxia-evidence');
  await expect(evidence.getByTestId('praxia-period')).toContainText(`${today.slice(8, 10)}/${today.slice(5, 7)}`);
  await expect(evidence).toContainText('Sem registros para esta resposta');
  await expect(evidence.getByTestId('fact-focus')).toHaveCount(0);
});

test('sessão perdida ao mover para Feito guarda a intenção sem concluir sozinha', async ({ page, context }) => {
  await signedIn(page);
  const row = await post(page.request, 'tasks', { title: 'Retomar a revisão', date: today });
  await page.goto('/tarefas?lens=board');
  await page.getByRole('button', { name: 'Editar ' + row.title }).click();
  const move = page.getByRole('combobox', { name: 'Mover tarefa para' });
  await expect(move).toBeVisible();
  await context.clearCookies();
  await move.selectOption({ label: 'Feito' });
  await expect(page.getByTestId('session-lost-notice')).toContainText(row.title);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: /Entrar/i }).click();
  const prompt = page.getByTestId('pending-intent-prompt');
  await expect(prompt).toContainText(row.title);
  expect((await get(page.request, 'tasks/' + row.id)).status).toBe('pending');
  await prompt.getByRole('button', { name: 'Concluir agora' }).click();
  await expect.poll(async () => (await get(page.request, 'tasks/' + row.id)).status).toBe('completed');
});

test('a segunda conta abre sem dados da primeira na busca e na PraxIA', async ({ page }) => {
  await post(page.request, 'auth/login', { username: process.env.PRAXIS_E2E_USER2, password: process.env.PRAXIS_E2E_PASSWORD2 });
  expect((await get(page.request, 'search?q=leitura')).results).toEqual([]);
  const empty = await post(page.request, 'praxia/ask', { question_id: 'foco' });
  expect(empty.answer_lines).toEqual(['Ainda não tenho dado de foco nesta semana.']);
});
