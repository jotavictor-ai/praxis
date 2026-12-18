/**
 * Rotas OAuth 2.1 (/api/oauth/*).
 * Assinatura compatível com server.js: createOAuthRouter({ controlDb, now, ...opções de teste }).
 */
import express, { Router } from 'express';
import {
  isAccountAllowed,
  mcpResource,
  requireMcpEnabled,
  SCOPES_SUPPORTED,
} from '../lib/oauth/config.js';
import { CimdError } from '../lib/oauth/cimd.js';
import { createOAuthLimiters } from '../lib/oauth/limits.js';
import { isValidCodeChallenge } from '../lib/oauth/pkce.js';
import { classifyRedirectUri, findMatchingRedirectUri } from '../lib/oauth/redirects.js';
import {
  createAuthorizationRequest,
  decideAuthorizationRequest,
  disconnectUserClient,
  exchangeAuthorizationCode,
  exchangeRefreshToken,
  getClientById,
  getLastMcpAuditForUser,
  listUserConnections,
  loadUserById,
  OAuthStoreError,
  openAuthorizationRequest,
  registerDcrClient,
  createDcrVisitorLedger,
  resolveClientWithMeta,
  revokeTokenByValue,
} from '../lib/oauth/store.js';
import { constantTimeEqual, hashToken } from '../lib/oauth/tokens.js';

