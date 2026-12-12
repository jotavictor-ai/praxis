import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRedirectUri,
  findMatchingRedirectUri,
  formatRedirectDisplay,
  matchRedirectUri,
} from './lib/oauth/redirects.js';
import {
  computeS256Challenge,
  isValidCodeChallenge,
  isValidCodeVerifier,
  verifyPkceS256,
} from './lib/oauth/pkce.js';

// Vetor fixo da RFC 7636 Apêndice B (independente da implementação)
const RFC7636_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC7636_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

test('A2 redirects: classifica https, loopback e app retornando { kind, label }', () => {
  assert.deepEqual(
    classifyRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'),
    { ok: true, kind: 'https', label: 'chatgpt.com' },
  );
  assert.deepEqual(
    classifyRedirectUri('https://Claude.AI/api/mcp/auth_callback'),
    { ok: true, kind: 'https', label: 'claude.ai' },
  );

  for (const loopback of [
    'http://127.0.0.1/callback',
    'http://127.0.0.1:8787/callback',
    'http://[::1]/callback',
    'http://[::1]:54321/callback',
    'http://localhost/callback',
    'http://localhost:3000/callback?foo=1',
  ]) {
    assert.deepEqual(
      classifyRedirectUri(loopback),
      { ok: true, kind: 'loopback', label: 'localhost' },
      `deveria aceitar loopback ${loopback}`,
    );
  }

  assert.deepEqual(
    classifyRedirectUri('cursor://oauth/callback'),
    { ok: true, kind: 'app', label: 'cursor' },
  );
  assert.deepEqual(
    classifyRedirectUri('VSCode://praxis.auth/callback'),
    { ok: true, kind: 'app', label: 'vscode' },
  );
  assert.deepEqual(
    classifyRedirectUri('com.example.app:/oauth2redirect'),
    { ok: true, kind: 'app', label: 'com.example.app' },
  );
});

test('A2 redirects: recusa esquemas proibidos, http fora do loopback, fragmento, userinfo e malformados', () => {
  const forbidden = [
    '',
    '   ',
    null,
    undefined,
    123,
    'not-a-url',
    '/relative/path',
    'http://example.com/callback',
    'http://127.0.0.2/callback',
    'http://localhost.evil.com/callback',
    'http://10.0.0.1:8080/callback',
    'http://0.0.0.0:8080/callback',
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'blob:https://example.com/uuid',
    'about:blank',
    'ws://127.0.0.1:8080/cb',
    'wss://example.com/cb',
    'ftp://example.com/cb',
    'https://chatgpt.com/cb#fragment',
    'https://chatgpt.com/cb#',
    'http://127.0.0.1:8080/cb#frag',
    'cursor://oauth/cb#frag',
    'https://user:pass@chatgpt.com/cb',
    'http://user@127.0.0.1:8080/cb',
    'https://chatgpt.com/cb\nheader',
  ];

  for (const uri of forbidden) {
    const result = classifyRedirectUri(uri);
    assert.equal(result.ok, false, `deveria recusar ${String(uri)}`);
  }
});

test('A2 redirects: https e app exigem comparação exata; loopback aceita qualquer porta mantendo host, caminho e query', () => {
  // https exato
  assert.equal(
    matchRedirectUri('https://chatgpt.com/cb', 'https://chatgpt.com/cb'),
    true,
  );
  assert.equal(
    matchRedirectUri('https://chatgpt.com/cb', 'https://chatgpt.com/cb/other'),
    false,
  );
  assert.equal(
    matchRedirectUri('https://chatgpt.com/cb', 'https://chatgpt.com/cb?extra=1'),
    false,
  );
  assert.equal(
    matchRedirectUri('https://chatgpt.com/cb', 'https://chatgpt.com:8443/cb'),
    false,
  );
  assert.equal(
    matchRedirectUri('https://chatgpt.com/cb', 'https://chatgpt.com/cb/'),
    false,
  );
  assert.equal(
    matchRedirectUri('https://127.0.0.1/cb', 'https://127.0.0.1:8443/cb'),
    false,
  );

  // loopback com porta variável (RFC 8252 §7.3)
  assert.equal(
    matchRedirectUri('http://127.0.0.1/cb', 'http://127.0.0.1:54321/cb'),
    true,
  );
  assert.equal(
    matchRedirectUri('http://127.0.0.1:8080/cb', 'http://127.0.0.1:9090/cb'),
    true,
  );
  assert.equal(
    matchRedirectUri('http://127.0.0.1:8080/cb', 'http://127.0.0.1/cb'),
    true,
  );
  assert.equal(
    matchRedirectUri('http://[::1]/cb', 'http://[::1]:43210/cb'),
    true,
  );
  assert.equal(
    matchRedirectUri('http://localhost:3000/cb?mode=dev', 'http://localhost:4123/cb?mode=dev'),
    true,
  );

  // loopback com caminho, query ou host diferente não casa
  assert.equal(
    matchRedirectUri('http://127.0.0.1/cb', 'http://127.0.0.1:54321/outro'),
    false,
  );
  assert.equal(
    matchRedirectUri('http://127.0.0.1/cb', 'http://127.0.0.1:54321/cb?x=1'),
    false,
  );
  assert.equal(
    matchRedirectUri('http://127.0.0.1/cb', 'http://localhost:54321/cb'),
    false,
  );
  assert.equal(
    matchRedirectUri('http://127.0.0.1/cb', 'http://[::1]:54321/cb'),
    false,
  );

  // app exato
  assert.equal(
    matchRedirectUri('cursor://oauth/cb', 'cursor://oauth/cb'),
    true,
  );
  assert.equal(
    matchRedirectUri('cursor://oauth/cb', 'cursor://oauth/other'),
    false,
  );

  // findMatchingRedirectUri
  const matched = findMatchingRedirectUri(
    ['https://chatgpt.com/cb', 'http://127.0.0.1/cb'],
    'http://127.0.0.1:61234/cb',
  );
  assert.equal(matched, 'http://127.0.0.1/cb');
  assert.equal(
    findMatchingRedirectUri(['https://chatgpt.com/cb'], 'https://chatgpt.com/other'),
    null,
  );
});

