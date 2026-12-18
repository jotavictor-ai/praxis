// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { stubF23 } from './f23-stubs.js';
import { F5_USAGE, makeChatResponses, stubF5 } from './f5-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

// FROZEN seção 7.5: termos proibidos (case-insensitive, palavra inteira).
// Exceção documentada: nomes próprios de produtos de terceiros (ChatGPT, Claude, Gemini, Google).
const FORBIDDEN_TERMS_RE = /\b(mcp|api|token|endpoint|webhook|preset|firebase|asaas|json|oauth|402|entitlement)\b/gi;

async function assertNoTechnicalTerms(page, surfaceLabel) {
  const text = await page.evaluate(() => document.body.innerText || '');
  const matches = [...text.matchAll(FORBIDDEN_TERMS_RE)].map((m) => {
    const start = Math.max(0, (m.index ?? 0) - 24);
    const end = Math.min(text.length, (m.index ?? 0) + m[0].length + 24);
    return `"${m[0]}" em "...${text.slice(start, end).replace(/\s+/g, ' ')}..."`;
  });
  expect(matches, `sem termo técnico visível em ${surfaceLabel}`).toEqual([]);
}

for (const vp of [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
]) {
  test(`varredura de termos técnicos em Login, Onboarding (5 etapas), Configurações, Assinatura e 402 (${vp.name}px)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });

    // 1. Login (/entrar) com entrada externa (Google/e-mail) ligada
    await stubF23(page, {
      overrides: {
        config: {
          status: 200,
          body: {
            webAuthEnabled: true,
            loginAvailable: true,
            publicDemo: true,
            accessRequests: true,
            signupMode: 'invite',
            termsVersion: '2026-12-15-rascunho',
            firebase: { apiKey: 'fake', authDomain: 'demo.invalid', projectId: 'demo' },
          },
        },
        me: { status: 401, body: { error: 'Sessão encerrada', code: 'auth_required' } },
      },
    });
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
    await assertNoTechnicalTerms(page, `Login padrão (${vp.name})`);
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();
    await assertNoTechnicalTerms(page, `Login e-mail (${vp.name})`);

    // 2. Onboarding: todas as 5 etapas
    await page.unroute('**/api/**');
    await stubF23(page, {
      billingState: 'free_billing',
      enforced: true,
      onboardingStatus: 'pending',
    });
    await page.goto('/');
    const dialog = page.getByTestId('onboarding-gate');
    await expect(dialog).toBeVisible();
    await assertNoTechnicalTerms(page, `Onboarding etapa 1 (${vp.name})`);

    await dialog.getByRole('button', { name: 'Começar' }).click();
    await expect(dialog.getByTestId('onboarding-step-2')).toBeVisible();
    await assertNoTechnicalTerms(page, `Onboarding etapa 2 (${vp.name})`);

    await dialog.locator('[data-goal-id="dinheiro"]').click();
    await dialog.getByRole('button', { name: 'Continuar' }).click();
    await expect(dialog.getByTestId('onboarding-step-3')).toBeVisible();
    await assertNoTechnicalTerms(page, `Onboarding etapa 3 (${vp.name})`);

    await dialog.getByRole('button', { name: 'Continuar' }).click();
    await expect(dialog.getByTestId('onboarding-step-4')).toBeVisible();
    await assertNoTechnicalTerms(page, `Onboarding etapa 4 entrada (${vp.name})`);

    await dialog.getByLabel('O que você quer fazer hoje?').fill('Organizar semana');
    await dialog.getByRole('button', { name: 'Criar para hoje' }).click();
    await dialog.getByTestId('onboarding-created-items').getByRole('button').first().click();
    await expect(dialog.getByTestId('onboarding-xp-reward')).toBeVisible();
    await assertNoTechnicalTerms(page, `Onboarding etapa 4 XP (${vp.name})`);

    await dialog.getByRole('button', { name: 'Continuar' }).click();
    await expect(dialog.getByTestId('onboarding-step-5')).toBeVisible();
    await assertNoTechnicalTerms(page, `Onboarding etapa 5 (${vp.name})`);

    await dialog.getByRole('button', { name: 'Abrir minha Praxis' }).click();
    await expect(dialog).toHaveCount(0);

    // 3. Configurações (incluindo Conexões de IA, Conta e Assinatura)
    await page.unroute('**/api/**');
    await page.evaluate((id) => {
      localStorage.setItem('praxis:last-seen-release', id);
      localStorage.setItem('praxis:pwa-install-dismissed', '1');
    }, latestRelease.id);
    await stubF23(page, {
      billingState: 'free_billing',
      enforced: true,
      onboardingStatus: 'done',
      mcpEnabled: true,
    });
    await page.goto('/configuracoes');
    await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
    await expect(page.locator('#settings-assinatura')).toBeVisible();
    await expect(page.locator('#settings-conexoes-ia')).toBeVisible();
    await assertNoTechnicalTerms(page, `Configurações (${vp.name})`);

    // Modal de exclusão etapa 1 (exportar dados)
    await page.locator('#settings-conta').getByRole('button', { name: 'Excluir minha conta' }).click();
    await expect(page.getByTestId('delete-account-dialog')).toBeVisible();
    await assertNoTechnicalTerms(page, `Configurações exclusão etapa 1 (${vp.name})`);
    await page.getByRole('button', { name: 'Cancelar' }).click();

    // 4. Assinatura em todos os estados
    for (const billingState of ['beta', 'free_billing', 'awaiting_payment', 'active', 'past_due', 'read_only', 'canceled', 'interno']) {
      await page.unroute('**/api/**');
      await stubF23(page, { billingState, enforced: true });
      await page.goto('/assinatura');
      await expect(page.getByTestId('subscription-card')).toBeVisible();
      await assertNoTechnicalTerms(page, `Assinatura ${billingState} (${vp.name})`);
    }

    // 5. Rota direta com 402 plan_required (o CRM é só da conta do João desde a Fase C; usa Finanças completa)
    await page.unroute('**/api/**');
    await stubF23(page, {
      billingState: 'free_billing',
      enforced: true,
      plan402Routes: {
        '/api/finance': { entitlement: 'finance_full', required_plan: 'pro' },
      },
    });
    await page.goto('/financas');
    await expect(page.getByTestId('plan-required-card')).toBeVisible();
    await assertNoTechnicalTerms(page, `Rota 402 Finanças (${vp.name})`);

    // 6. PraxIA em conversa aberta (/praxis-ia)
    await page.unroute('**/api/**');
    const f5Responses = makeChatResponses(F5_USAGE.default);
    await stubF5(page, {
      legacyOwner: true,
      usage: F5_USAGE.default,
      chatHandler: async (entry) => {
        const msg = String(entry.body?.message || '');
        if (msg.includes('limite')) return { status: 200, body: f5Responses.limitWithLink };
        if (msg.includes('conclui')) return { status: 200, body: f5Responses.chatPending('act_termos_1') };
        return { status: 200, body: f5Responses.localHoje };
      },
    });
    await page.goto('/praxis-ia');
    await expect(page.getByRole('heading', { name: 'PraxIA', level: 1 })).toBeVisible();
    await assertNoTechnicalTerms(page, `PraxIA vazio (${vp.name})`);

    await page.locator('#praxia-chat-input').fill('conclui tarefa');
    await page.locator('#praxia-chat-input').press('Enter');
    await expect(page.getByTestId('praxia-action-pending')).toBeVisible();
    await assertNoTechnicalTerms(page, `PraxIA pending (${vp.name})`);

    await page.locator('#praxia-chat-input').fill('limite');
    await page.locator('#praxia-chat-input').press('Enter');
    await expect(page.getByTestId('praxia-limit-card')).toBeVisible();
    await assertNoTechnicalTerms(page, `PraxIA limite (${vp.name})`);

    // 7. Central de conexões (/conexoes) habilitada e com trava de plano
    await page.goto('/conexoes');
    await expect(page.getByRole('heading', { name: 'Conexões de IA', level: 1 })).toBeVisible();
    await assertNoTechnicalTerms(page, `Conexões titular (${vp.name})`);

    await page.unroute('**/api/**');
    await stubF5(page, {
      legacyOwner: false,
      mcpEnabled: false,
      enforced: true,
      plan: 'free',
    });
    await page.goto('/conexoes');
    await expect(page.getByTestId('conexoes-plan-gate')).toBeVisible();
    await assertNoTechnicalTerms(page, `Conexões sem direito Pro (${vp.name})`);
  });
}
