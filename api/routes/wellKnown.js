/**
 * Rotas de descoberta OAuth 2.1 / MCP (montadas em /.well-known).
 * Documentos conforme FROZEN seção 3; endereços saem sempre de publicOrigin().
 */
import { Router } from 'express';
import {
  mcpResource,
  publicOrigin,
  requireMcpEnabled,
  SCOPES_SUPPORTED,
} from '../lib/oauth/config.js';

const DISCOVERY_CACHE_CONTROL = 'public, max-age=300';

function buildProtectedResourceDocument() {
  const origin = publicOrigin();
  return {
    resource: mcpResource(),
    authorization_servers: [origin],
    scopes_supported: [...SCOPES_SUPPORTED],
    bearer_methods_supported: ['header'],
    resource_name: 'Praxis',
  };
}

function buildAuthorizationServerDocument() {
  const origin = publicOrigin();
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/api/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [...SCOPES_SUPPORTED],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

function sendProtectedResource(_req, res) {
  res.set('Cache-Control', DISCOVERY_CACHE_CONTROL);
  return res.json(buildProtectedResourceDocument());
}

function sendAuthorizationServer(_req, res) {
  res.set('Cache-Control', DISCOVERY_CACHE_CONTROL);
  return res.json(buildAuthorizationServerDocument());
}

export function createWellKnownRouter({ controlDb: _controlDb, now: _now = () => Date.now() } = {}) {
  const router = Router();
  router.use(requireMcpEnabled);

  router.get('/oauth-protected-resource', sendProtectedResource);
  router.get('/oauth-protected-resource/api/mcp', sendProtectedResource);
  router.get('/oauth-authorization-server', sendAuthorizationServer);
  router.get('/openid-configuration', sendAuthorizationServer);

  return router;
}
