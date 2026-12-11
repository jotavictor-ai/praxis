// Respostas do contrato FROZEN da obra MCP por pessoa (autorização e conexões de IA).
// A Frente C usa isto para testar todos os estados sem depender do servidor OAuth real.
// Depois da junção, a A.N.A. roda specs de fluxo real, sem stubs, contra a API de verdade.
// Arquivo da fundação: só leitura para as frentes. Precisa de outro estado? Use overrides.

const inMinutes = (m) => new Date(Date.now() + m * 60_000).toISOString();
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();

export const MCP_REDIRECTS = {
  https: { kind: 'https', label: 'chatgpt.com' },
  app: { kind: 'app', label: 'cursor' },
  loopback: { kind: 'loopback', label: 'localhost' },
};

const baseRequest = {
  client: { name: 'ChatGPT', client_id_host: 'chatgpt.com' },
  redirect: MCP_REDIRECTS.https,
  requested_scopes: ['routine:read', 'routine:write', 'offline_access'],
  account: { display_name: 'João Victor', is_owner: true },
  csrf: 'csrf_stub_0123456789abcdef',
  expires_at: inMinutes(10),
};

export const MCP = {
  request: baseRequest,
  requestHttps: baseRequest,
  requestApp: {
    ...baseRequest,
    client: { name: 'Cursor', client_id_host: 'cursor.com' },
    redirect: MCP_REDIRECTS.app,
  },
  requestLoopback: {
    ...baseRequest,
    client: { name: 'Claude Desktop', client_id_host: 'claude.ai' },
    redirect: MCP_REDIRECTS.loopback,
  },
  requestNoScopes: {
    ...baseRequest,
    requested_scopes: null,
  },
  decisionApprove: {
    redirect: 'https://chatgpt.com/connector_platform_oauth_redirect?code=code_stub_0123456789&state=state_stub_1',
  },
  decisionDeny: {
    redirect: 'https://chatgpt.com/connector_platform_oauth_redirect?error=access_denied&state=state_stub_1',
  },
  connections: {
    endpoint: 'https://dopraxis.vercel.app/api/mcp',
    connections: [
      {
        client_id: 'https://chatgpt.com/.well-known/oauth-client.json',
        name: 'ChatGPT',
        scopes: ['routine:read', 'routine:write', 'offline_access'],
        created_at: daysAgo(5),
        last_used_at: hoursAgo(2),
      },
      {
        client_id: 'https://claude.ai/.well-known/oauth-client.json',
        name: 'Claude',
        scopes: ['routine:read', 'offline_access'],
        created_at: daysAgo(1),
        last_used_at: null,
      },
    ],
  },
  connectionsEmpty: {
    endpoint: 'https://dopraxis.vercel.app/api/mcp',
    connections: [],
  },
  disconnected: { ok: true },
};

/** Corpo de erro do contrato: { error: mensagem em português, code }. */
export const errorBody = (code, error = 'Erro de teste') => ({ error, code });

/** Erros da FROZEN seção 3 para /api/oauth/requests/* e /api/oauth/connections*. */
export const MCP_ERRORS = {
  invalid_scope: {
    status: 400,
    body: errorBody('invalid_scope', 'Os escopos informados não são válidos para esta conta.'),
  },
  demo_account: {
    status: 403,
    body: errorBody('demo_account', 'A conta de exemplo não conecta IA.'),
  },
  mcp_not_enabled: {
    status: 403,
    body: errorBody('mcp_not_enabled', 'A conexão de IA ainda não está aberta para esta conta.'),
  },
  csrf_invalid: {
    status: 403,
    body: errorBody('csrf_invalid', 'Não foi possível validar o pedido de conexão.'),
  },
  request_not_found: {
    status: 404,
    body: errorBody('request_not_found', 'Não achamos este pedido de conexão.'),
  },
  request_used: {
    status: 409,
    body: errorBody('request_used', 'Este pedido de conexão já foi usado.'),
  },
  request_expired: {
    status: 410,
    body: errorBody('request_expired', 'Este pedido de conexão expirou.'),
  },
};

const json = (route, status, body) => route.fulfill({
  status,
  contentType: 'application/json',
  headers: { 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

/**
 * Intercepta as quatro rotas de sessão do OAuth/MCP.
 * Cada chave de `overrides` aceita { status, body } (ex.: MCP_ERRORS.request_expired)
 * e troca a resposta padrão (sucesso do contrato).
 * Chaves: getRequest, decide, listConnections, disconnect; e mcpEnabled: false para não ligar user.mcp_enabled.
 * Devolve `calls`, com cada pedido que chegou ({ key, method, url, headers, body }).
 */
export async function stubMcp(page, overrides = {}) {
  const calls = [];
  const answer = (key, fallbackStatus, fallbackBody) => async (route) => {
    const req = route.request();
    let body = null;
    try { body = req.postDataJSON(); } catch { body = req.postData(); }
    calls.push({ key, method: req.method(), url: req.url(), headers: req.headers(), body });
    const o = overrides[key];
    const resolvedBody = typeof fallbackBody === 'function' ? fallbackBody(body) : fallbackBody;
    return json(route, o?.status ?? fallbackStatus, o?.body ?? resolvedBody);
  };

  await page.route(
    /\/api\/oauth\/requests\/[^/]+\/decision$/,
    answer('decide', 200, (body) => (body?.approve ? MCP.decisionApprove : MCP.decisionDeny)),
  );
  await page.route(
    /\/api\/oauth\/requests\/[^/]+$/,
    answer('getRequest', 200, MCP.request),
  );
  await page.route(
    /\/api\/oauth\/connections$/,
    answer('listConnections', 200, MCP.connections),
  );
  await page.route(
    /\/api\/oauth\/connections\/[^/]+$/,
    answer('disconnect', 200, MCP.disconnected),
  );

  // Na pilha local a chave fica desligada: o stub liga user.mcp_enabled, a não ser que o teste passe mcpEnabled: false.
  if (overrides.mcpEnabled !== false) await enableMcpForUser(page);

  return calls;
}

/**
 * Conexões de IA só aparece quando /api/auth/me diz que a conta pode conectar (user.mcp_enabled).
 * Liga o campo na resposta real de /api/auth/me, para testes que montam as próprias rotas de /api/oauth/*.
 */
export async function enableMcpForUser(page) {
  await page.route(/\/api\/auth\/me(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (!data?.user) return route.fulfill({ response });
    return route.fulfill({ response, json: { ...data, user: { ...data.user, mcp_enabled: true } } });
  });
}
