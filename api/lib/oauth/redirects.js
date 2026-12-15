/**
 * Validação, classificação e comparação de redirect_uri (FROZEN seções 7, 11.2 e 12.8, RFC 8252).
 */

const MAX_REDIRECT_URI_LENGTH = 2048;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F-\u009F\s]/;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*$/;
const REVERSE_DOMAIN_SCHEME_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

const FORBIDDEN_SCHEME_PREFIXES = Object.freeze([
  'ms-',
  'microsoft',
  'search-ms',
  'x-safari',
  'googlechrome',
  'firefox',
  'opera',
  'brave',
  'edge',
  'chrome',
  'moz-',
]);

const FORBIDDEN_EXACT_SCHEMES = new Set([
  'view-source',
  'jar',
  'intent',
  'res',
  'shell',
  'file',
  'smb',
  'javascript',
  'data',
  'vbscript',
  'blob',
  'about',
  'ws',
  'wss',
  'ftp',
  'mk',
  'its',
]);

const ALLOWED_APP_SCHEMES = new Set([
  'cursor',
  'vscode',
  'vscode-insiders',
  'windsurf',
  'zed',
  'raycast',
]);

function reject(reason) {
  return { ok: false, reason };
}

function isForbiddenScheme(scheme) {
  if (FORBIDDEN_EXACT_SCHEMES.has(scheme)) return true;
  for (const prefix of FORBIDDEN_SCHEME_PREFIXES) {
    if (scheme.startsWith(prefix)) return true;
  }
  return false;
}

export function classifyRedirectUri(uri) {
  if (typeof uri !== 'string' || uri.length === 0 || uri.length > MAX_REDIRECT_URI_LENGTH) {
    return reject('invalid_redirect_uri');
  }
  if (CONTROL_OR_SPACE_RE.test(uri)) {
    return reject('invalid_redirect_uri');
  }
  if (uri.includes('#')) {
    return reject('fragment_not_allowed');
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    return reject('invalid_redirect_uri');
  }

  if (parsed.hash) {
    return reject('fragment_not_allowed');
  }

  const scheme = parsed.protocol.endsWith(':')
    ? parsed.protocol.slice(0, -1).toLowerCase()
    : '';
  if (!SCHEME_RE.test(scheme)) {
    return reject('invalid_scheme');
  }

  // 1. Recusados sempre, antes de qualquer outra regra (FROZEN 11.2).
  if (isForbiddenScheme(scheme)) {
    return reject('forbidden_scheme');
  }

  // 2. https sem usuário e senha.
  if (scheme === 'https') {
    const host = parsed.hostname.toLowerCase();
    if (!host || parsed.username || parsed.password) {
      return reject('invalid_redirect_uri');
    }
    return { ok: true, kind: 'https', label: host };
  }

  // 3. http só com host de loopback.
  if (scheme === 'http') {
    const host = parsed.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(host) || parsed.username || parsed.password) {
      return reject('http_only_loopback');
    }
    return { ok: true, kind: 'loopback', label: 'localhost' };
  }

  // 4. Esquema próprio por lista de permissão (lista curta ou domínio invertido sem prefixo x-/vnd.; FROZEN 11.2 e 12.8).
  if (
    ALLOWED_APP_SCHEMES.has(scheme) ||
    (REVERSE_DOMAIN_SCHEME_RE.test(scheme) && !scheme.startsWith('x-') && !scheme.startsWith('vnd.'))
  ) {
    // I-4 (reteste 2): userinfo (`user@`) em esquema de app é recusado, como já é no https.
    if (parsed.username || parsed.password) {
      return reject('invalid_redirect_uri');
    }
    return { ok: true, kind: 'app', label: scheme };
  }

  // 5. O resto é recusado.
  return reject('forbidden_scheme');
}

export function matchRedirectUri(registeredUri, requestedUri) {
  const registered = classifyRedirectUri(registeredUri);
  if (!registered.ok) return false;
  const requested = classifyRedirectUri(requestedUri);
  if (!requested.ok) return false;

  if (registered.kind !== requested.kind) return false;

  if (registered.kind === 'loopback') {
    const regUrl = new URL(registeredUri);
    const reqUrl = new URL(requestedUri);
    return (
      regUrl.protocol === reqUrl.protocol &&
      regUrl.hostname.toLowerCase() === reqUrl.hostname.toLowerCase() &&
      regUrl.pathname === reqUrl.pathname &&
      regUrl.search === reqUrl.search
    );
  }

  return registeredUri === requestedUri;
}

export function findMatchingRedirectUri(registeredUris, requestedUri) {
  if (!Array.isArray(registeredUris) || typeof requestedUri !== 'string') {
    return null;
  }
  for (const registeredUri of registeredUris) {
    if (matchRedirectUri(registeredUri, requestedUri)) {
      return registeredUri;
    }
  }
  return null;
}

export function firstHttpsRedirectHost(redirectUris) {
  if (!Array.isArray(redirectUris)) return null;
  for (const uri of redirectUris) {
    const info = classifyRedirectUri(uri);
    if (info.ok && info.kind === 'https') {
      return info.label;
    }
  }
  return null;
}

export function formatRedirectDisplay(uri, redirectInfo = classifyRedirectUri(uri)) {
  if (!redirectInfo?.ok) return '';
  if (redirectInfo.kind === 'https') {
    return new URL(uri).host.toLowerCase();
  }
  if (redirectInfo.kind === 'loopback') return 'localhost';
  const parsed = new URL(uri);
  parsed.hash = '';
  return parsed.toString();
}
