// Respostas do contrato FROZEN da Fase 1 do Launch Foundation (login Google e e-mail, termos, Conta, exclusão).
// Fonte: docs/launch-foundation/FASE1-FROZEN.md (v2), seções 5 e 12. As frentes de tela testam estados com isto
// enquanto a API nasce em paralelo. Depois da junção, a A.N.A. roda o spec sem stubs com o Auth Emulator.
// Arquivo da fundação: só leitura para as frentes. Precisa de outro estado? Use overrides.

const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();

export const TERMS_VERSION = '2026-12-15-rascunho';

export const CONTA = {
  configOn: {
    webAuthEnabled: true,
    loginAvailable: true,
    publicDemo: true,
    accessRequests: true,
    signupMode: 'invite',
    termsVersion: TERMS_VERSION,
    firebase: {
      apiKey: 'fake-api-key',
      authDomain: 'demo-praxis-auth.firebaseapp.com',
      projectId: 'demo-praxis-auth',
      emulatorHost: '127.0.0.1:9099',
    },
  },
  configOff: {
    webAuthEnabled: true,
    loginAvailable: true,
    publicDemo: true,
    accessRequests: true,
    signupMode: 'invite',
    termsVersion: TERMS_VERSION,
    firebase: null,
  },
  termsOk: { required_version: TERMS_VERSION, accepted_version: TERMS_VERSION, accepted_at: daysAgo(1), needs_acceptance: false },
  termsPending: { required_version: TERMS_VERSION, accepted_version: null, accepted_at: null, needs_acceptance: true },
  owner: {
    id: 'stub-titular-0001',
    username: 'jota',
    display_name: 'João Victor',
    legacy_owner: true,
    is_demo: false,
    mcp_enabled: true,
    onboarding: { status: 'legacy', first_steps: 'hidden' },
  },
  guest: {
    id: 'stub-convidado-0001',
    username: 'maria-3f9a',
    display_name: 'Maria Souza',
    legacy_owner: false,
    is_demo: false,
    mcp_enabled: false,
    onboarding: { status: 'done', first_steps: 'hidden' },
  },
  newGuest: {
    id: 'stub-convidado-0002',
    username: 'pedro-91c0',
    display_name: 'Pedro Lima',
    legacy_owner: false,
    is_demo: false,
    mcp_enabled: false,
    onboarding: { status: 'pending', first_steps: 'hidden' },
  },
  identitiesNone: { identities: [], password_login: true },
  identitiesGoogle: {
    identities: [
      { provider: 'firebase', sign_in_provider: 'google.com', email_hint: 'm***@exemplo.com', created_at: daysAgo(3), last_login_at: daysAgo(0) },
    ],
    password_login: true,
  },
  identitiesGoogleOnly: {
    identities: [
      { provider: 'firebase', sign_in_provider: 'google.com', email_hint: 'p***@exemplo.com', created_at: daysAgo(3), last_login_at: daysAgo(0) },
    ],
    password_login: false,
  },
};

/** Corpo de erro do contrato: { error: mensagem em português, code }. */
export const errorBody = (code, error = 'Erro de teste') => ({ error, code });

const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Intercepta as rotas da Fase 1. Cada chave de `overrides` aceita { status, body } e troca a resposta padrão.
 * Chaves: config, me, firebase, identities, link, unlink, terms, deleteAccount.
 * Padrões: config com Firebase ligado (emulador), me = convidado com termos aceitos, firebase = 200 convidado,
 * identities = sem identidade, link = 201, unlink = 200, terms = 200 aceitos, deleteAccount = 200.
 * Devolve `calls` ({ key, method, url, body }) para o teste conferir o que a tela mandou.
 */
export async function stubConta(page, overrides = {}) {
  const calls = [];
  const answer = (key, fallbackStatus, fallbackBody) => async (route) => {
    const req = route.request();
    let body = null;
    try { body = req.postDataJSON(); } catch { body = req.postData(); }
    calls.push({ key, method: req.method(), url: req.url(), body });
    const o = overrides[key];
    return json(route, o?.status ?? fallbackStatus, o?.body ?? fallbackBody);
  };
  await page.route('**/api/auth/config', answer('config', 200, CONTA.configOn));
  await page.route('**/api/auth/me', answer('me', 200, { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk }));
  await page.route('**/api/auth/firebase', answer('firebase', 200, { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk }));
  await page.route('**/api/auth/identities', answer('identities', 200, CONTA.identitiesNone));
  await page.route('**/api/auth/identities/firebase', async (route) => {
    if (route.request().method() === 'DELETE') return answer('unlink', 200, { unlinked: true })(route);
    return answer('link', 201, { identity: CONTA.identitiesGoogle.identities[0] })(route);
  });
  await page.route('**/api/auth/terms', answer('terms', 200, { terms: CONTA.termsOk }));
  await page.route('**/api/auth/account', answer('deleteAccount', 200, { deleted: true, firebase_delete: false }));
  return calls;
}
