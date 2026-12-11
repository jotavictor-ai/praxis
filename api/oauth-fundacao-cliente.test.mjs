import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { MCP, MCP_ERRORS, MCP_REDIRECTS, errorBody, stubMcp } from '../e2e/mcp-stubs.js';

test('e2e/mcp-stubs.js traz exatamente os campos da FROZEN seção 3, os 7 erros e os 3 kinds de redirect', () => {
  // GET /api/oauth/requests/:id
  assert.deepEqual(Object.keys(MCP.request).sort(), [
    'account',
    'client',
    'csrf',
    'expires_at',
    'redirect',
    'requested_scopes',
  ]);
  // FROZEN 11.1 (revisão do Argos): client ganha kind e verified; redirect ganha display.
  assert.deepEqual(Object.keys(MCP.request.client).sort(), ['client_id_host', 'kind', 'name', 'verified']);
  assert.deepEqual(Object.keys(MCP.request.redirect).sort(), ['display', 'kind', 'label']);
  assert.deepEqual(Object.keys(MCP.request.account).sort(), ['display_name', 'is_owner']);
  assert.equal(MCP.requestNoScopes.requested_scopes, null);

  // Os 3 kinds de redirect
  assert.equal(MCP_REDIRECTS.https.kind, 'https');
  assert.ok(MCP_REDIRECTS.https.label);
  assert.equal(MCP_REDIRECTS.app.kind, 'app');
  assert.ok(MCP_REDIRECTS.app.label);
  assert.equal(MCP_REDIRECTS.loopback.kind, 'loopback');
  assert.equal(MCP_REDIRECTS.loopback.label, 'localhost');

  // POST /api/oauth/requests/:id/decision
  assert.match(MCP.decisionApprove.redirect, /[?&]code=/);
  assert.match(MCP.decisionApprove.redirect, /[?&]state=/);
  assert.match(MCP.decisionDeny.redirect, /[?&]error=access_denied/);
  assert.match(MCP.decisionDeny.redirect, /[?&]state=/);

  // GET /api/oauth/connections
  assert.deepEqual(Object.keys(MCP.connections).sort(), ['connections', 'endpoint']);
  assert.match(MCP.connections.endpoint, /\/api\/mcp$/);
  assert.ok(Array.isArray(MCP.connections.connections) && MCP.connections.connections.length > 0);
  for (const conn of MCP.connections.connections) {
    // FROZEN 11.1: cada conexão ganha host e verified.
    assert.deepEqual(Object.keys(conn).sort(), [
      'client_id',
      'created_at',
      'host',
      'last_used_at',
      'name',
      'scopes',
      'verified',
    ]);
    assert.ok(Array.isArray(conn.scopes));
  }

  // DELETE /api/oauth/connections/:clientId
  assert.deepEqual(MCP.disconnected, { ok: true });

  // Os 7 códigos de erro obrigatórios da F6 / FROZEN §3
  const expectedErrors = {
    invalid_scope: 400,
    demo_account: 403,
    mcp_not_enabled: 403,
    csrf_invalid: 403,
    request_not_found: 404,
    request_used: 409,
    request_expired: 410,
  };
  for (const [code, status] of Object.entries(expectedErrors)) {
    assert.equal(MCP_ERRORS[code]?.status, status, `status inesperado para ${code}`);
    assert.equal(MCP_ERRORS[code]?.body?.code, code, `code inesperado para ${code}`);
    assert.equal(typeof MCP_ERRORS[code]?.body?.error, 'string');
  }

  assert.deepEqual(errorBody('csrf_invalid', 'Erro'), { error: 'Erro', code: 'csrf_invalid' });
  assert.equal(typeof stubMcp, 'function');
});

test('src/api/praxisClient.js expõe oauth.{getRequest,decide,listConnections,disconnect} com caminhos e X-Praxis-CSRF da FROZEN seção 3', () => {
  const source = fs.readFileSync(
    new URL('../src/api/praxisClient.js', import.meta.url),
    'utf8',
  );

  assert.match(source, /\boauth\s*:\s*\{/);
  assert.match(source, /getRequest\s*:\s*\(id\)\s*=>\s*request\(`\/api\/oauth\/requests\/\$\{encodeURIComponent\(id\)\}`/);
  assert.match(source, /decide\s*:\s*\(id,\s*\{\s*approve,\s*scopes\s*\}/);
  assert.match(source, /\/api\/oauth\/requests\/\$\{encodeURIComponent\(id\)\}\/decision/);
  assert.match(source, /'X-Praxis-CSRF'/);
  assert.match(source, /listConnections\s*:\s*\(\)\s*=>\s*request\('\/api\/oauth\/connections'/);
  assert.match(source, /disconnect\s*:\s*\(clientId\)\s*=>\s*request\(`\/api\/oauth\/connections\/\$\{encodeURIComponent\(clientId\)\}`/);
});
