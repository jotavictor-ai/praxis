// Respostas do contrato FROZEN da obra Porta de Entrada (Landing, demonstração, convites, onboarding).
// As frentes de tela usam isto para testar estados sem depender do servidor novo, que nasce em paralelo.
// Depois da junção, a A.N.A. roda specs de fluxo real, sem stubs, contra a API de verdade.
// Arquivo da fundação: só leitura para as frentes. Precisa de outro estado? Use overrides.

const inHours = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();

export const PORTA = {
  config: { webAuthEnabled: true, loginAvailable: true, publicDemo: true, accessRequests: true },
  demoUser: {
    id: 'stub-visita-0001',
    username: 'visita-3f9a1c2e',
    display_name: 'Alex Mendes',
    legacy_owner: false,
    is_demo: true,
    demo_expires_at: inHours(3),
    onboarding: { status: 'demo', first_steps: 'hidden' },
  },
  newUser: {
    id: 'stub-novo-0001',
    username: 'maria',
    display_name: 'Maria Souza',
    legacy_owner: false,
    is_demo: false,
    onboarding: { status: 'pending', first_steps: 'hidden' },
  },
  invite: { valid: true, name_hint: 'Maria', expires_at: inHours(24 * 7) },
  requests: [
    { id: 'req-1', name: 'Maria Souza', contact: 'maria@exemplo.com', interests: ['rotina', 'dinheiro'], created_at: daysAgo(2), status: 'new', invite_id: null },
    { id: 'req-2', name: 'Pedro Lima', contact: '(84) 99999-0000', interests: [], created_at: daysAgo(6), status: 'invited', invite_id: 'inv-1' },
  ],
  invites: [
    { id: 'inv-1', name_hint: 'Pedro', created_at: daysAgo(1), expires_at: inHours(24 * 6), status: 'open', used_at: null, used_by_username: null, request_id: 'req-2' },
    { id: 'inv-2', name_hint: 'Ana', created_at: daysAgo(9), expires_at: daysAgo(2), status: 'used', used_at: daysAgo(8), used_by_username: 'ana', request_id: null },
    { id: 'inv-3', name_hint: '', created_at: daysAgo(20), expires_at: daysAgo(13), status: 'expired', used_at: null, used_by_username: null, request_id: null },
  ],
  createdInvite: {
    invite: { id: 'inv-9', name_hint: 'Maria', created_at: new Date().toISOString(), expires_at: inHours(24 * 7), status: 'open', used_at: null, used_by_username: null, request_id: 'req-1' },
    token: 'tok_stub_0123456789abcdef',
    path: '/convite/tok_stub_0123456789abcdef',
  },
};

/** Corpo de erro do contrato: { error: mensagem em português, code }. */
export const errorBody = (code, error = 'Erro de teste') => ({ error, code });

const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Intercepta as rotas novas. Cada chave de `overrides` aceita { status, body } e troca a resposta padrão
 * (sucesso do contrato). Chaves: config, demo, accessRequest, checkInvite, acceptInvite, onboarding,
 * listRequests, dismissRequest, listInvites, createInvite, revokeInvite.
 * Devolve `calls`, com cada pedido que chegou ({ key, method, url, body }), para o teste conferir.
 */
export async function stubPorta(page, overrides = {}) {
  const calls = [];
  const answer = (key, fallbackStatus, fallbackBody) => async (route) => {
    const req = route.request();
    let body = null;
    try { body = req.postDataJSON(); } catch { body = req.postData(); }
    calls.push({ key, method: req.method(), url: req.url(), body });
    const o = overrides[key];
    return json(route, o?.status ?? fallbackStatus, o?.body ?? fallbackBody);
  };
  await page.route('**/api/auth/config', answer('config', 200, PORTA.config));
  await page.route('**/api/auth/demo', answer('demo', 201, { user: PORTA.demoUser, auth: 'session' }));
  await page.route('**/api/auth/access-request', answer('accessRequest', 201, { ok: true }));
  await page.route(/\/api\/auth\/invite\/[^/]+\/accept$/, answer('acceptInvite', 201, { user: PORTA.newUser, auth: 'session' }));
  await page.route(/\/api\/auth\/invite\/[^/]+$/, answer('checkInvite', 200, PORTA.invite));
  await page.route('**/api/auth/onboarding', answer('onboarding', 200, { onboarding: { status: 'done', first_steps: 'show' } }));
  await page.route('**/api/access/requests', answer('listRequests', 200, { requests: PORTA.requests }));
  await page.route(/\/api\/access\/requests\/[^/]+$/, answer('dismissRequest', 200, { ok: true }));
  await page.route('**/api/access/invites', async (route) => {
    if (route.request().method() === 'POST') return answer('createInvite', 201, PORTA.createdInvite)(route);
    return answer('listInvites', 200, { invites: PORTA.invites })(route);
  });
  await page.route(/\/api\/access\/invites\/[^/]+$/, answer('revokeInvite', 200, { ok: true }));
  return calls;
}

/**
 * Usa a sessão real da pilha E2E, mas acrescenta campos ao usuário de /api/auth/me (e do login),
 * para simular conta nova (onboarding pendente) ou demonstração enquanto o servidor novo não chegou.
 * Ex.: await patchMe(page, { onboarding: { status: 'pending', first_steps: 'hidden' } })
 */
export async function patchMe(page, userPatch) {
  const patch = async (route) => {
    const response = await route.fetch();
    let data = {};
    try { data = await response.json(); } catch { return route.fulfill({ response }); }
    if (data?.user) data = { ...data, user: { ...data.user, ...userPatch } };
    return route.fulfill({ response, json: data });
  };
  await page.route('**/api/auth/me', patch);
  await page.route('**/api/auth/login', patch);
}
