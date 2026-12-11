import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const API_HOST = 'https://openclaw-nbqk.srv1571554.hstgr.cloud/praxis-api';
const EXPECTED_WELL_KNOWN_REWRITES = [
  {
    source: '/.well-known/oauth-protected-resource',
    destination: `${API_HOST}/.well-known/oauth-protected-resource`,
  },
  {
    source: '/.well-known/oauth-protected-resource/:path*',
    destination: `${API_HOST}/.well-known/oauth-protected-resource/:path*`,
  },
  {
    source: '/.well-known/oauth-authorization-server',
    destination: `${API_HOST}/.well-known/oauth-authorization-server`,
  },
  {
    source: '/.well-known/openid-configuration',
    destination: `${API_HOST}/.well-known/openid-configuration`,
  },
];

test('F5: vercel.json repassa os quatro caminhos /.well-known/ para a API antes da regra do SPA, sem mexer em headers/CSP', () => {
  const vercel = JSON.parse(
    fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'),
  );

  const rewrites = vercel.rewrites;
  assert.ok(Array.isArray(rewrites));

  const spaIndex = rewrites.findIndex(
    (rule) => rule.source === '/((?!assets/).*)' && rule.destination === '/index.html',
  );
  assert.ok(spaIndex > 0, 'regra do SPA não encontrada em vercel.json');

  const apiIndex = rewrites.findIndex(
    (rule) => rule.source === '/api/(.*)' && rule.destination === `${API_HOST}/api/$1`,
  );
  assert.ok(apiIndex >= 0 && apiIndex < spaIndex, 'repasse de /api/(.*) deve ficar antes do SPA');

  for (const expected of EXPECTED_WELL_KNOWN_REWRITES) {
    const idx = rewrites.findIndex(
      (rule) => rule.source === expected.source && rule.destination === expected.destination,
    );
    assert.ok(idx >= 0, `falta repasse em vercel.json para ${expected.source} -> ${expected.destination}`);
    assert.ok(idx < spaIndex, `repasse ${expected.source} precisa vir antes da regra do SPA`);
  }

  // Headers e CSP intactos
  const globalHeaders = vercel.headers?.find((entry) => entry.source === '/(.*)')?.headers || [];
  const csp = globalHeaders.find((h) => h.key === 'Content-Security-Policy')?.value || '';
  assert.match(csp, /form-action 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(globalHeaders.length, 4);
});

test('F5: scripts/e2e-local-stack.mjs repassa os mesmos caminhos /.well-known/ para a API', () => {
  const source = fs.readFileSync(
    new URL('../scripts/e2e-local-stack.mjs', import.meta.url),
    'utf8',
  );

  for (const expectedPath of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/',
    '/.well-known/oauth-authorization-server',
    '/.well-known/openid-configuration',
  ]) {
    assert.equal(
      source.includes(expectedPath),
      true,
      `scripts/e2e-local-stack.mjs deve repassar ${expectedPath} para a API`,
    );
  }
});
