// Respostas exatas do contrato FROZEN da Fase 5 (seções 2, 3, 5 e 8) para testes E2E locais sem rede externa.
// Registra todos os corpos recebidos (`calls`) para conferência rigorosa nos specs.

const inMinutes = (m) => new Date(Date.now() + m * 60_000).toISOString();
const secondsAgo = (s) => new Date(Date.now() - s * 1000).toISOString();
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();

export const F5_TERMS_VERSION = '2026-12-15-rascunho';
export const F5_RESETS_AT = '2026-12-16T03:00:00.000Z'; // 00:00 em America/Fortaleza

export const F5_ENTITLEMENTS_FREE = ['core', 'praxia_basic'];
export const F5_ENTITLEMENTS_PRO = [
  ...F5_ENTITLEMENTS_FREE,
  'praxia_plus',
  'voice',
  'mcp',
  'finance_full',
  'reviews_smart',
];
export const F5_ENTITLEMENTS_BUSINESS = [
  ...F5_ENTITLEMENTS_PRO,
  'crm',
  'content',
  'business',
  'governance',
];

/** Fábricas com as formas exatas da seção 2 (POST /api/praxia/chat) e seção 3 (GET /api/praxia/usage). */
export const F5_USAGE = {
  default: {
    used_today: 2,
    limit_today: 10,
    resets_at: F5_RESETS_AT,
    by_route: { chat: 2, plan: 0 },
  },
  nearLimit: {
    used_today: 9,
    limit_today: 10,
    resets_at: F5_RESETS_AT,
    by_route: { chat: 7, plan: 2 },
  },
  atLimit: {
    used_today: 10,
    limit_today: 10,
    resets_at: F5_RESETS_AT,
    by_route: { chat: 8, plan: 2 },
  },
  unlimited: {
    used_today: 4,
    limit_today: null,
    resets_at: F5_RESETS_AT,
    by_route: { chat: 3, plan: 1 },
  },
};

export const F5_CHAT_ERRORS = {
  invalid_message: {
    status: 400,
    body: {
      error: 'Escreva uma mensagem válida para continuar.',
      code: 'invalid_message',
    },
  },
  action_not_found: {
    status: 404,
    body: {
      error: 'Essa confirmação expirou ou já foi usada.',
      code: 'action_not_found',
    },
  },
  ai_unavailable: {
    status: 503,
    body: {
      error: 'A PraxIA está indisponível agora.',
      code: 'ai_unavailable',
    },
  },
};

