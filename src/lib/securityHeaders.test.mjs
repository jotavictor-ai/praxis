import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const config = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));

test('todas as páginas recebem proteção de enquadramento, tipos de arquivo e permissões do navegador', () => {
  const rule = config.headers.find(({ source }) => ['/(.*)', '/:path*'].includes(source));
  assert.ok(rule, 'falta uma política para todas as páginas');
  const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
  const permissions = headers['permissions-policy'].split(/,\s*/);
  for (const value of ['microphone=(self)', 'camera=()', 'geolocation=()']) assert.ok(permissions.includes(value));
  const csp = headers['content-security-policy'].split(/;\s*/);
  for (const value of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'"]) assert.ok(csp.includes(value));
  const report = headers['content-security-policy-report-only'].split(/;\s*/);
  assert.ok(report.includes("script-src 'self'"));
  assert.ok(report.includes("worker-src 'self'"));
  assert.ok(report.includes("font-src 'self' https://fonts.gstatic.com"));
  assert.ok(report.includes("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com"));
  const worker = config.headers.find(({ source }) => source === '/sw.js');
  assert.ok(worker.headers.some(({ key, value }) => key === 'Service-Worker-Allowed' && value === '/'));
});
