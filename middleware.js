/**
 * Middleware da Vercel (roda antes do vercel.json):
 * 1. Redirect de host: www.onepraxis.app → apex onepraxis.app.
 * 2. B4 (trava de origem, FROZEN 12.8): com PRAXIS_ORIGIN_SECRET no env da Vercel, todo pedido /api/* sai
 *    para a API com o cabeçalho x-praxis-origin = segredo. Sem o env, não faz nada (comportamento de hoje).
 *    O segredo nunca vai para o git nem para o vercel.json; o navegador não vê o cabeçalho (é de pedido).
 */
export const config = {
  matcher: '/:path*',
};

const CANONICAL_HOST = 'onepraxis.app';
export const ORIGIN_HEADER = 'x-praxis-origin';

function isApiPath(pathname) {
  const path = String(pathname || '').toLowerCase();
  return path === '/api' || path.startsWith('/api/');
}

/**
 * Mesma forma do next({ request: { headers } }) de @vercel/functions: x-middleware-next segue para o
 * vercel.json (rewrite para a API) com os cabeçalhos de pedido trocados pela lista inteira abaixo.
 * Devolve undefined quando não há segredo ou o caminho não é da API.
 */
export function withOriginHeader(request, secret) {
  const value = String(secret ?? '').trim();
  if (!value) return undefined;
  if (!isApiPath(new URL(request.url).pathname)) return undefined;
  const upstream = new Headers(request.headers);
  upstream.set(ORIGIN_HEADER, value);
  const headers = new Headers({ 'x-middleware-next': '1' });
  const keys = [];
  for (const [key, headerValue] of upstream) {
    headers.set(`x-middleware-request-${key}`, headerValue);
    keys.push(key);
  }
  headers.set('x-middleware-override-headers', keys.join(','));
  return new Response(null, { headers });
}

function readSecret() {
  try {
    return globalThis.process?.env?.PRAXIS_ORIGIN_SECRET;
  } catch {
    return undefined;
  }
}

export default function middleware(request) {
  const host = (request.headers.get('host') || '').split(':')[0].toLowerCase();
  // A Praxis responde só em onepraxis.app (15/12/2026). Os *.vercel.app do projeto ficam atrás da
  // proteção de deploy da Vercel; www.onepraxis.app vira o apex aqui e no vercel.json.
  if (host === 'www.onepraxis.app') {
    const url = new URL(request.url);
    url.hostname = CANONICAL_HOST;
    url.protocol = 'https:';
    return Response.redirect(url, 308);
  }
  return withOriginHeader(request, readSecret());
}
