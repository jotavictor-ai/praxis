// @ts-check
import { mkdir } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { F5_CHAT_ERRORS, F5_USAGE, makeChatResponses, stubF5 } from './f5-stubs.js';
import { verificarContrasteAA } from './contraste.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

const PRINTS_DIR = '.agent-context/prints';

async function preparePage(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth, `${label}: scrollWidth === clientWidth`).toBe(metrics.clientWidth);
}

async function assertTouchTargets(page, label) {
  const small = await page.evaluate(() => {
    const els = [...document.querySelectorAll('main button, main a[href]')];
    return els
      .map((el) => ({ el, rect: el.getBoundingClientRect(), style: getComputedStyle(el) }))
      .filter(({ style, rect }) => (
        style.display !== 'none'
        && style.visibility === 'visible'
        && rect.width > 0
        && rect.height > 0
      ))
      .filter(({ rect }) => rect.width < 43.5 || rect.height < 43.5)
      .map(({ el, rect }) => `${el.tagName} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 32)}" (${Math.round(rect.width)}x${Math.round(rect.height)})`);
  });
  expect(small, `${label}: alvos de toque >= 44px`).toEqual([]);
}

async function assertZeroTravessao(page, label) {
  const bad = await page.evaluate(() => {
    const text = document.querySelector('main')?.innerText || '';
    const match = text.match(/.{0,20}[\u2014\u2013].{0,20}/);
    return match ? match[0] : null;
  });
  expect(bad, `${label}: sem travessão`).toBeNull();
}

