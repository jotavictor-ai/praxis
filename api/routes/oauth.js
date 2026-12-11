/**
 * Rotas OAuth 2.1 (/api/oauth/*).
 * Assinatura compatível com server.js: createOAuthRouter({ controlDb, now, ...opções de teste }).
 */
import { Router } from 'express';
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
  buildRedirectUrl,
  createAuthorizationRequest,
  decideAuthorizationRequest,
  loadUserById,
  OAuthStoreError,
  openAuthorizationRequest,
  registerDcrClient,
  resolveClient,
} from '../lib/oauth/store.js';

const SUPPORTED_SCOPE_SET = new Set(SCOPES_SUPPORTED);
const MAX_STATE_LENGTH = 512;

function notImplemented(_req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(501).json({ error: 'not_implemented' });
}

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
  res.type('text/html; charset=utf-8');
  return res.status(status).send(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Praxis · Conexão de IA</title></head><body data-error-code="${safeCode}"><h1>Não foi possível iniciar a conexão</h1><p>${safeMessage}</p></body></html>`,
  );
}

function redirectWithOAuthError(res, redirectUri, error, description, state) {
  res.set('Cache-Control', 'no-store');
  const location = buildRedirectUrl(redirectUri, {
    error,
    error_description: description,
    ...(state ? { state } : {}),
  });
  return res.redirect(302, location);
}

function singleQueryString(query, key) {
  const value = query?.[key];
  if (value === undefined) return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false, value: '' };
  return { ok: true, value };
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
} = {}) {
  const router = Router();
  const activeLimiters = limiters || createOAuthLimiters({ now });
  const requireSession = createSessionGuard(controlDb, now);

  router.use(requireMcpEnabled);

  router.get('/authorize', async (req, res) => {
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

    let client;
    try {
      client = await resolveClient(controlDb, clientId, { now, fetchCimd });
    } catch (error) {
      if (error instanceof CimdError) {
        return sendAuthorizeErrorPage(res, 400, 'invalid_client', 'Não foi possível validar o documento da IA.');
      }
      return sendAuthorizeErrorPage(res, 400, 'invalid_client', 'Não foi possível validar o cliente.');
    }

    if (!client) {
      return sendAuthorizeErrorPage(res, 400, 'invalid_client', 'Cliente OAuth não encontrado.');
    }

    const matchedRedirect = findMatchingRedirectUri(client.redirect_uris, redirectUri);
    if (!matchedRedirect) {
      return sendAuthorizeErrorPage(res, 400, 'invalid_redirect_uri', 'Endereço de retorno não registrado para este cliente.');
    }

    // A partir daqui o retorno foi validado: erros voltam ao cliente pela redirect_uri com state.
    const stateParam = singleQueryString(req.query, 'state');
    const safeState = stateParam.ok && stateParam.value.length <= MAX_STATE_LENGTH ? stateParam.value : '';
    if (!stateParam.ok || stateParam.value.length > MAX_STATE_LENGTH) {
      return redirectWithOAuthError(res, redirectUri, 'invalid_request', 'Parâmetro state inválido.', '');
    }

    const responseTypeParam = singleQueryString(req.query, 'response_type');
    if (!responseTypeParam.ok || !responseTypeParam.value) {
      return redirectWithOAuthError(res, redirectUri, 'invalid_request', 'response_type é obrigatório.', safeState);
    }
    if (responseTypeParam.value !== 'code') {
      return redirectWithOAuthError(res, redirectUri, 'unsupported_response_type', 'Apenas response_type=code é suportado.', safeState);
    }

    const targetResource = mcpResource();
    const resourceParam = singleQueryString(req.query, 'resource');
    if (!resourceParam.ok) {
      return redirectWithOAuthError(res, redirectUri, 'invalid_target', 'Parâmetro resource inválido.', safeState);
    }
    if (resourceParam.value && resourceParam.value !== targetResource) {
      return redirectWithOAuthError(res, redirectUri, 'invalid_target', 'Recurso solicitado não corresponde a este servidor MCP.', safeState);
    }

    const challengeMethodParam = singleQueryString(req.query, 'code_challenge_method');
    const challengeParam = singleQueryString(req.query, 'code_challenge');
    if (!challengeMethodParam.ok || challengeMethodParam.value !== 'S256') {
      return redirectWithOAuthError(res, redirectUri, 'invalid_request', 'PKCE exige code_challenge_method=S256.', safeState);
    }
    if (!challengeParam.ok || !isValidCodeChallenge(challengeParam.value)) {
      return redirectWithOAuthError(res, redirectUri, 'invalid_request', 'code_challenge ausente ou inválido.', safeState);
    }

    const scopeParam = singleQueryString(req.query, 'scope');
    if (!scopeParam.ok) {
      return redirectWithOAuthError(res, redirectUri, 'invalid_scope', 'Parâmetro scope inválido.', safeState);
    }
    let normalizedScope = null;
    if (scopeParam.value.trim()) {
      const requested = scopeParam.value.trim().split(/\s+/).filter(Boolean);
      const unique = [];
      const seen = new Set();
      for (const s of requested) {
        if (!SUPPORTED_SCOPE_SET.has(s)) {
          return redirectWithOAuthError(res, redirectUri, 'invalid_scope', 'Um ou mais escopos solicitados não são suportados.', safeState);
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
    });

    return res.redirect(302, `/conectar-ia/autorizar?pedido=${encodeURIComponent(pending.id)}`);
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

  router.post('/token', notImplemented);

  router.post('/register', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const limit = activeLimiters.consumeRegister(req);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({
        error: 'too_many_requests',
        error_description: 'Limite de registros atingido. Tente novamente mais tarde.',
      });
    }

    try {
      const { response } = registerDcrClient(controlDb, req.body, { now });
      return res.status(201).json(response);
    } catch (error) {
      if (error instanceof OAuthStoreError) {
        return res.status(error.status).json({
          error: error.code,
          error_description: error.description,
        });
      }
      return res.status(500).json({
        error: 'server_error',
        error_description: 'Não foi possível registrar o cliente.',
      });
    }
  });

  router.post('/revoke', notImplemented);
  router.get('/connections', notImplemented);
  router.delete('/connections/:clientId', notImplemented);

  return router;
}
