// Respostas exatas do contrato FROZEN (seções 6.1, 6.2, 6.3, 6.4, 6.5, 6.8 e 7.1) para testes E2E locais sem rede externa.
// Registra todos os pedidos recebidos (`calls`) com método, caminho e corpo para conferência nos specs.

export const ENTITLEMENTS_FREE = ['core', 'praxia_basic'];
export const ENTITLEMENTS_PRO = [
  ...ENTITLEMENTS_FREE,
  'praxia_plus',
  'voice',
  'mcp',
  'finance_full',
  'reviews_smart',
];
export const ENTITLEMENTS_BUSINESS = [
  ...ENTITLEMENTS_PRO,
  'crm',
  'content',
  'business',
  'governance',
];

export const TERMS_VERSION = '2026-12-15-rascunho';

export const F23_INVOICE_URL = 'https://sandbox.asaas.com/i/stub-001';
export const F23_BOLETO_URL = 'https://sandbox.asaas.com/b/pdf/stub-001';
export const F23_RECEIPT_URL = 'https://sandbox.asaas.com/comprovantes/h/stub-001';
export const F23_BOLETO_LINE = '00190000090114971860168524522114675860000029900';
export const F23_PIX_PAYLOAD = '00020101021226800014br.gov.bcb.pix2558pix.asaas.com/qr/v2/stub-0015204000053039865802BR5910PRAXIS APP6009FORTALEZA62070503***6304ABCD';
// PNG 1x1 válido em base64 (imagem real carregável no Chromium sem rede).
export const F23_PIX_QR_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const BASE_PLANS = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'Para organizar o dia a dia com calma.',
    entitlements: ENTITLEMENTS_FREE,
    highlights: [
      'Hoje, hábitos, tarefas, foco e metas',
      'Finanças manuais e lista de compras',
      'praxIA básica no dia a dia',
    ],
    prices: { monthly_cents: 0, yearly_cents: 0 },
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'Mais agilidade com voz, conexões e revisão inteligente.',
    entitlements: ENTITLEMENTS_PRO,
    highlights: [
      'Tudo do Free com praxIA ampliada',
      'Captura por voz e revisão inteligente',
      'Conexões com sua própria IA e finanças automáticas',
    ],
    prices: { monthly_cents: 2990, yearly_cents: 29900 },
  },
  {
    id: 'business',
    name: 'Business',
    tagline: 'Para quem toca clientes, projetos e conteúdo no mesmo lugar.',
    entitlements: ENTITLEMENTS_BUSINESS,
    highlights: [
      'Tudo do Pro com limite ampliado da praxIA',
      'Negócios, carteira de clientes e quadro de conteúdo',
      'Central de permissões dos agentes',
    ],
    prices: { monthly_cents: 4990, yearly_cents: 49900 },
  },
];

export function buildPlansResponse({ billingEnabled = false, pricesVisible = false } = {}) {
  return {
    plans: BASE_PLANS.map((plan) => ({
      ...plan,
      prices: pricesVisible ? { ...plan.prices } : null,
    })),
    prices_visible: Boolean(pricesVisible),
    billing_enabled: Boolean(billingEnabled),
  };
}

/**
 * Monta o estado completo de `access` + resposta de `GET /api/billing/subscription` (FROZEN 4.1 e 6.2)
 * para qualquer estado nomeado da seção 8.
 */
