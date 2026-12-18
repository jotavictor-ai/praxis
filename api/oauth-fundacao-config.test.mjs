import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAccountAllowed,
  mcpEnabled,
  mcpResource,
  publicOrigin,
  requireMcpEnabled,
  SCOPES_SUPPORTED,
} from './lib/oauth/config.js';
import { TERMS_VERSION } from './lib/legal.js';

function withEnv(t, entries) {
  const prev = {};
  for (const [key, value] of Object.entries(entries)) {
    prev[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('mcpEnabled só liga quando PRAXIS_MCP é exatamente 1 e reage a trocas no ambiente', (t) => {
  withEnv(t, { PRAXIS_MCP: undefined });
  assert.equal(mcpEnabled(), false);

  for (const off of ['', '0', 'false', 'true', 'yes', '2', '10']) {
    process.env.PRAXIS_MCP = off;
    assert.equal(mcpEnabled(), false, `valor "${off}" não deve ligar PRAXIS_MCP`);
  }

  process.env.PRAXIS_MCP = '1';
  assert.equal(mcpEnabled(), true);

  process.env.PRAXIS_MCP = '0';
  assert.equal(mcpEnabled(), false);
});

test('publicOrigin e mcpResource usam padrão, removem barra final e leem o ambiente a cada chamada', (t) => {
  withEnv(t, { PRAXIS_PUBLIC_ORIGIN: undefined });
  assert.equal(publicOrigin(), 'https://onepraxis.app');
  assert.equal(mcpResource(), 'https://onepraxis.app/api/mcp');

  process.env.PRAXIS_PUBLIC_ORIGIN = 'https://onepraxis.app/';
  assert.equal(publicOrigin(), 'https://onepraxis.app');
  assert.equal(mcpResource(), 'https://onepraxis.app/api/mcp');

  process.env.PRAXIS_PUBLIC_ORIGIN = 'http://127.0.0.1:4179///';
  assert.equal(publicOrigin(), 'http://127.0.0.1:4179');
  assert.equal(mcpResource(), 'http://127.0.0.1:4179/api/mcp');

  process.env.PRAXIS_PUBLIC_ORIGIN = 'http://127.0.0.1:4179';
  assert.equal(publicOrigin(), 'http://127.0.0.1:4179');
  assert.equal(mcpResource(), 'http://127.0.0.1:4179/api/mcp');

  process.env.PRAXIS_PUBLIC_ORIGIN = '   ';
  assert.equal(publicOrigin(), 'https://onepraxis.app');
});

test('SCOPES_SUPPORTED mantém os 9 escopos esperados (incluindo finance:write)', () => {
  assert.deepEqual([...SCOPES_SUPPORTED], [
    'routine:read',
    'routine:write',
    'offline_access',
    'finance:read',
    'business:read',
    'business:write',
    'crm:read',
    'governance:read',
    'finance:write',
  ]);
  assert.equal(Object.isFrozen(SCOPES_SUPPORTED), true);
});

test('isAccountAllowed respeita owner (padrão), all, lista de ids e sempre recusa conta demo', (t) => {
  withEnv(t, { PRAXIS_MCP_ACCOUNTS: undefined });

  const owner = { id: 'owner-1', legacy_owner: 1, is_demo: 0 };
  const memberA = { id: 'user-a', legacy_owner: 0, is_demo: 0, terms_version: TERMS_VERSION };
  const memberB = { id: 'user-b', legacy_owner: 0, is_demo: 0, terms_version: TERMS_VERSION };
  const memberNoTerms = { id: 'user-c', legacy_owner: 0, is_demo: 0, terms_version: null };
  const demoUser = { id: 'demo-1', legacy_owner: 0, is_demo: 1, terms_version: TERMS_VERSION };
  const inconsistentDemoOwner = { id: 'owner-demo', legacy_owner: 1, is_demo: 1 };

  // Padrão (owner)
  assert.equal(isAccountAllowed(owner), true);
  assert.equal(isAccountAllowed(memberA), false);
  assert.equal(isAccountAllowed(demoUser), false);
  assert.equal(isAccountAllowed(inconsistentDemoOwner), false);
  assert.equal(isAccountAllowed(null), false);
  assert.equal(isAccountAllowed(undefined), false);

  // Explícito: owner
  process.env.PRAXIS_MCP_ACCOUNTS = 'owner';
  assert.equal(isAccountAllowed(owner), true);
  assert.equal(isAccountAllowed(memberA), false);
  assert.equal(isAccountAllowed(demoUser), false);
  assert.equal(isAccountAllowed(inconsistentDemoOwner), false);

  // Explícito: all (exige termos aceitos e recusa demo)
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';
  assert.equal(isAccountAllowed(owner), true);
  assert.equal(isAccountAllowed(memberA), true);
  assert.equal(isAccountAllowed(memberB), true);
  assert.equal(isAccountAllowed(memberNoTerms), false);
  assert.equal(isAccountAllowed(demoUser), false);
  assert.equal(isAccountAllowed(inconsistentDemoOwner), false);

  // Lista de ids (incluindo tentativa de listar a conta demo)
  process.env.PRAXIS_MCP_ACCOUNTS = ' user-a , demo-1, owner-demo ';
  assert.equal(isAccountAllowed(memberA), true);
  assert.equal(isAccountAllowed(memberB), false);
  assert.equal(isAccountAllowed(owner), false);
  assert.equal(isAccountAllowed(demoUser), false);
  assert.equal(isAccountAllowed(inconsistentDemoOwner), false);
});

test('requireMcpEnabled responde 404 not_found com no-store quando desligada e chama next quando ligada', (t) => {
  withEnv(t, { PRAXIS_MCP: undefined });

  let nextCalled = false;
  const headers = {};
  let statusCode = null;
  let jsonBody = null;
  const res = {
    set(key, value) { headers[key.toLowerCase()] = value; return this; },
    status(code) { statusCode = code; return this; },
    json(body) { jsonBody = body; return this; },
  };

  requireMcpEnabled({}, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(statusCode, 404);
  assert.deepEqual(jsonBody, { error: 'not_found' });
  assert.equal(headers['cache-control'], 'no-store');

  process.env.PRAXIS_MCP = '1';
  nextCalled = false;
  statusCode = null;
  jsonBody = null;
  requireMcpEnabled({}, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(statusCode, null);
  assert.equal(jsonBody, null);
});