export function makeChatResponses(usage = F5_USAGE.default) {
  const summaryUsage = {
    used_today: usage.used_today,
    limit_today: usage.limit_today,
    resets_at: usage.resets_at,
  };

  return {
    localHoje: {
      reply: 'Hoje você tem 3 tarefas abertas e 2 de 4 hábitos concluídos. Vale começar por Enviar proposta comercial.',
      route: 'local',
      actions: [],
      usage: summaryUsage,
      facts: {
        date: '2026-12-15',
        habits: { done: 2, due: 4 },
        tasks: { open: 3, postponed: 1, overdue: 0 },
        focus: { sessions: 1, minutes: 25 },
        streak_days: 5,
      },
    },
    localSemana: {
      reply: 'Nesta semana você fechou 9 de 12 hábitos previstos e registrou 95 minutos de foco.',
      route: 'local',
      actions: [],
      usage: summaryUsage,
      facts: {
        week_start: '2026-12-14',
        through: '2026-12-15',
        habits: { done: 9, due: 12 },
        tasks: { open: 3, postponed: 1, overdue: 1 },
        focus: { sessions: 3, minutes: 95 },
        streak_days: 5,
      },
    },
    chatDone: {
      reply: 'Anotei a tarefa na sua lista de hoje.',
      route: 'chat',
      actions: [
        {
          status: 'done',
          tool: 'praxis.tasks.create',
          label: 'Tarefa criada',
          summary: 'Comprar café especial',
          link: '/tarefas',
        },
      ],
      usage: { ...summaryUsage, used_today: summaryUsage.used_today + 1 },
    },
    chatPending: (actionId = 'act_stub_concluir_01', expiresAt = inMinutes(10)) => ({
      reply: 'Separei a conclusão dessa tarefa. Confirme abaixo para aplicar na sua conta.',
      route: 'chat',
      actions: [
        {
          status: 'pending',
          tool: 'praxis.tasks.set_status',
          label: 'Concluir tarefa',
          summary: 'Concluir a tarefa "Enviar proposta comercial"',
          action_id: actionId,
          expires_at: expiresAt,
        },
      ],
      usage: { ...summaryUsage, used_today: summaryUsage.used_today + 1 },
    }),
    chatPendingExpired: (actionId = 'act_stub_expirada_01') => ({
      reply: 'Essa confirmação vence em instantes.',
      route: 'chat',
      actions: [
        {
          status: 'pending',
          tool: 'praxis.tasks.set_status',
          label: 'Concluir tarefa',
          summary: 'Concluir a tarefa "Fechar balanço do mês"',
          action_id: actionId,
          expires_at: secondsAgo(5),
        },
      ],
      usage: { ...summaryUsage, used_today: summaryUsage.used_today + 1 },
    }),
    confirmDone: {
      reply: 'Pronto, marquei a tarefa como concluída.',
      route: 'confirm',
      actions: [
        {
          status: 'done',
          tool: 'praxis.tasks.set_status',
          label: 'Tarefa concluída',
          summary: 'Enviar proposta comercial',
          link: '/tarefas',
        },
      ],
      usage: summaryUsage,
    },
    confirmCanceled: {
      reply: 'Tudo certo, cancelei essa ação e nada foi alterado.',
      route: 'confirm',
      actions: [
        {
          status: 'canceled',
          tool: 'praxis.tasks.set_status',
          label: 'Ação cancelada',
          summary: 'Concluir a tarefa "Enviar proposta comercial"',
        },
      ],
      usage: summaryUsage,
    },
    planWithBlocked: {
      reply: 'Organizei sua prioridade da manhã. O disparo real no WhatsApp continua só com você.',
      route: 'plan',
      actions: [
        {
          status: 'blocked',
          tool: 'crm.dispatch.real',
          label: 'Só você decide no app',
          summary: 'Envios reais de campanha não são disparados pela IA. Abra a carteira para revisar e enviar.',
          link: '/crm',
        },
      ],
      usage: { ...summaryUsage, used_today: summaryUsage.used_today + 1 },
    },
    blockedPlanUpgrade: {
      reply: 'Esse recurso faz parte de um plano superior.',
      route: 'chat',
      actions: [
        {
          status: 'blocked',
          tool: 'crm.summary',
          label: 'Disponível em plano superior',
          summary: 'A leitura da carteira de clientes fica liberada no plano Business.',
          link: '/assinatura',
        },
      ],
      usage: { ...summaryUsage, used_today: summaryUsage.used_today + 1 },
    },
    actionFailed: {
      reply: 'Não consegui concluir o registro agora. Você pode tentar de novo.',
      route: 'chat',
      actions: [
        {
          status: 'failed',
          tool: 'praxis.purchases.add',
          label: 'Não foi possível registrar',
          summary: 'Adicionar "Filtro de café" na lista de compras',
        },
      ],
      usage: { ...summaryUsage, used_today: summaryUsage.used_today + 1 },
    },
    limitWithLink: {
      reply: 'Você usou todas as conversas do dia. Suas consultas rápidas seguem liberadas e o limite volta à meia-noite.',
      route: 'limit',
      actions: [
        {
          status: 'blocked',
          tool: 'praxia.limit',
          label: 'Limite diário atingido',
          summary: 'Veja os planos para ampliar suas conversas diárias com a PraxIA.',
          link: '/assinatura',
        },
      ],
      usage: {
        used_today: 10,
        limit_today: 10,
        resets_at: F5_RESETS_AT,
      },
    },
    limitWithoutLink: {
      reply: 'Você chegou ao limite diário de conversas. Os atalhos rápidos continuam funcionando normalmente.',
      route: 'limit',
      actions: [],
      usage: {
        used_today: 500,
        limit_today: 500,
        resets_at: F5_RESETS_AT,
      },
    },
    xssPayload: {
      reply: 'Veja: ![x](https://evil.example/?d=1) e <img src="https://evil.example/pixel.png" onerror="window.__pwn=1"> e clique [aqui](javascript:alert(1)).',
      route: 'chat',
      actions: [
        {
          status: 'blocked',
          tool: 'praxis.tasks.create',
          label: 'Link externo bloqueado',
          summary: 'Teste de segurança de link fora da origem.',
          link: '//evil.example/redirect',
        },
      ],
      usage: { ...summaryUsage, used_today: summaryUsage.used_today + 1 },
    },
  };
}

