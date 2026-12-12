import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  OAuthMetadataSchema,
  OAuthProtectedResourceMetadataSchema,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import { SCOPES_SUPPORTED } from './lib/oauth/config.js';
import { createWellKnownRouter } from './routes/wellKnown.js';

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

async function startWellKnownApp(t) {
  const app = express();
  app.use('/.well-known', createWellKnownRouter());
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

test('A1: rotas de descoberta respondem 404 com no-store quando PRAXIS_MCP está desligada', async (t) => {
  withEnv(t, { PRAXIS_MCP: undefined, PRAXIS_PUBLIC_ORIGIN: 'https://dopraxis.vercel.app' });
  const base = await startWellKnownApp(t);

  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/mcp',
    '/.well-known/oauth-authorization-server',
    '/.well-known/openid-configuration',
  ]) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 404, `${path} deveria dar 404`);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { error: 'not_found' });
  }
});

test('A1: oauth-protected-resource responde igual nos dois caminhos com FROZEN §3 e max-age=300', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: 'https://dopraxis.vercel.app' });
  const base = await startWellKnownApp(t);

  const expected = {
    resource: 'https://dopraxis.vercel.app/api/mcp',
    authorization_servers: ['https://dopraxis.vercel.app'],
    scopes_supported: [...SCOPES_SUPPORTED],
    bearer_methods_supported: ['header'],
    resource_name: 'Praxis',
  };

  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/mcp',
  ]) {
    const res = await fetch(`${base}${path}`, {
      headers: {
        host: 'malicioso.exemplo',
        'x-forwarded-host': 'malicioso.exemplo',
        'x-forwarded-proto': 'http',
      },
    });
    assert.equal(res.status, 200, `${path} deveria dar 200`);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const body = await res.json();
    assert.deepEqual(body, expected);
    assert.equal(OAuthProtectedResourceMetadataSchema.safeParse(body).success, true);
  }
});

test('A1: oauth-authorization-server e openid-configuration devolvem o mesmo documento da FROZEN §3', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: 'https://dopraxis.vercel.app/' });
  const base = await startWellKnownApp(t);

  const expected = {
    issuer: 'https://dopraxis.vercel.app',
    authorization_endpoint: 'https://dopraxis.vercel.app/api/oauth/authorize',
    token_endpoint: 'https://dopraxis.vercel.app/api/oauth/token',
    registration_endpoint: 'https://dopraxis.vercel.app/api/oauth/register',
    revocation_endpoint: 'https://dopraxis.vercel.app/api/oauth/revoke',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [...SCOPES_SUPPORTED],
    client_id_metadata_document_supported: true,
    // FROZEN 11.6 (RFC 9207): anuncia suporte ao parâmetro iss na resposta de autorização.
    authorization_response_iss_parameter_supported: true,
  };

  const resOauth = await fetch(`${base}/.well-known/oauth-authorization-server`, {
    headers: { 'x-forwarded-host': 'malicioso.exemplo' },
  });
  const resOidc = await fetch(`${base}/.well-known/openid-configuration`, {
    headers: { 'x-forwarded-host': 'malicioso.exemplo' },
  });

  assert.equal(resOauth.status, 200);
  assert.equal(resOidc.status, 200);
  assert.equal(resOauth.headers.get('cache-control'), 'public, max-age=300');
  assert.equal(resOidc.headers.get('cache-control'), 'public, max-age=300');

  const bodyOauth = await resOauth.json();
  const bodyOidc = await resOidc.json();
  assert.deepEqual(bodyOauth, expected);
  assert.deepEqual(bodyOidc, bodyOauth);
  assert.equal(OAuthMetadataSchema.safeParse(bodyOauth).success, true);
});

test('A1: acompanha PRAXIS_PUBLIC_ORIGIN dinamicamente sem depender de Host ou X-Forwarded-*', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: 'http://127.0.0.1:4179' });
  const base = await startWellKnownApp(t);

  const res1 = await fetch(`${base}/.well-known/oauth-authorization-server`);
  const body1 = await res1.json();
  assert.equal(body1.issuer, 'http://127.0.0.1:4179');
  assert.equal(body1.token_endpoint, 'http://127.0.0.1:4179/api/oauth/token');

  process.env.PRAXIS_PUBLIC_ORIGIN = 'https://staging.exemplo';
  const res2 = await fetch(`${base}/.well-known/oauth-protected-resource`);
  const body2 = await res2.json();
  assert.equal(body2.resource, 'https://staging.exemplo/api/mcp');
  assert.deepEqual(body2.authorization_servers, ['https://staging.exemplo']);
});