for (const vp of [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
]) {
  test(`conversa completa em /praxis-ia (${vp.name}px): local, pensando, done, pending 2 toques, cancelar, expirado, blocked, failed e limite`, async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await preparePage(page, vp.width, vp.height);

    let releaseThinking = null;
    const responses = makeChatResponses(F5_USAGE.default);

    const { calls } = await stubF5(page, {
      legacyOwner: true,
      usage: F5_USAGE.default,
      chatHandler: async (entry) => {
        if (entry.body?.confirm) {
          const { action_id: actionId, decision } = entry.body.confirm;
          if (decision === 'cancel') return { status: 200, body: responses.confirmCanceled };
          if (actionId === 'act_stub_concluir_01') return { status: 200, body: responses.confirmDone };
          return F5_CHAT_ERRORS.action_not_found;
        }
        const msg = String(entry.body?.message || '');
        if (msg === 'O que tenho hoje?') return { status: 200, body: responses.localHoje };
        if (msg.includes('Filtro de papel')) {
          return { status: 200, body: responses.actionFailed };
        }
        if (msg.includes('café especial')) {
          await new Promise((resolve) => { releaseThinking = resolve; });
          return { status: 200, body: responses.chatDone };
        }
        if (msg.includes('Conclui a tarefa')) {
          return { status: 200, body: responses.chatPending('act_stub_concluir_01') };
        }
        if (msg.includes('Cancela depois')) {
          return { status: 200, body: responses.chatPending('act_stub_cancelar_02') };
        }
        if (msg.includes('Ação vencida')) {
          return { status: 200, body: responses.chatPendingExpired('act_stub_expirada_01') };
        }
        if (msg.includes('Dispara campanha')) {
          return { status: 200, body: responses.planWithBlocked };
        }
        if (msg.includes('Testar limite')) {
          return { status: 200, body: responses.limitWithLink };
        }
        return { status: 200, body: responses.localSemana };
      },
    });

    await page.goto('/praxis-ia');
    await expect(page.getByRole('heading', { name: 'Praxis IA', level: 1 })).toBeVisible();
    await expect(page.getByTestId('praxia-usage-counter')).toHaveText('2 de 10 conversas hoje');
    await expect(page.getByRole('link', { name: 'Conexões' })).toHaveAttribute('href', '/conexoes');
    await expect(page.getByRole('link', { name: 'Captura por voz' })).toHaveAttribute('href', '/captura');

    // As 4 perguntas prontas e os atalhos estão acessíveis
    const shortcuts = page.locator('[data-tour="praxia-perguntas"]');
    for (const label of [
      'O que tenho hoje?',
      'Como foi minha semana?',
      'O que estou adiando?',
      'Anota uma tarefa',
      'Qual hábito priorizar hoje?',
      'Como está meu foco?',
    ]) {
      await expect(shortcuts.getByRole('button', { name: label, exact: true })).toBeVisible();
    }

    await assertNoHorizontalOverflow(page, `praxia vazio ${vp.name}px`);
    await assertTouchTargets(page, `praxia vazio ${vp.name}px`);
    await assertZeroTravessao(page, `praxia vazio ${vp.name}px`);

    // Captura estado vazio e garante que o campo fixo nunca cobre os atalhos
    const shortcutsBox = await shortcuts.boundingBox();
    const composerBox = await page.getByTestId('praxia-composer').boundingBox();
    expect(
      (shortcutsBox?.y ?? 0) + (shortcutsBox?.height ?? 0),
      `atalhos não ficam cobertos pelo campo fixo (${vp.name}px)`,
    ).toBeLessThanOrEqual((composerBox?.y ?? 0) + 1);

    await mkdir(PRINTS_DIR, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: `${PRINTS_DIR}/praxia-chat-vazio-${vp.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });

    // Atalho "Anota uma tarefa" preenche o campo sem enviar prematuramente
    await shortcuts.getByRole('button', { name: 'Anota uma tarefa', exact: true }).click();
    const input = page.locator('#praxia-chat-input');
    await expect(input).toHaveValue('Anota uma tarefa: ');
    expect(calls.filter((c) => c.key === 'praxiaChat')).toHaveLength(0);
    await input.fill('');

    // 1. Local instantâneo via atalho
    await shortcuts.getByRole('button', { name: 'O que tenho hoje?', exact: true }).click();
    await expect(page.getByText(responses.localHoje.reply, { exact: true })).toBeVisible();
    await expect(page.getByTestId('praxia-evidence')).toBeVisible();
    await expect(page.getByTestId('fact-habits')).toContainText('2 de 4 hábitos previstos');

    // 2. Conversa com indicador "praxIA pensando" (três pontos roxos) + done com link
    await input.fill('Anota comprar café especial');
    await input.press('Enter');

    const thinking = page.getByTestId('praxia-thinking');
    await expect(thinking).toBeVisible();
    await expect(thinking).toContainText('praxIA pensando');
    await expect(thinking.getByTestId('praxia-thinking-dots').locator('span')).toHaveCount(3);

    releaseThinking?.();
    await expect(thinking).toHaveCount(0);

    const doneCard = page.getByTestId('praxia-action-done').first();
    await expect(doneCard).toBeVisible();
    await expect(doneCard).toContainText('Tarefa criada');
    await expect(doneCard).toContainText('Comprar café especial');
    await expect(doneCard.getByRole('link', { name: 'Ver' })).toHaveAttribute('href', '/tarefas');
    await expect(page.getByTestId('praxia-usage-counter')).toHaveText('3 de 10 conversas hoje');

    // 3. Pending -> confirmação em 2 toques manda exatamente { confirm: { action_id, decision: 'confirm' } }
    await input.fill('Conclui a tarefa Enviar proposta comercial');
    await input.press('Enter');

    const pendingCard = page.locator('[data-action-id="act_stub_concluir_01"]');
    await expect(pendingCard).toBeVisible();
    await expect(pendingCard).toContainText('Concluir a tarefa "Enviar proposta comercial"');
    await expect(pendingCard.getByTestId('praxia-action-countdown')).toBeVisible();
    await verificarContrasteAA(pendingCard.getByRole('button', { name: 'Confirmar' }), 4.5);

    // Garante que a rolagem automática deixou o cartão pendente 100% visível acima do campo fixo
    await expect.poll(async () => {
      const pBox = await pendingCard.boundingBox();
      const cBox = await page.getByTestId('praxia-composer').boundingBox();
      if (!pBox || !cBox) return 999;
      return (pBox.y + pBox.height) - cBox.y;
    }).toBeLessThanOrEqual(2);

    // Captura viewport com o cartão pendente ativo (Confirmar dourado + contagem)
    await page.screenshot({
      path: `${PRINTS_DIR}/praxia-chat-pending-${vp.name}.png`,
      fullPage: false,
      animations: 'disabled',
    });

    await pendingCard.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByText(responses.confirmDone.reply, { exact: true })).toBeVisible();
    const confirmCall = calls.find((c) => c.key === 'praxiaChat' && c.body?.confirm?.decision === 'confirm');
    expect(confirmCall?.body).toEqual({
      confirm: { action_id: 'act_stub_concluir_01', decision: 'confirm' },
    });
    expect(pendingCard.getByRole('button', { name: 'Confirmar' })).toHaveCount(0);
    await expect(pendingCard).toContainText('Confirmada');

    // 4. Cancelar ação pendente
    await input.fill('Cancela depois');
    await input.press('Enter');
    const cancelPending = page.locator('[data-action-id="act_stub_cancelar_02"]');
    await expect(cancelPending).toBeVisible();
    await cancelPending.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.getByTestId('praxia-action-canceled')).toBeVisible();
    const cancelCall = calls.find((c) => c.key === 'praxiaChat' && c.body?.confirm?.decision === 'cancel');
    expect(cancelCall?.body).toEqual({
      confirm: { action_id: 'act_stub_cancelar_02', decision: 'cancel' },
    });

    // 5. Ação pendente expirada desabilita Confirmar e Cancelar
    await input.fill('Ação vencida');
    await input.press('Enter');
    const expiredCard = page.locator('[data-action-id="act_stub_expirada_01"]');
    await expect(expiredCard).toBeVisible();
    await expect(expiredCard.getByTestId('praxia-action-expired')).toHaveText('Expirada');
    await expect(expiredCard.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
    await expect(expiredCard.getByRole('button', { name: 'Cancelar' })).toBeDisabled();

    // 6. Blocked com link interno + Failed + Limit com hora que zera e "Ver planos"
    await input.fill('Dispara campanha de WhatsApp');
    await input.press('Enter');
    const blockedCard = page.getByTestId('praxia-action-blocked');
    await expect(blockedCard).toBeVisible();
    await expect(blockedCard.getByRole('link', { name: 'Abrir no app' })).toHaveAttribute('href', '/crm');

    await input.fill('Adiciona Filtro de papel');
    await input.press('Enter');
    const failedCard = page.getByTestId('praxia-action-failed');
    await expect(failedCard).toBeVisible();
    await expect(failedCard.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();

    await input.fill('Testar limite');
    await input.press('Enter');
    const limitCard = page.getByTestId('praxia-limit-card');
    await expect(limitCard).toBeVisible();
    await expect(limitCard.getByTestId('praxia-limit-reset')).toContainText('00:00');
    await expect(limitCard.getByRole('link', { name: 'Ver planos' })).toHaveAttribute('href', '/assinatura');

    // Confere envio de histórico limitado a 8 falas
    const lastNormalCall = [...calls].reverse().find((c) => c.key === 'praxiaChat' && c.body?.message);
    expect(lastNormalCall?.body?.history?.length).toBeLessThanOrEqual(8);

    await assertNoHorizontalOverflow(page, `praxia cartoes ${vp.name}px`);
    await assertTouchTargets(page, `praxia cartoes ${vp.name}px`);
    await assertZeroTravessao(page, `praxia cartoes ${vp.name}px`);

    await page.screenshot({
      path: `${PRINTS_DIR}/praxia-chat-cartoes-${vp.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });

    // Checa também largura 360px sem rolagem lateral
    if (vp.name === '390') {
      await page.setViewportSize({ width: 360, height: 780 });
      await assertNoHorizontalOverflow(page, 'praxia cartoes 360px');
    }

    expect(consoleErrors, `sem erros de console (${vp.name}px)`).toEqual([]);
    expect(pageErrors, `sem pageerrors (${vp.name}px)`).toEqual([]);
  });
}