export function buildBillingState(stateName = 'beta', { enforced = false } = {}) {
  const paidUntilFuture = '2027-01-15T23:59:59.000Z';
  const nextDue = '2027-01-15';
  const overdueSince = '2026-12-12T00:00:00.000Z';
  const graceEnds = '2026-12-19T23:59:59.000Z';

  const makeAccess = (patch) => ({
    plan: 'free',
    effective_plan: 'free',
    status: 'active',
    enforced: Boolean(enforced),
    entitlements: enforced ? [...ENTITLEMENTS_FREE] : [...ENTITLEMENTS_BUSINESS],
    read_only: [],
    paid_until: null,
    trial_ends_at: null,
    overdue_since: null,
    grace_ends_at: null,
    pending_plan: null,
    cancel_at_period_end: false,
    reason: null,
    ...patch,
  });

  switch (stateName) {
    case 'interno': {
      const access = makeAccess({
        plan: 'interno',
        effective_plan: 'interno',
        status: 'active',
        entitlements: [...ENTITLEMENTS_BUSINESS],
        reason: 'legacy_owner',
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: null,
          next_due_date: null,
          invoice_url: null,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: true,
      };
    }

    case 'founder': {
      const access = makeAccess({
        plan: 'business',
        effective_plan: 'business',
        status: 'active',
        entitlements: [...ENTITLEMENTS_BUSINESS],
        read_only: [],
        paid_until: null,
        reason: 'founder',
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          is_founder: true,
          billing_enabled: true,
          cycle: null,
          next_due_date: null,
          invoice_url: null,
          pending_payment: null,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: false,
        is_founder: true,
      };
    }

    case 'beta': {
      const access = makeAccess({
        plan: 'free',
        effective_plan: 'free',
        status: 'active',
        entitlements: enforced ? [...ENTITLEMENTS_FREE] : [...ENTITLEMENTS_BUSINESS],
      });
      return {
        billing_enabled: false,
        prices_visible: false,
        subscription: {
          access,
          billing_enabled: false,
          cycle: null,
          next_due_date: null,
          invoice_url: null,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: false,
      };
    }

    case 'beta_prices': {
      const access = makeAccess({
        plan: 'free',
        effective_plan: 'free',
        status: 'active',
      });
      return {
        billing_enabled: false,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: false,
          cycle: null,
          next_due_date: null,
          invoice_url: null,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: false,
      };
    }

    case 'free_billing': {
      const access = makeAccess({
        plan: 'free',
        effective_plan: 'free',
        status: 'active',
        entitlements: enforced ? [...ENTITLEMENTS_FREE] : [...ENTITLEMENTS_BUSINESS],
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: null,
          next_due_date: null,
          invoice_url: null,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: false,
      };
    }

    case 'awaiting_payment': {
      const access = makeAccess({
        plan: 'free',
        effective_plan: 'free',
        status: 'active',
        entitlements: enforced ? [...ENTITLEMENTS_FREE] : [...ENTITLEMENTS_BUSINESS],
        pending_plan: 'pro',
        reason: 'awaiting_payment',
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: 'monthly',
          next_due_date: nextDue,
          invoice_url: F23_INVOICE_URL,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: false,
      };
    }

    case 'active': {
      const access = makeAccess({
        plan: 'pro',
        effective_plan: 'pro',
        status: 'active',
        entitlements: enforced ? [...ENTITLEMENTS_PRO] : [...ENTITLEMENTS_BUSINESS],
        paid_until: paidUntilFuture,
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: 'monthly',
          next_due_date: nextDue,
          invoice_url: F23_INVOICE_URL,
          can_cancel: true,
          can_change: true,
        },
        legacy_owner: false,
      };
    }

    case 'active_business': {
      const access = makeAccess({
        plan: 'business',
        effective_plan: 'business',
        status: 'active',
        entitlements: [...ENTITLEMENTS_BUSINESS],
        paid_until: paidUntilFuture,
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: 'yearly',
          next_due_date: nextDue,
          invoice_url: F23_INVOICE_URL,
          can_cancel: true,
          can_change: true,
        },
        legacy_owner: false,
      };
    }

    case 'past_due': {
      const access = makeAccess({
        plan: 'pro',
        effective_plan: 'pro',
        status: 'past_due',
        entitlements: enforced ? [...ENTITLEMENTS_PRO] : [...ENTITLEMENTS_BUSINESS],
        paid_until: overdueSince,
        overdue_since: overdueSince,
        grace_ends_at: graceEnds,
        reason: 'grace_period',
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: 'monthly',
          next_due_date: '2026-12-12',
          invoice_url: F23_INVOICE_URL,
          can_cancel: true,
          can_change: false,
        },
        legacy_owner: false,
      };
    }

    case 'read_only': {
      const access = makeAccess({
        plan: 'business',
        effective_plan: 'free',
        status: 'past_due',
        entitlements: enforced ? [...ENTITLEMENTS_FREE] : [...ENTITLEMENTS_BUSINESS],
        read_only: ['business', 'crm', 'content'],
        overdue_since: overdueSince,
        grace_ends_at: graceEnds,
        reason: 'grace_expired',
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: 'monthly',
          next_due_date: null,
          invoice_url: F23_INVOICE_URL,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: false,
      };
    }

    case 'canceled': {
      const access = makeAccess({
        plan: 'pro',
        effective_plan: 'pro',
        status: 'canceled',
        entitlements: enforced ? [...ENTITLEMENTS_PRO] : [...ENTITLEMENTS_BUSINESS],
        paid_until: paidUntilFuture,
        cancel_at_period_end: true,
        reason: 'canceled_in_period',
      });
      return {
        billing_enabled: true,
        prices_visible: true,
        subscription: {
          access,
          billing_enabled: true,
          cycle: 'monthly',
          next_due_date: null,
          invoice_url: F23_INVOICE_URL,
          can_cancel: false,
          can_change: false,
        },
        legacy_owner: false,
      };
    }

    default:
      throw new Error(`Estado de cobrança desconhecido: ${stateName}`);
  }
}

export function summaryAccessOf(access) {
  return {
    plan: access.plan,
    effective_plan: access.effective_plan,
    status: access.status,
    enforced: Boolean(access.enforced),
    entitlements: [...(access.entitlements || [])],
    read_only: [...(access.read_only || [])],
  };
}

const json = (route, status, body) => route.fulfill({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

/**
 * Instala stubs completos das Fases 2 e 3 no `page` do Playwright (sem API real, sem rede externa).
 * Devolve `{ calls, state }` para os specs inspecionarem pedidos recebidos ou alterarem respostas no meio.
 */
export async function stubF23(page, options = {}) {
  const {
    billingState = 'beta',
    enforced = false,
    pricesVisible,
    onboardingStatus = 'done',
    firstSteps = 'hidden',
    preferences = { modules: null, ai_mode: null, goals: [] },
    userPatch = {},
    mcpEnabled = false,
    payments = [],
    plan402Routes = {},
    overrides = {},
  } = options;

  const built = buildBillingState(billingState, { enforced });
  const isOwner = userPatch.legacy_owner ?? built.legacy_owner;
  const isFounder = userPatch.is_founder ?? Boolean(built.is_founder);
  const effectivePricesVisible = pricesVisible ?? built.prices_visible;

  const state = {
    plansResponse: buildPlansResponse({
      billingEnabled: built.billing_enabled,
      pricesVisible: effectivePricesVisible,
    }),
    subscriptionResponse: structuredClone(built.subscription),
    payments: structuredClone(payments),
    user: {
      id: isOwner ? 'stub-titular-0001' : 'stub-conta-f23-0001',
      username: isOwner ? 'jota' : 'maria',
      display_name: isOwner ? 'João Victor' : 'Maria Souza',
      legacy_owner: Boolean(isOwner),
      is_demo: false,
      is_founder: Boolean(isFounder),
      mcp_enabled: Boolean(mcpEnabled),
      access: summaryAccessOf(built.subscription.access),
      onboarding: {
        status: isOwner ? 'legacy' : onboardingStatus,
        first_steps: isOwner ? 'hidden' : firstSteps,
        preferences: {
          modules: preferences?.modules ?? null,
          ai_mode: preferences?.ai_mode ?? null,
          goals: Array.isArray(preferences?.goals) ? [...preferences.goals] : [],
        },
      },
      ...userPatch,
    },
    tasks: [],
    habits: [],
    habitLogs: [],
    xpTotal: 0,
    nextId: 100,
  };

  const calls = [];
  const record = (key, req) => {
    let body = null;
    try { body = req.postDataJSON(); } catch { body = req.postData() || null; }
    const entry = { key, method: req.method(), url: req.url(), body };
    calls.push(entry);
    return entry;
  };

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    const path = url.pathname;

    // 1. Overrides explícitos por chave
    const tryOverride = (key) => {
      const o = overrides[key];
      if (!o) return null;
      record(key, req);
      return json(route, o.status ?? 200, o.body ?? {});
    };

    // 2. Rotas de 402 plan_required simuladas (seção 5)
    for (const [prefix, cfg] of Object.entries(plan402Routes)) {
      if (path === prefix || path.startsWith(`${prefix}/`)) {
        record(`plan402:${prefix}`, req);
        const requiredPlan = cfg.required_plan || 'business';
        const entitlement = cfg.entitlement || 'business';
        const planLabel = requiredPlan === 'pro' ? 'Pro' : 'Business';
        return json(route, 402, {
          error: `Este recurso faz parte do plano ${planLabel}.`,
          code: 'plan_required',
          entitlement,
          required_plan: requiredPlan,
          ...(cfg.read_only ? { read_only: true } : {}),
        });
      }
    }

    // 3. Auth & Onboarding (FROZEN 6.8 e 7.1)
    if (path === '/api/auth/config') {
      const res = tryOverride('config');
      if (res) return res;
      record('config', req);
      return json(route, 200, {
        webAuthEnabled: true,
        loginAvailable: true,
        publicDemo: true,
        accessRequests: true,
        signupMode: 'invite',
        termsVersion: TERMS_VERSION,
        firebase: null,
      });
    }

    if (path === '/api/auth/me') {
      const res = tryOverride('me');
      if (res) return res;
      record('me', req);
      return json(route, 200, {
        user: state.user,
        auth: 'session',
        terms: {
          required_version: TERMS_VERSION,
          accepted_version: TERMS_VERSION,
          accepted_at: '2026-12-14T12:00:00.000Z',
          needs_acceptance: false,
        },
      });
    }

    if (path === '/api/auth/onboarding' && method === 'POST') {
      const res = tryOverride('onboarding');
      if (res) return res;
      const entry = record('onboarding', req);
      const action = entry.body?.action;
      if (action === 'save_preferences') {
        state.user.onboarding.preferences = {
          modules: entry.body?.modules ?? state.user.onboarding.preferences.modules,
          ai_mode: entry.body?.ai_mode ?? state.user.onboarding.preferences.ai_mode,
          goals: Array.isArray(entry.body?.goals) ? entry.body.goals : state.user.onboarding.preferences.goals,
        };
      } else if (action === 'complete' || action === 'skip') {
        state.user.onboarding.status = 'done';
        state.user.onboarding.first_steps = 'show';
      } else if (action === 'dismiss_first_steps') {
        state.user.onboarding.first_steps = 'hidden';
      }
      return json(route, 200, { onboarding: state.user.onboarding });
    }

    if (path === '/api/auth/identities') {
      record('identities', req);
      return json(route, 200, { identities: [], password_login: true });
    }

    // 4. Billing (FROZEN 6.1 a 6.5)
    if (path === '/api/billing/plans' && method === 'GET') {
      const res = tryOverride('billingPlans');
      if (res) return res;
      record('billingPlans', req);
      return json(route, 200, state.plansResponse);
    }

    if (path === '/api/billing/subscription' && method === 'GET') {
      const res = tryOverride('billingSubscription');
      if (res) return res;
      record('billingSubscription', req);
      return json(route, 200, state.subscriptionResponse);
    }

    if (path === '/api/billing/payments' && method === 'GET') {
      const res = tryOverride('billingPayments');
      if (res) return res;
      record('billingPayments', req);
      return json(route, 200, { payments: state.payments });
    }

    if (path === '/api/billing/checkout' && method === 'POST') {
      const res = tryOverride('billingCheckout');
      if (res) return res;
      const entry = record('billingCheckout', req);
      const planId = entry.body?.plan || 'pro';
      const cycle = entry.body?.cycle || 'monthly';
      const billingType = entry.body?.billing_type || 'PIX';
      const planObj = BASE_PLANS.find((p) => p.id === planId) || BASE_PLANS[1];
      const valueCents = cycle === 'yearly' ? planObj.prices.yearly_cents : planObj.prices.monthly_cents;
      const pendingPayment = {
        payment_id: 'pay_stub_001',
        billing_type: billingType,
        value_cents: valueCents,
        due_date: '2027-01-15',
        status: 'PENDING',
        invoice_url: F23_INVOICE_URL,
        pix: billingType === 'PIX'
          ? { encoded_image: F23_PIX_QR_BASE64, payload: F23_PIX_PAYLOAD, expiration_date: '2027-01-16' }
          : null,
        boleto: billingType === 'BOLETO'
          ? { identification_field: F23_BOLETO_LINE, bank_slip_url: F23_BOLETO_URL }
          : null,
      };
      state.subscriptionResponse.access.pending_plan = planId;
      state.subscriptionResponse.cycle = cycle;
      state.subscriptionResponse.invoice_url = F23_INVOICE_URL;
      state.subscriptionResponse.pending_payment = pendingPayment;
      return json(route, 200, {
        ...pendingPayment,
        subscription_status: 'awaiting_payment',
        idempotent: false,
      });
    }

    if (path === '/api/billing/change' && method === 'POST') {
      const res = tryOverride('billingChange');
      if (res) return res;
      const entry = record('billingChange', req);
      const targetPlan = entry.body?.plan || 'business';
      const currentPlan = state.subscriptionResponse.access.effective_plan;
      const rank = { free: 0, pro: 1, business: 2 };
      const isUpgrade = (rank[targetPlan] ?? 0) > (rank[currentPlan] ?? 0)
        || (targetPlan === currentPlan && entry.body?.cycle === 'yearly' && state.subscriptionResponse.cycle === 'monthly');
      state.subscriptionResponse.access.pending_plan = targetPlan;
      state.user.access = summaryAccessOf(state.subscriptionResponse.access);
      const upgradePayment = isUpgrade ? {
        payment_id: 'pay_upgrade_001',
        billing_type: entry.body?.billing_type || 'PIX',
        value_cents: 1500,
        due_date: '2027-01-15',
        status: 'PENDING',
        invoice_url: F23_INVOICE_URL,
        pix: { encoded_image: F23_PIX_QR_BASE64, payload: F23_PIX_PAYLOAD, expiration_date: '2027-01-16' },
        boleto: null,
      } : null;
      if (upgradePayment) {
        state.subscriptionResponse.pending_payment = upgradePayment;
      }
      return json(route, 200, {
        access: state.subscriptionResponse.access,
        scheduled: isUpgrade ? 'now_after_payment' : 'at_period_end',
        ...(upgradePayment || {}),
      });
    }

    if (path === '/api/billing/cancel' && method === 'POST') {
      const res = tryOverride('billingCancel');
      if (res) return res;
      record('billingCancel', req);
      state.subscriptionResponse.access.status = 'canceled';
      state.subscriptionResponse.access.cancel_at_period_end = true;
      state.subscriptionResponse.can_cancel = false;
      state.subscriptionResponse.can_change = false;
      state.user.access = summaryAccessOf(state.subscriptionResponse.access);
      return json(route, 200, {
        access: state.subscriptionResponse.access,
      });
    }

    // 5. Tarefas, hábitos e XP (para etapa 4 do onboarding e Hoje)
    if (path === '/api/tasks' && method === 'POST') {
      const entry = record('createTask', req);
      const created = {
        id: state.nextId++,
        ...entry.body,
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      state.tasks.push(created);
      return json(route, 201, created);
    }

    if (/^\/api\/tasks\/[^/]+$/.test(path) && (method === 'PUT' || method === 'PATCH')) {
      const entry = record('updateTask', req);
      const id = path.split('/').pop();
      const task = state.tasks.find((t) => String(t.id) === String(id)) || { id, title: 'Tarefa' };
      Object.assign(task, entry.body);
      const completed = entry.body?.status === 'completed';
      if (completed) state.xpTotal += 15;
      return json(route, 200, {
        ...task,
        xp_sync: completed
          ? { awarded: 15, leveled_up: false, level: 1, level_name: 'Começo', xp_total: state.xpTotal }
          : { awarded: 0, leveled_up: false, level: 1, level_name: 'Começo', xp_total: state.xpTotal },
      });
    }

    if (path === '/api/tasks' && method === 'GET') {
      return json(route, 200, state.tasks);
    }

    if (path === '/api/habits' && method === 'POST') {
      const entry = record('createHabit', req);
      const created = { id: state.nextId++, ...entry.body, status: 'active' };
      state.habits.push(created);
      return json(route, 201, created);
    }

    if (path === '/api/habits' && method === 'GET') {
      return json(route, 200, state.habits);
    }

    if (path === '/api/habit-logs' && method === 'POST') {
      const entry = record('createHabitLog', req);
      state.xpTotal += 15;
      const log = { id: state.nextId++, ...entry.body };
      state.habitLogs.push(log);
      return json(route, 201, {
        ...log,
        xp_sync: { awarded: 15, leveled_up: false, level: 1, level_name: 'Começo', xp_total: state.xpTotal },
      });
    }

    if (path === '/api/habit-logs' && method === 'GET') {
      return json(route, 200, state.habitLogs);
    }

    if (path === '/api/parse-voice') {
      record('parseVoice', req);
      return json(route, 500, { error: 'Não deveria chamar parse-voice no onboarding etapa 4' });
    }

    // 6. Rotas auxiliares do shell, Hoje e Configurações
    if (path === '/api/gamification') {
      return json(route, 200, {
        level: 1,
        level_name: 'Começo',
        xp_total: state.xpTotal,
        next_level_xp: 100,
        progress_pct: Math.min(100, state.xpTotal),
        achievements: [],
      });
    }
    if (path === '/api/insights/day-streak') {
      return json(route, 200, { current: 1, best: 1, milestones: [3, 7, 14, 30], next_milestone: 3, today_closed: false, today_left: 1 });
    }
    if (path === '/api/insights/year-map') {
      return json(route, 200, { today: '2026-12-15', days: [] });
    }
    if (path === '/api/insights/weekly') {
      return json(route, 200, { days: [], victories: { tasks_done: 0, habits_done: 0, focus_minutes: 0 } });
    }
    if (path === '/api/insights/avoidance') {
      return json(route, 200, { items: [], alerts: [] });
    }
    if (path === '/api/insights/correlation' || path === '/api/insights/best-hours') {
      return json(route, 200, { items: [] });
    }
    if (path === '/api/user/settings') {
      return json(route, 200, {
        full_name: state.user.display_name,
        email: 'maria@exemplo.com',
        pomodoro_focus: 25,
        pomodoro_break: 5,
        focus_weekly_goal_minutes: null,
      });
    }
    if (path === '/api/ops/backup-meta') {
      return json(route, 200, { last: null });
    }
    if (path === '/api/ops/governance') {
      return json(route, 200, {
        auth_posture: { agent_auth_mode: 'session_only', actor_check: 'full', human_approval_enforced: [] },
        unchecked_domains: [],
        actors: [],
        pending_approvals: [],
        recent_activity: [],
      });
    }
    if (path === '/api/oauth/connections') {
      return json(route, 200, {
        endpoint: 'https://onepraxis.app/conectar',
        connections: [],
      });
    }
    if (path === '/api/push/status') {
      return json(route, 200, { configured: false, subscribed: false, preferences: {} });
    }
    if (path === '/api/captures/pending-count') {
      return json(route, 200, { count: 0 });
    }
    if (path === '/api/calendar/today') {
      return json(route, 200, { events: [] });
    }
    if (path === '/api/focus/daily' || path === '/api/focus/stats') {
      return json(route, 200, { minutes: 0, sessions: 0, total_minutes: 0 });
    }
    if (path === '/api/finance/overview') {
      return json(route, 200, { safe_to_spend_cents: 0, free_balance_cents: 0, accounts: [], cards: [], bills_due_7d: [] });
    }
    if (path === '/api/crm/summary') {
      return json(route, 200, {
        overdue_count: 0,
        portfolio_count: 0,
        positivity: { percent: null, purchased: null, total: 0 },
        cooled_count: 0,
        at_stake_cents: 0,
        missing_months: [],
      });
    }
    if (path === '/api/content') {
      return json(route, 200, { cards: [], can_create: true });
    }
    if (path === '/api/business/overview') {
      return json(route, 200, {
        counts: { deals_portfolio: 0, deals_opportunities: 0, followups_overdue: 0 },
        portfolio: { clients: [], own: [] },
        opportunities: {},
      });
    }
    if (path === '/api/review/summary') {
      return json(route, 200, { period: 'week', counts: {} });
    }
    return json(route, 200, []);
  });

  return { calls, state };
}