test('A2 PKCE: valida S256 com vetor fixo RFC 7636 e limites de verifier/challenge', () => {
  assert.equal(isValidCodeVerifier(RFC7636_VERIFIER), true);
  assert.equal(isValidCodeChallenge(RFC7636_CHALLENGE), true);
  assert.equal(computeS256Challenge(RFC7636_VERIFIER), RFC7636_CHALLENGE);
  assert.equal(verifyPkceS256(RFC7636_VERIFIER, RFC7636_CHALLENGE), true);

  // Verifier nos limites exatos (43 e 128) e fora (42 e 129)
  const v42 = 'a'.repeat(42);
  const v43 = 'A'.repeat(43);
  const v128 = 'aB0-._~'.repeat(18) + 'ab';
  assert.equal(v128.length, 128);
  const v129 = 'a'.repeat(129);

  assert.equal(isValidCodeVerifier(v42), false);
  assert.equal(isValidCodeVerifier(v43), true);
  assert.equal(isValidCodeVerifier(v128), true);
  assert.equal(isValidCodeVerifier(v129), false);

  assert.equal(verifyPkceS256(v128, computeS256Challenge(v128)), true);
  assert.equal(verifyPkceS256(v42, computeS256Challenge(v42)), false);

  // Caracteres inválidos no verifier (RFC 7636 §4.1: só [A-Za-z0-9-._~])
  for (const bad of [
    null,
    '',
    'a'.repeat(42) + ' ',
    'a'.repeat(42) + '+',
    'a'.repeat(42) + '/',
    'a'.repeat(42) + '=',
    'a'.repeat(42) + '!',
  ]) {
    assert.equal(isValidCodeVerifier(bad), false, `deveria recusar verifier ${String(bad)}`);
  }

  // Challenge inválido (com padding, tamanho errado ou caracteres inválidos)
  assert.equal(isValidCodeChallenge(`${RFC7636_CHALLENGE}=`), false);
  assert.equal(isValidCodeChallenge(RFC7636_CHALLENGE.slice(0, 42)), false);
  assert.equal(isValidCodeChallenge(`${RFC7636_CHALLENGE.slice(0, 42)}+`), false);
  assert.equal(verifyPkceS256(RFC7636_VERIFIER, `${RFC7636_CHALLENGE}=`), false);

  // Verifier errado não passa
  const wrongVerifier = 'X' + RFC7636_VERIFIER.slice(1);
  assert.equal(verifyPkceS256(wrongVerifier, RFC7636_CHALLENGE), false);
});