test('erros 400, 404 e 503 exibem texto humano sem jargão e limite sem link omite "Ver planos"', async ({ page }) => {
  await preparePage(page, 390, 844);
  const responses = makeChatResponses(F5_USAGE.default);

  await stubF5(page, {
    legacyOwner: true,
    usage: F5_USAGE.unlimited,
    chatHandler: async (entry) => {
      if (entry.body?.confirm?.action_id === 'act_gone') {
        return F5_CHAT_ERRORS.action_not_found;
      }
      const text = String(entry.body?.message || '');
      if (text === 'erro 400') return F5_CHAT_ERRORS.invalid_message;
      if (text === 'erro 503') return F5_CHAT_ERRORS.ai_unavailable;
      if (text === 'pedir 404') return { status: 200, body: responses.chatPending('act_gone') };
      if (text === 'limite sem link') return { status: 200, body: responses.limitWithoutLink };
      return { status: 200, body: responses.localHoje };
    },
  });

  await page.goto('/praxis-ia');
  await expect(page.getByTestId('praxia-usage-counter')).toHaveCount(0);

  const input = page.locator('#praxia-chat-input');

  await input.fill('erro 400');
  await input.press('Enter');
  await expect(page.getByText('Não consegui entender essa mensagem. Escreva um pedido curto de até 1000 caracteres.')).toBeVisible();

  await input.fill('erro 503');
  await input.press('Enter');
  await expect(page.getByText('A conversa inteligente está indisponível agora. Os atalhos rápidos continuam funcionando.')).toBeVisible();

  await input.fill('pedir 404');
  await input.press('Enter');
  const pendingGone = page.locator('[data-action-id="act_gone"]');
  await pendingGone.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Essa confirmação expirou ou já foi usada. Peça de novo se ainda precisar.')).toBeVisible();
  await expect(pendingGone).toContainText('Expirada');

  await input.fill('limite sem link');
  await input.press('Enter');
  const limitCard = page.getByTestId('praxia-limit-card');
  await expect(limitCard).toBeVisible();
  await expect(limitCard.getByRole('link', { name: 'Ver planos' })).toHaveCount(0);

  await assertZeroTravessao(page, 'praxia erros 390px');
});

