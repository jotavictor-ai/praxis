// B4 na borda: o middleware da Vercel põe x-praxis-origin só em /api/* e só com o segredo no env.
import assert from 'node:assert/strict';
import test from 'node:test';
import middleware, { ORIGIN_HEADER, withOriginHeader } from '../../middleware.js';

const req = (url, headers = {}) => new Request(url, { headers: { host: new URL(url).host, ...headers } });

test('sem segredo: nada muda (comportamento de hoje)', () => {
  assert.equal(withOriginHeader(req('https://praxis-abc123-jotaai.vercel.app/api/tasks'), ''), undefined);
  assert.equal(withOriginHeader(req('https://praxis-abc123-jotaai.vercel.app/api/tasks'), undefined), undefined);
  assert.equal(withOriginHeader(req('https://praxis-abc123-jotaai.vercel.app/api/tasks'), '   '), undefined);
});

test('com segredo: /api/* segue com o cabeçalho e os cabeçalhos originais preservados', () => {
  const res = withOriginHeader(req('https://onepraxis.app/api/tasks?x=1', { cookie: 'praxis_sid=abc', 'x-praxis-origin': 'forjado' }), 's3gredo');
  assert.ok(res instanceof Response);
  assert.equal(res.headers.get('x-middleware-next'), '1');
  assert.equal(res.headers.get(`x-middleware-request-${ORIGIN_HEADER}`), 's3gredo', 'o valor do cliente é trocado pelo segredo');
  assert.equal(res.headers.get('x-middleware-request-cookie'), 'praxis_sid=abc');
  const keys = res.headers.get('x-middleware-override-headers').split(',');
  assert.ok(keys.includes(ORIGIN_HEADER) && keys.includes('cookie') && keys.includes('host'));
});

test('com segredo: fora de /api não injeta (Landing, assets, .well-known)', () => {
  for (const path of ['/', '/entrar', '/assets/index-x.js', '/.well-known/oauth-protected-resource', '/apix']) {
    assert.equal(withOriginHeader(req(`https://onepraxis.app${path}`), 's3gredo'), undefined, path);
  }
  assert.ok(withOriginHeader(req('https://onepraxis.app/API/tasks'), 's3gredo'), 'caixa alta também é /api');
});

test('www.onepraxis.app redireciona 308 para o apex mantendo o caminho', () => {
  const res = middleware(req('https://www.onepraxis.app/termos?a=1'));
  assert.equal(res.status, 308);
  assert.equal(res.headers.get('location'), 'https://onepraxis.app/termos?a=1');
});

test('sem env na Vercel, o middleware padrão não toca em /api', () => {
  const before = process.env.PRAXIS_ORIGIN_SECRET;
  delete process.env.PRAXIS_ORIGIN_SECRET;
  try {
    assert.equal(middleware(req('https://praxis-abc123-jotaai.vercel.app/api/tasks')), undefined);
    process.env.PRAXIS_ORIGIN_SECRET = 'do-env';
    assert.equal(middleware(req('https://praxis-abc123-jotaai.vercel.app/api/tasks')).headers.get(`x-middleware-request-${ORIGIN_HEADER}`), 'do-env');
  } finally {
    if (before === undefined) delete process.env.PRAXIS_ORIGIN_SECRET; else process.env.PRAXIS_ORIGIN_SECRET = before;
  }
});