const SUPPORTED_SCOPE_SET = new Set(SCOPES_SUPPORTED);
const MAX_STATE_LENGTH = 512;
const FORM_URLENCODED = express.urlencoded({ extended: false, limit: '16kb' });

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sendAuthorizeErrorPage(res, status, code, message) {
  const safeCode = escapeHtml(code);
  const safeMessage = escapeHtml(message);
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.type('text/html; charset=utf-8');
  return res.status(status).send(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Praxis · Conexão de IA</title></head><body data-error-code="${safeCode}"><h1>Não foi possível iniciar a conexão</h1><p>${safeMessage}</p></body></html>`,
  );
}

function singleQueryString(query, key) {
  const value = query?.[key];
  if (value === undefined) return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false, value: '' };
  return { ok: true, value };
}

function formString(body, key) {
  const value = body?.[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  return value;
}

function decodeFormComponent(raw) {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

function parseBasicCredentials(req) {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader !== 'string' || !authHeader.trim()) {
    return { present: false };
  }
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authHeader.trim());
  if (!match) {
    return { present: true, invalid: true };
  }
  let decoded;
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8');
  } catch {
    return { present: true, invalid: true };
  }
  const sep = decoded.indexOf(':');
  if (sep < 0) {
    return { present: true, invalid: true };
  }
  const clientId = decodeFormComponent(decoded.slice(0, sep));
  const clientSecret = decodeFormComponent(decoded.slice(sep + 1));
  if (clientId === null || clientSecret === null || !clientId) {
    return { present: true, invalid: true };
  }
  return { present: true, invalid: false, clientId, clientSecret };
}

function extractClientAuth(req) {
  const basic = parseBasicCredentials(req);
  if (basic.present && basic.invalid) {
    return { ok: false, status: 401, error: 'invalid_client', description: 'Cabeçalho Basic inválido.', basicHeader: true };
  }

  const bodyClientId = formString(req.body, 'client_id');
  const bodyClientSecret = formString(req.body, 'client_secret');
  if (bodyClientId === null || bodyClientSecret === null) {
    return { ok: false, status: 400, error: 'invalid_request', description: 'Credenciais do cliente malformadas.' };
  }

  if (basic.present && bodyClientSecret) {
    return { ok: false, status: 400, error: 'invalid_request', description: 'Use apenas um método de autenticação do cliente.' };
  }
  if (basic.present && bodyClientId && bodyClientId !== basic.clientId) {
    return { ok: false, status: 400, error: 'invalid_request', description: 'client_id divergente entre cabeçalho e corpo.' };
  }

  const clientId = basic.present ? basic.clientId : bodyClientId;
  return {
    ok: true,
    clientId,
    methodUsed: basic.present ? 'client_secret_basic' : (bodyClientSecret ? 'client_secret_post' : 'none'),
    clientSecret: basic.present ? basic.clientSecret : bodyClientSecret,
    hasBasic: basic.present,
  };
}

function authenticateClient(controlDb, authInfo) {
  if (!authInfo.clientId) {
    return { ok: false, status: 401, error: 'invalid_client', description: 'client_id é obrigatório.' };
  }

  const client = getClientById(controlDb, authInfo.clientId);
  if (!client) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_client',
      description: 'Cliente não autenticado.',
      basicHeader: authInfo.hasBasic,
    };
  }

  const expectedMethod = client.token_endpoint_auth_method || 'none';
  if (expectedMethod === 'none') {
    if (authInfo.methodUsed !== 'none') {
      return { ok: false, status: 401, error: 'invalid_client', description: 'Cliente público não aceita segredo.' };
    }
    return { ok: true, client };
  }

  if (expectedMethod === 'client_secret_post') {
    if (authInfo.methodUsed !== 'client_secret_post' || !authInfo.clientSecret || !client.client_secret_hash) {
      return { ok: false, status: 401, error: 'invalid_client', description: 'Autenticação client_secret_post obrigatória.' };
    }
    if (!constantTimeEqual(hashToken(authInfo.clientSecret), client.client_secret_hash)) {
      return { ok: false, status: 401, error: 'invalid_client', description: 'Segredo do cliente inválido.' };
    }
    return { ok: true, client };
  }

  if (expectedMethod === 'client_secret_basic') {
    if (authInfo.methodUsed !== 'client_secret_basic' || !authInfo.clientSecret || !client.client_secret_hash) {
      return {
        ok: false,
        status: 401,
        error: 'invalid_client',
        description: 'Autenticação client_secret_basic obrigatória.',
        basicHeader: true,
      };
    }
    if (!constantTimeEqual(hashToken(authInfo.clientSecret), client.client_secret_hash)) {
      return {
        ok: false,
        status: 401,
        error: 'invalid_client',
        description: 'Segredo do cliente inválido.',
        basicHeader: true,
      };
    }
    return { ok: true, client };
  }

  return { ok: false, status: 401, error: 'invalid_client', description: 'Método de autenticação não suportado.' };
}

function sendOAuthProtocolError(res, status, error, description, { basicHeader = false } = {}) {
  res.set('Cache-Control', 'no-store');
  if (basicHeader) {
    res.set('WWW-Authenticate', 'Basic realm="Praxis OAuth"');
  }
  return res.status(status).json({
    error,
    error_description: description,
  });
}

function createSessionGuard(controlDb, now) {
  return function requireSessionAccount(req, res, next) {
    res.set('Cache-Control', 'no-store');
    if (req.praxisAuth?.type !== 'session') {
      return res.status(403).json({
        error: 'Esta área exige uma sessão aberta no navegador.',
        code: 'needs_session',
      });
    }

    const userId = req.praxisAuth.user?.id;
    const freshUser = loadUserById(controlDb, userId);
    if (!freshUser) {
      return res.status(403).json({
        error: 'A conexão de IA ainda não está aberta para esta conta.',
        code: 'mcp_not_enabled',
      });
    }

    if (freshUser.is_demo) {
      return res.status(403).json({
        error: 'A conta de exemplo não conecta IA.',
        code: 'demo_account',
      });
    }

    if (freshUser.demo_expires_at) {
      const expMs = Date.parse(freshUser.demo_expires_at);
      if (Number.isFinite(expMs) && expMs <= now()) {
        return res.status(403).json({
          error: 'A conta de exemplo não conecta IA.',
          code: 'demo_account',
        });
      }
    }

    if (!isAccountAllowed(freshUser)) {
      return res.status(403).json({
        error: 'A conexão de IA ainda não está aberta para esta conta.',
        code: 'mcp_not_enabled',
      });
    }

    req.oauthUser = freshUser;
    return next();
  };
}

function sendSessionStoreError(res, error, fallbackMessage) {
  if (error instanceof OAuthStoreError) {
    return res.status(error.status).json({
      error: error.description,
      code: error.code,
    });
  }
  return res.status(500).json({
    error: fallbackMessage,
    code: 'internal_error',
  });
}

export function createOAuthRouter({
  controlDb,
  now = () => Date.now(),
  fetchCimd,
  limiters,
  limits,
  maxUnusedDcrClients,
  hardMaxDcrClients,
  hardMaxDcrClientsPerVisitor,
  maxStoredRequests,
} = {}) {
  const router = Router();
  const activeLimiters = limiters || createOAuthLimiters({ ...(limits || {}), now });
  const requireSession = createSessionGuard(controlDb, now);
  // R2 (reteste 2): quantos clientes cada visitante registrou nas últimas 6 h, para o teto duro de DCR.
  const dcrVisitors = createDcrVisitorLedger({ now });

  router.use(requireMcpEnabled);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/authorize', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');

      const limit = activeLimiters.consumeAuthorize(req);
      if (!limit.allowed) {
        res.set('Retry-After', String(limit.retryAfterSeconds));
        return sendAuthorizeErrorPage(
          res,
          429,
          'too_many_requests',
          'Muitas tentativas de conexão em pouco tempo. Tente novamente em instantes.',
        );
      }

      const clientIdParam = singleQueryString(req.query, 'client_id');
      const redirectUriParam = singleQueryString(req.query, 'redirect_uri');
      if (!clientIdParam.ok || !clientIdParam.value.trim()) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_client', 'Identificador da IA ausente ou inválido.');
      }
      if (!redirectUriParam.ok || !redirectUriParam.value.trim()) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_redirect_uri', 'Endereço de retorno ausente ou inválido.');
      }

      const clientId = clientIdParam.value.trim();
      const redirectUri = redirectUriParam.value;
      const redirectCheck = classifyRedirectUri(redirectUri);
      if (!redirectCheck.ok) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_redirect_uri', 'Endereço de retorno não permitido.');
      }

      const cimdRefetchOptions = {
        checkCimdRefetch: (id) => activeLimiters.checkCimdRefetch(id),
        recordCimdRefetch: (id) => activeLimiters.recordCimdRefetch(id),
        checkCimdFailure: (id) => activeLimiters.checkCimdFailure(id),
        recordCimdFailure: (id) => activeLimiters.recordCimdFailure(id),
      };

      let resolved;
      try {
        resolved = await resolveClientWithMeta(controlDb, clientId, {
          now,
          fetchCimd,
          consumeCimdFirstFetch: () => activeLimiters.consumeCimdFirstFetch(req),
          ...cimdRefetchOptions,
        });
      } catch (error) {
        if (error instanceof OAuthStoreError && error.status === 429) {
          if (error.retryAfterSeconds) {
            res.set('Retry-After', String(error.retryAfterSeconds));
          }
          return sendAuthorizeErrorPage(
            res,
            429,
            'too_many_requests',
            'Muitas buscas de documentos de IA em pouco tempo. Tente novamente em instantes.',
          );
        }
        if (error instanceof CimdError) {
          return sendAuthorizeErrorPage(res, 400, 'invalid_client', 'Não foi possível validar o documento da IA.');
        }
        return sendAuthorizeErrorPage(res, 400, 'invalid_client', 'Não foi possível validar o cliente.');
      }

      let client = resolved?.client ?? null;
      if (!client) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_client', 'Cliente OAuth não encontrado.');
      }

      let matchedRedirect = findMatchingRedirectUri(client.redirect_uris, redirectUri);
      // FROZEN 11.7 + 12.4 (I1/N1): se redirect_uri não está no documento CIMD em cache, rebusca uma vez
      // sem gastar o teto global, respeitando apenas o intervalo de 5 min e cache negativo por client_id.
      if (!matchedRedirect && client.kind === 'cimd' && resolved.fromCache) {
        try {
          const refreshed = await resolveClientWithMeta(controlDb, client.client_id, {
            now,
            fetchCimd,
            forceRefresh: true,
            ...cimdRefetchOptions,
          });
          if (refreshed?.client && !refreshed.fromCache) {
            client = refreshed.client;
            matchedRedirect = findMatchingRedirectUri(client.redirect_uris, redirectUri);
          }
        } catch {
          matchedRedirect = null;
        }
      }
      if (!matchedRedirect) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_redirect_uri', 'Endereço de retorno não registrado para este cliente.');
      }

      // FROZEN 11.5 (B3): todo erro em GET /authorize vira página de erro da Praxis, sem redirecionar.
      const stateParam = singleQueryString(req.query, 'state');
      const safeState = stateParam.ok && stateParam.value.length <= MAX_STATE_LENGTH ? stateParam.value : '';
      if (!stateParam.ok || stateParam.value.length > MAX_STATE_LENGTH) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_request', 'Parâmetro state inválido.');
      }

      const responseTypeParam = singleQueryString(req.query, 'response_type');
      if (!responseTypeParam.ok || !responseTypeParam.value) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_request', 'response_type é obrigatório.');
      }
      if (responseTypeParam.value !== 'code') {
        return sendAuthorizeErrorPage(res, 400, 'unsupported_response_type', 'Apenas response_type=code é suportado.');
      }

      const targetResource = mcpResource();
      const resourceParam = singleQueryString(req.query, 'resource');
      if (!resourceParam.ok) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_target', 'Parâmetro resource inválido.');
      }
      if (resourceParam.value && resourceParam.value !== targetResource) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_target', 'Recurso solicitado não corresponde a este servidor MCP.');
      }

      const challengeMethodParam = singleQueryString(req.query, 'code_challenge_method');
      const challengeParam = singleQueryString(req.query, 'code_challenge');
      if (!challengeMethodParam.ok || challengeMethodParam.value !== 'S256') {
        return sendAuthorizeErrorPage(res, 400, 'invalid_request', 'PKCE exige code_challenge_method=S256.');
      }
      if (!challengeParam.ok || !isValidCodeChallenge(challengeParam.value)) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_request', 'code_challenge ausente ou inválido.');
      }

      const scopeParam = singleQueryString(req.query, 'scope');
      if (!scopeParam.ok) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_scope', 'Parâmetro scope inválido.');
      }
      let normalizedScope = null;
      if (scopeParam.value.trim()) {
        const requested = scopeParam.value.trim().split(/\s+/).filter(Boolean);
        const unique = [];
        const seen = new Set();
        for (const s of requested) {
          if (!SUPPORTED_SCOPE_SET.has(s)) {
            return sendAuthorizeErrorPage(res, 400, 'invalid_scope', 'Um ou mais escopos solicitados não são suportados.');
          }
          if (!seen.has(s)) {
            seen.add(s);
            unique.push(s);
          }
        }
        normalizedScope = unique.join(' ');
      }

      const pending = createAuthorizationRequest(controlDb, {
        clientId: client.client_id,
        redirectUri,
        scope: normalizedScope,
        state: safeState || null,
        codeChallenge: challengeParam.value,
        resource: targetResource,
        now,
        ...(maxStoredRequests !== undefined ? { maxRequests: maxStoredRequests } : {}),
      });

      return res.redirect(302, `/conectar-ia/autorizar?pedido=${encodeURIComponent(pending.id)}`);
    } catch {
      return sendAuthorizeErrorPage(res, 500, 'server_error', 'Não foi possível iniciar a conexão agora.');
    }
  });

  router.get('/requests/:id', requireSession, (req, res) => {
    try {
      const payload = openAuthorizationRequest(controlDb, req.params.id, req.oauthUser, { now });
      return res.json(payload);
    } catch (error) {
      return sendSessionStoreError(res, error, 'Não foi possível carregar o pedido de conexão.');
    }
  });

  router.post('/requests/:id/decision', requireSession, (req, res) => {
    try {
      const result = decideAuthorizationRequest(controlDb, req.params.id, req.oauthUser, {
        approve: req.body?.approve,
        scopes: req.body?.scopes,
        csrfHeader: req.get('x-praxis-csrf') || '',
        now,
      });
      return res.json(result);
    } catch (error) {
      return sendSessionStoreError(res, error, 'Não foi possível registrar a decisão.');
    }
  });

  router.post('/token', FORM_URLENCODED, (req, res) => {
    res.set('Cache-Control', 'no-store');

    // FROZEN 12.1 (N4): o balde de falhas do visitante só é conferido quando a tentativa falha,
    // para que falhas de terceiros com o mesmo IP nunca barrem troca de código nem refresh válidos.
    const sendTokenFailure = (status, error, description, options) => {
      const failureCheck = activeLimiters.checkTokenFailure(req);
      if (!failureCheck.allowed) {
        res.set('Retry-After', String(failureCheck.retryAfterSeconds));
        return sendOAuthProtocolError(
          res,
          429,
          'too_many_requests',
          'Limite de requisições de token atingido. Tente novamente em instantes.',
        );
      }
      activeLimiters.recordTokenFailure(failureCheck);
      return sendOAuthProtocolError(res, status, error, description, options);
    };

    const authInfo = extractClientAuth(req);
    if (!authInfo.ok) {
      return sendTokenFailure(authInfo.status, authInfo.error, authInfo.description, {
        basicHeader: authInfo.basicHeader,
      });
    }

    const authResult = authenticateClient(controlDb, authInfo);
    if (!authResult.ok) {
      return sendTokenFailure(authResult.status, authResult.error, authResult.description, {
        basicHeader: authResult.basicHeader,
      });
    }

    const grantType = formString(req.body, 'grant_type');
    if (grantType === null || !grantType) {
      return sendTokenFailure(400, 'invalid_request', 'grant_type é obrigatório.');
    }

    const consumeAccountClientLimit = (userId, clientId) =>
      activeLimiters.consumeTokenSuccess(userId, clientId);

    try {
      if (grantType === 'authorization_code') {
        const code = formString(req.body, 'code');
        const codeVerifier = formString(req.body, 'code_verifier');
        const redirectUri = formString(req.body, 'redirect_uri');
        const resource = formString(req.body, 'resource');
        if (code === null || codeVerifier === null || redirectUri === null || resource === null) {
          return sendTokenFailure(400, 'invalid_request', 'Parâmetros inválidos.');
        }
        const tokenPayload = exchangeAuthorizationCode(controlDb, {
          client: authResult.client,
          code,
          codeVerifier,
          redirectUri,
          resource: resource || undefined,
          now,
          consumeAccountClientLimit,
        });
        return res.status(200).json(tokenPayload);
      }

      if (grantType === 'refresh_token') {
        const refreshToken = formString(req.body, 'refresh_token');
        const scope = formString(req.body, 'scope');
        const resource = formString(req.body, 'resource');
        if (refreshToken === null || scope === null || resource === null) {
          return sendTokenFailure(400, 'invalid_request', 'Parâmetros inválidos.');
        }
        const tokenPayload = exchangeRefreshToken(controlDb, {
          client: authResult.client,
          refreshToken,
          scope: scope || undefined,
          resource: resource || undefined,
          now,
          consumeAccountClientLimit,
        });
        return res.status(200).json(tokenPayload);
      }

      return sendTokenFailure(400, 'unsupported_grant_type', 'grant_type não suportado.');
    } catch (error) {
      if (error instanceof OAuthStoreError) {
        if (error.status === 429) {
          if (error.retryAfterSeconds) {
            res.set('Retry-After', String(error.retryAfterSeconds));
          }
          return sendOAuthProtocolError(res, 429, error.code, error.description);
        }
        return sendTokenFailure(error.status, error.code, error.description);
      }
      return sendOAuthProtocolError(res, 500, 'server_error', 'Erro interno ao emitir token.');
    }
  });

  router.post('/register', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const limitCheck = activeLimiters.checkRegister(req);

    try {
      const { response, reused } = registerDcrClient(controlDb, req.body, {
        now,
        visitor: { recentRegistrations: dcrVisitors.recent(limitCheck.visitorKey) },
        ...(maxUnusedDcrClients !== undefined ? { maxUnusedDcrClients } : {}),
        ...(hardMaxDcrClients !== undefined ? { hardMaxDcrClients } : {}),
        ...(hardMaxDcrClientsPerVisitor !== undefined ? { hardMaxDcrClientsPerVisitor } : {}),
        onBeforeCreate: () => {
          if (!limitCheck.allowed) {
            throw new OAuthStoreError(
              429,
              'too_many_requests',
              'Limite de registros atingido. Tente novamente mais tarde.',
              { retryAfterSeconds: limitCheck.retryAfterSeconds },
            );
          }
        },
      });
      if (!reused) {
        activeLimiters.recordRegister(limitCheck);
        dcrVisitors.record(limitCheck.visitorKey);
      }
      return res.status(201).json(response);
    } catch (error) {
      if (error instanceof OAuthStoreError) {
        if (error.status === 429) {
          if (error.retryAfterSeconds) {
            res.set('Retry-After', String(error.retryAfterSeconds));
          }
          return sendOAuthProtocolError(res, 429, error.code, error.description);
        }
        if (!limitCheck.allowed) {
          res.set('Retry-After', String(limitCheck.retryAfterSeconds));
          return sendOAuthProtocolError(
            res,
            429,
            'too_many_requests',
            'Limite de registros atingido. Tente novamente mais tarde.',
          );
        }
        activeLimiters.recordRegister(limitCheck);
        return sendOAuthProtocolError(res, error.status, error.code, error.description);
      }
      return sendOAuthProtocolError(res, 500, 'server_error', 'Não foi possível registrar o cliente.');
    }
  });

  router.post('/revoke', FORM_URLENCODED, (req, res) => {
    res.set('Cache-Control', 'no-store');

    const limit = activeLimiters.consumeRevoke(req);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return sendOAuthProtocolError(
        res,
        429,
        'too_many_requests',
        'Limite de revogações atingido. Tente novamente em instantes.',
      );
    }

    const authInfo = extractClientAuth(req);

    let expectedClientId = null;
    if (!authInfo.ok) {
      return sendOAuthProtocolError(res, authInfo.status, authInfo.error, authInfo.description, {
        basicHeader: authInfo.basicHeader,
      });
    }
    if (authInfo.methodUsed !== 'none' || authInfo.clientId) {
      const authResult = authenticateClient(controlDb, authInfo);
      if (!authResult.ok) {
        return sendOAuthProtocolError(res, authResult.status, authResult.error, authResult.description, {
          basicHeader: authResult.basicHeader,
        });
      }
      expectedClientId = authResult.client.client_id;
    }

    const token = formString(req.body, 'token');
    if (typeof token === 'string' && token) {
      revokeTokenByValue(controlDb, token, { expectedClientId, now });
    }
    return res.status(200).json({ ok: true });
  });

  router.get('/connections', requireSession, (req, res) => {
    try {
      const connections = listUserConnections(controlDb, req.oauthUser.id);
      return res.json({
        endpoint: mcpResource(),
        connections,
      });
    } catch (error) {
      return sendSessionStoreError(res, error, 'Não foi possível carregar suas conexões.');
    }
  });

  router.delete('/connections/:clientId', requireSession, (req, res) => {
    try {
      disconnectUserClient(controlDb, req.oauthUser.id, req.params.clientId, { now });
      return res.json({ ok: true });
    } catch (error) {
      return sendSessionStoreError(res, error, 'Não foi possível desconectar esta IA.');
    }
  });

  router.get('/connections/test', requireSession, (req, res) => {
    try {
      const lastCall = getLastMcpAuditForUser(controlDb, req.oauthUser.id);
      return res.json({
        ok: true,
        has_call: Boolean(lastCall),
        last_call: lastCall,
      });
    } catch (error) {
      return sendSessionStoreError(res, error, 'Não foi possível testar sua conexão agora.');
    }
  });

  return router;
}