test('FROZEN 8.3 e 8.2: reply com imagem, HTML e link malicioso aparece literal e gera 0 pedidos fora da origem', async ({ page }) => {
  await preparePage(page, 390, 844);
  const responses = makeChatResponses(F5_USAGE.default);
  const baseOrigin = new URL(BASE).origin;
  const offOriginRequests = [];

  page.on('request', (req) => {
    const reqUrl = req.url();
    if (!reqUrl.startsWith(baseOrigin) && !reqUrl.startsWith('data:') && !reqUrl.startsWith('blob:')) {
      // Ignora fontes do Google Fonts já declaradas em index.html; qualquer evil.example ou domínio injetado falha!
      if (!/^https:\/\/fonts\.(googleapis|gstatic)\.com\//i.test(reqUrl)) {
        offOriginRequests.push(reqUrl);
      }
    }
  });

  await stubF5(page, {
    legacyOwner: true,
    usage: F5_USAGE.default,
    chatHandler: async () => ({ status: 200, body: responses.xssPayload }),
  });

  await page.goto('/praxis-ia');
  const input = page.locator('#praxia-chat-input');
  await input.fill('Mostra minhas notas');
  await input.press('Enter');

  const replyEl = page.getByTestId('praxia-reply-text').first();
  await expect(replyEl).toBeVisible();
  await expect(replyEl).toHaveText(responses.xssPayload.reply);

  // Nenhuma imagem, link ou script nasceu do reply; o link `//evil.example/redirect` do action também foi bloqueado.
  await expect(page.getByTestId('praxia-thread').locator('img')).toHaveCount(0);
  await expect(replyEl.locator('a')).toHaveCount(0);
  await expect(page.locator('a[href*="evil.example"], a[href*="javascript:"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwn)).toBeUndefined();
  expect(offOriginRequests, '0 pedidos fora da origem').toEqual([]);
});