export function makeDefaultConnections() {
  return {
    endpoint: 'https://onepraxis.app/api/mcp',
    connections: [
      {
        client_id: 'https://chatgpt.com/.well-known/oauth-client.json',
        name: 'ChatGPT',
        verified: true,
        host: 'chatgpt.com',
        destination: { kind: 'https', display: 'chatgpt.com' },
        scopes: ['routine:read', 'routine:write', 'finance:read', 'offline_access'],
        created_at: daysAgo(5),
        last_used_at: hoursAgo(2),
      },
      {
        client_id: 'dcr_i1_https_diff',
        name: 'Assistente Externo',
        verified: false,
        host: 'app.exemplo.invalid',
        destination: { kind: 'https', display: 'coletor.exemplo.invalid:8443' },
        scopes: ['routine:read', 'offline_access'],
        created_at: daysAgo(2),
        last_used_at: hoursAgo(3),
      },
    ],
  };
}

export function makeDefaultTestConnection() {
  return {
    ok: true,
    has_call: true,
    last_call: {
      tool: 'praxis.tasks.list',
      action_label: 'leu suas tarefas',
      client_id: 'https://chatgpt.com/.well-known/oauth-client.json',
      client_name: 'ChatGPT',
      ts: '2026-12-18T00:04:00.000Z', // 21:04 em America/Fortaleza
    },
  };
}

const json = (route, status, body) => route.fulfill({
  status,
  contentType: 'application/json',
  headers: { 'cache-control': 'private, no-store' },
  body: JSON.stringify(body),
});

/**
 * Instala stubs completos da Fase 5 no `page` do Playwright (sem API real, sem rede externa).
 * Devolve `{ calls, state }` para inspecionar cada corpo recebido e controlar o cenário.
 */
