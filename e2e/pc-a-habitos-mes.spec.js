// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza' });

const PRINT_DIR = '.agent-context/prints';

async function enterApp(page) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const login = await page.request.post('/api/auth/login', {
    data: { password: process.env.PRAXIS_E2E_PASSWORD },
  });
  expect(login.ok()).toBe(true);
}

async function postJson(page, url, data) {
  const res = await page.request.post(url, { data });
  expect(res.ok(), `${url} -> ${res.status()}`).toBe(true);
  return res.json();
}

test('grade Mês destaca hoje, trava futuro, marca em 1 toque, abre escolha no 2º toque e suporta quantitativo', async ({ page }) => {
  await enterApp(page);

  const simple = await postJson(page, '/api/habits', { title: 'Meditar 10 minutos', category: 'saude' });
  const quant = await postJson(page, '/api/habits', {
    title: 'Beber água',
    target_value: 2,
    unit: 'L',
    category: 'saude',
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/habitos-tarefas');
  await expect(page.getByRole('heading', { name: 'Hábitos e tarefas', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'Mês', exact: true }).click();
  await expect(page.getByTestId('habit-month-view')).toBeVisible();
  await expect(page.getByTestId('habit-month-summary')).toContainText('Hoje');
  await expect(page.getByTestId('habit-month-summary')).toContainText('Semana');

  // Mobile 390: sem overflow lateral da página e bolinha de hoje realmente dentro da viewport ao abrir.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  // Correção 1: uma navegação só no celular (semanas); as setas do mês ficam no desktop.
  const navVisiveis = page.getByTestId('habit-month-grid').locator('button[aria-label$="anterior"]:visible, button[aria-label^="Próxim"]:visible');
  await expect(navVisiveis).toHaveCount(2);
  const simpleTodayMobile = page.locator(
    `[data-testid="habit-month-dot"][data-habit-id="${simple.id}"][data-today="true"]:visible`,
  ).first();
  await expect(simpleTodayMobile).toBeVisible();
  await expect(simpleTodayMobile).toHaveAttribute('aria-current', 'date');
  await expect(simpleTodayMobile).toHaveAttribute('data-state', 'open');
  await expect
    .poll(async () => {
      const scroller = page.getByTestId('habit-month-week-scroller');
      const slide = scroller.getByTestId('habit-month-week-slide').first();
      const [sBox, slideBox, dBox] = await Promise.all([
        scroller.boundingBox(),
        slide.boundingBox(),
        simpleTodayMobile.boundingBox(),
      ]);
      return Boolean(
        sBox && slideBox && dBox
        && Math.abs(slideBox.width - sBox.width) <= 2
        && dBox.x >= sBox.x
        && dBox.x + dBox.width <= sBox.x + sBox.width,
      );
    })
    .toBe(true);

  const scrollerGeom = await page.getByTestId('habit-month-week-scroller').evaluate((el) => {
    const todayBtn = el.querySelector('[data-today="true"]');
    const todaySlide = todayBtn?.closest('[data-testid="habit-month-week-slide"]');
    return {
      scrollLeft: Math.round(el.scrollLeft),
      clientWidth: Math.round(el.clientWidth),
      scrollWidth: Math.round(el.scrollWidth),
      todaySlideLeft: todaySlide ? Math.round(todaySlide.offsetLeft) : null,
      todaySlideIdx: todaySlide ? Number(todaySlide.getAttribute('data-week-index')) : null,
      slideWidths: [...el.children].map((c) => Math.round(c.getBoundingClientRect().width)),
    };
  });
  expect(
    Math.abs(scrollerGeom.scrollLeft - scrollerGeom.todaySlideLeft),
    `alinhamento do slide de hoje: ${JSON.stringify(scrollerGeom)}`,
  ).toBeLessThanOrEqual(2);

  mkdirSync(PRINT_DIR, { recursive: true });
  await page.screenshot({ path: `${PRINT_DIR}/pc-a-habitos-mes-390.png`, fullPage: true });

  // Muda para 1440px para conferir a grade mensal inteira e dias futuros travados.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId('habit-month-view')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  const simpleToday = page.locator(
    `[data-testid="habit-month-dot"][data-habit-id="${simple.id}"][data-today="true"]:visible`,
  ).first();
  await expect(simpleToday).toBeVisible();
  await expect(simpleToday).toHaveAttribute('aria-current', 'date');
  await expect(simpleToday.locator('span').first()).toHaveClass(/ring-primary/);

  // Dias futuros (quando hoje não é o último dia do mês) devem estar travados (disabled).
  const futureDots = page.locator(
    `[data-testid="habit-month-dot"][data-habit-id="${simple.id}"][data-future="true"]:visible`,
  );
  if ((await futureDots.count()) > 0) {
    await expect(futureDots.first()).toBeDisabled();
    await expect(futureDots.first()).toHaveAttribute('data-state', 'future');
  }

  // 1º toque: marca feito diretamente.
  await simpleToday.click();
  await expect(simpleToday).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('habit-month-summary')).toContainText('1/2');

  await page.screenshot({ path: `${PRINT_DIR}/pc-a-habitos-mes-1440.png`, fullPage: true });

  // 2º toque: abre a escolha (Desfazer / Não rolou).
  await simpleToday.click();
  const choiceDialog = page.getByRole('dialog');
  await expect(choiceDialog).toBeVisible();
  await expect(choiceDialog.getByRole('button', { name: 'Desfazer' })).toBeVisible();
  await expect(choiceDialog.getByRole('button', { name: 'Não rolou' })).toBeVisible();

  await choiceDialog.getByRole('button', { name: 'Não rolou' }).click();
  await expect(simpleToday).toHaveAttribute('data-state', 'skipped');

  // Novo toque e Desfazer volta ao estado aberto.
  await simpleToday.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Desfazer' }).click();
  await expect(simpleToday).toHaveAttribute('data-state', 'open');

  // Hábito quantitativo abre o registro de quantidade existente (QuantLogSheet).
  const quantToday = page.locator(
    `[data-testid="habit-month-dot"][data-habit-id="${quant.id}"][data-today="true"]:visible`,
  ).first();
  await quantToday.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Beber água');
  await page.keyboard.press('Escape');
});

test('criar hábito duplicado equivalente pela tela abre a escolha de duplicado', async ({ page }) => {
  await enterApp(page);
  await postJson(page, '/api/habits', { title: 'Alongamento matinal', category: 'saude' });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/habitos-tarefas?tab=habits');
  await page.getByRole('button', { name: 'Novo hábito' }).first().click();

  const titleInput = page.getByPlaceholder('Ex.: Beber água');
  await expect(titleInput).toBeVisible();
  // Mesmo nome normalizado (maiúsculas + espaços extras) deve acionar 409 duplicate_habit -> DuplicateChoice.
  await titleInput.fill('  ALONGAMENTO   matinal ');
  await page.getByRole('dialog').getByRole('button', { name: /Criar hábito|Salvar/i }).click();

  await expect(page.getByRole('button', { name: 'Usar o existente' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Criar mesmo assim' })).toBeVisible();
  await page.getByRole('button', { name: 'Usar o existente' }).click();
  await expect(page.getByRole('button', { name: 'Usar o existente' })).toHaveCount(0);
});