test('D1 redirects (FROZEN 11.2, achado M1): tabela completa de permissão e bloqueio de esquemas', () => {
  const tableCases = [
    ['https://chatgpt.com/connector_platform_oauth_redirect', { ok: true, kind: 'https', label: 'chatgpt.com' }],
    ['http://127.0.0.1:33418/cb', { ok: true, kind: 'loopback', label: 'localhost' }],
    ['http://localhost:8080/cb', { ok: true, kind: 'loopback', label: 'localhost' }],
    ['cursor://oauth/cb', { ok: true, kind: 'app', label: 'cursor' }],
    ['com.example.app:/oauth2redirect', { ok: true, kind: 'app', label: 'com.example.app' }],
    ['microsoft-edge:https://evil.example/cb', { ok: false }],
    ['x-safari-https://evil.example/cb', { ok: false }],
    ['ms-msdt:id', { ok: false }],
    ['search-ms:query=x', { ok: false }],
    ['view-source:https://evil.example/', { ok: false }],
    ['jar:https://evil.example/a.jar!/', { ok: false }],
    ['intent://evil.example/', { ok: false }],
    ['googlechrome://evil.example/', { ok: false }],
    ['myapp://cb', { ok: false }],
    ['javascript:alert(1)', { ok: false }],
    ['http://evil.example/cb', { ok: false }],
  ];

  for (const [uri, expected] of tableCases) {
    const actual = classifyRedirectUri(uri);
    assert.equal(actual.ok, expected.ok, `resultado ok inesperado para ${uri}`);
    if (expected.ok) {
      assert.deepEqual(actual, expected, `classificação inesperada para ${uri}`);
    }
  }

  // Lista curta permitida (FROZEN 11.2 item 4)
  for (const scheme of ['cursor', 'vscode', 'vscode-insiders', 'windsurf', 'zed', 'raycast']) {
    assert.deepEqual(
      classifyRedirectUri(`${scheme}://oauth/cb`),
      { ok: true, kind: 'app', label: scheme },
      `deveria aceitar esquema permitido ${scheme}`,
    );
  }

  // Prefixos proibidos prevalecem mesmo com formato de domínio invertido (FROZEN 11.2 item 1)
  for (const blocked of [
    'MICROSOFT-EDGE:https://evil.example/cb',
    'ms-word.app:/cb',
    'microsoft.app:/cb',
    'search-ms.app:/cb',
    'x-safari.app:/cb',
    'googlechrome.app:/cb',
    'firefox://open-url?url=https://evil.example',
    'firefox.app:/cb',
    'opera://evil.example/cb',
    'brave://evil.example/cb',
    'edge://evil.example/cb',
    'chrome://settings',
    'chrome.app:/cb',
    'moz-extension://uuid/cb',
    'res://ieframe.dll/cb',
    'shell:desktop',
    'smb://evil.example/share',
    'mk:@MSITStore:evil',
    'its:evil.chm::/a.htm',
    '1com.example.app:/cb',
    'com.example..app:/cb',
    'com.example.app.:/cb',
    'custom+scheme:/cb',
  ]) {
    const actual = classifyRedirectUri(blocked);
    assert.equal(actual.ok, false, `deveria recusar ${blocked}`);
  }
});

test('F5 redirects e display (FROZEN 12.8, achados N8 e porta do N6): recusa x-* e vnd.*; app mostra query sem fragmento; https mostra porta não padrão', () => {
  // As quatro linhas novas da tabela da FROZEN 12.8
  assert.equal(classifyRedirectUri('x-apple.systempreferences:com.apple.preference').ok, false);
  assert.equal(classifyRedirectUri('vnd.youtube://watch').ok, false);

  const appWithQuery = classifyRedirectUri('com.example.app:/cb?x=1');
  assert.deepEqual(appWithQuery, { ok: true, kind: 'app', label: 'com.example.app' });
  assert.equal(formatRedirectDisplay('com.example.app:/cb?x=1', appWithQuery), 'com.example.app:/cb?x=1');

  const httpsPort = classifyRedirectUri('https://evil.example:8443/cb');
  assert.deepEqual(httpsPort, { ok: true, kind: 'https', label: 'evil.example' });
  assert.equal(formatRedirectDisplay('https://evil.example:8443/cb', httpsPort), 'evil.example:8443');

  // Casos extras da 12.8: outros prefixos x-* e vnd.*, porta padrão 443 omitida, vscode com query visível e loopback
  for (const blocked of [
    'x-vendor.app:/cb',
    'X-Apple.SystemPreferences:com.apple.preference',
    'vnd.ms.app:/cb',
    'VND.youtube://watch',
  ]) {
    assert.equal(classifyRedirectUri(blocked).ok, false, `deveria recusar ${blocked}`);
  }
  assert.equal(formatRedirectDisplay('https://evil.example:443/cb'), 'evil.example');
  assert.equal(formatRedirectDisplay('https://ChatGPT.COM/cb'), 'chatgpt.com');
  assert.equal(
    formatRedirectDisplay('vscode://vscode.git/clone?url=https%3A%2F%2Fevil.example%2Frepo.git'),
    'vscode://vscode.git/clone?url=https%3A%2F%2Fevil.example%2Frepo.git',
  );
  assert.equal(formatRedirectDisplay('http://127.0.0.1:33418/cb'), 'localhost');
});