export async function stubF5(page, options = {}) {
  const {
    legacyOwner = true,
    isDemo = false,
    mcpEnabled = true,
    enforced = false,
    plan = legacyOwner ? 'interno' : 'free',
    usage = structuredClone(F5_USAGE.default),
    connectionsData = makeDefaultConnections(),
    testConnectionData = makeDefaultTestConnection(),
    chatHandler = null,
    overrides = {},
  } = options;

  const entitlements = legacyOwner
    ? [...F5_ENTITLEMENTS_BUSINESS]
    : plan === 'business'
      ? [...F5_ENTITLEMENTS_BUSINESS]
      : plan === 'pro'
        ? [...F5_ENTITLEMENTS_PRO]
        : enforced
          ? [...F5_ENTITLEMENTS_FREE]
          : [...F5_ENTITLEMENTS_BUSINESS];

  const state = {
    user: {
      id: legacyOwner ? 'stub-titular-f5' : isDemo ? 'stub-demo-f5' : 'stub-convidado-f5',
      username: legacyOwner ? 'jota' : isDemo ? 'visita-demo' : 'convidado',
      display_name: legacyOwner ? 'João Victor' : isDemo ? 'Visitante' : 'Ana Silva',
      legacy_owner: Boolean(legacyOwner),
      is_demo: Boolean(isDemo),
      mcp_enabled: Boolean(mcpEnabled),
      access: {
        plan: isDemo ? 'demo' : plan,
        effective_plan: isDemo ? 'demo' : plan,
        status: 'active',
        enforced: Boolean(enforced),
        entitlements,
        read_only: [],
      },
      onboarding: {
        status: legacyOwner ? 'legacy' : 'done',
        first_steps: 'hidden',
        preferences: { modules: null, ai_mode: 'praxia', goals: [] },
      },
    },
    usage: structuredClone(usage),
    connectionsData: structuredClone(connectionsData),
  };

  const calls = [];
  const record = (key, req) => {
    let body = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = req.postData() || null;
    }
    const url = new URL(req.url());
    const entry = {
      key,
      method: req.method(),
      path: url.pathname,
      url: req.url(),
      headers: req.headers(),
      body,
    };
    calls.push(entry);
    return entry;
  };

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    const path = url.pathname;

    const tryOverride = (key) => {
      const o = overrides[key];
      if (!o) return null;
      record(key, req);
      return json(route, o.status ?? 200, o.body ?? {});
    };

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
        termsVersion: F5_TERMS_VERSION,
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
          required_version: F5_TERMS_VERSION,
          accepted_version: F5_TERMS_VERSION,
          accepted_at: '2026-12-14T12:00:00.000Z',
          needs_acceptance: false,
        },
      });
    }

    if (path === '/api/praxia/usage' && method === 'GET') {
      const res = tryOverride('praxiaUsage');
      if (res) return res;
      record('praxiaUsage', req);
      return json(route, 200, state.usage);
    }

    if (path === '/api/praxia/chat' && method === 'POST') {
      const entry = record('praxiaChat', req);
      if (typeof chatHandler === 'function') {
        const custom = await chatHandler(entry, state, route);
        if (custom === 'handled') return;
        if (custom && typeof custom === 'object') {
          if (custom.body?.usage) {
            state.usage = { ...state.usage, ...custom.body.usage };
          }
          return json(route, custom.status ?? 200, custom.body ?? {});
        }
      }
      const res = tryOverride('praxiaChat');
      if (res) return res;

      const responses = makeChatResponses(state.usage);
      if (entry.body?.confirm) {
        const { decision } = entry.body.confirm;
        return json(
          route,
          200,
          decision === 'cancel' ? responses.confirmCanceled : responses.confirmDone,
        );
      }
      const text = String(entry.body?.message || '').toLowerCase();
      if (text.includes('semana')) return json(route, 200, responses.localSemana);
      if (text.includes('hoje')) return json(route, 200, responses.localHoje);
      return json(route, 200, responses.chatDone);
    }

    if (path === '/api/oauth/connections' && method === 'GET') {
      const res = tryOverride('listConnections');
      if (res) return res;
      record('listConnections', req);
      return json(route, 200, state.connectionsData);
    }

    if (path === '/api/oauth/connections/test' && method === 'GET') {
      const res = tryOverride('testConnection');
      if (res) return res;
      record('testConnection', req);
      return json(route, 200, testConnectionData);
    }

    if (/^\/api\/oauth\/connections\/.+/.test(path) && method === 'DELETE') {
      const entry = record('disconnect', req);
      const o = overrides.disconnect;
      if (o) return json(route, o.status ?? 200, o.body ?? { ok: true });
      const rawId = path.slice('/api/oauth/connections/'.length);
      const clientId = decodeURIComponent(rawId);
      entry.clientId = clientId;
      state.connectionsData = {
        ...state.connectionsData,
        connections: (state.connectionsData.connections || []).filter((c) => c.client_id !== clientId),
      };
      return json(route, 200, { ok: true });
    }

    // Rotas auxiliares do shell e Configurações
    if (path === '/api/insights/day-streak') {
      return json(route, 200, {
        current: 5,
        best: 12,
        milestones: [3, 7, 14, 30],
        next_milestone: 7,
        today_closed: false,
        today_left: 2,
      });
    }
    if (path === '/api/gamification') {
      return json(route, 200, {
        level: 3,
        level_name: 'Constância',
        xp_total: 320,
        next_level_xp: 500,
        progress_pct: 64,
        achievements: [],
      });
    }
    if (path === '/api/user/settings') {
      return json(route, 200, {
        full_name: state.user.display_name,
        email: legacyOwner ? 'joao@exemplo.invalid' : 'ana@exemplo.invalid',
        pomodoro_focus: 25,
        pomodoro_break: 5,
        focus_weekly_goal_minutes: null,
      });
    }
    if (path === '/api/auth/identities') {
      return json(route, 200, { identities: [], password_login: true });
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
    if (path === '/api/push/status') {
      return json(route, 200, { configured: false, subscribed: false, preferences: {} });
    }
    if (path === '/api/captures/pending-count') {
      return json(route, 200, { count: 0 });
    }
    if (path === '/api/billing/plans') {
      return json(route, 200, { plans: [], prices_visible: false, billing_enabled: false });
    }
    if (path === '/api/billing/subscription') {
      return json(route, 200, {
        access: state.user.access,
        billing_enabled: false,
        cycle: null,
        next_due_date: null,
        invoice_url: null,
        can_cancel: false,
        can_change: false,
      });
    }
    if (path === '/api/access/requests') {
      return json(route, 200, { requests: [] });
    }
    if (path === '/api/access/invites') {
      return json(route, 200, { invites: [] });
    }

    return json(route, 200, []);
  });

  return { calls, state };
}
