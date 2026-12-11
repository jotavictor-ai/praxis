import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRedirectUri,
  findMatchingRedirectUri,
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
