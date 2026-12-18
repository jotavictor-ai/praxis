import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyRedirectUri } from './lib/oauth/redirects.js';
import { isNavigableRedirect } from '../src/components/connect-ai/consentLogic.js';

// FROZEN 11.2 (revisão do Argos, achado M1): o servidor (classifyRedirectUri) e a tela (isNavigableRedirect)
// aplicam a mesma regra de retorno. As duas foram escritas por frentes diferentes; este teste da junção
// passa a tabela da FROZEN e casos extras pelas duas funções e exige o mesmo veredito.
// null = recusado.
const CASES = [
  // Tabela da FROZEN 11.2
  ['https://chatgpt.com/connector_platform_oauth_redirect', 'https'],
  ['http://127.0.0.1:33418/cb', 'loopback'],
  ['http://localhost:8080/cb', 'loopback'],
  ['cursor://oauth/cb', 'app'],
  ['com.example.app:/oauth2redirect', 'app'],
  ['microsoft-edge:https://evil.example/cb', null],
  ['x-safari-https://evil.example/cb', null],
  ['ms-msdt:id', null],
  ['search-ms:query=x', null],
  ['view-source:https://evil.example/', null],
  ['jar:https://evil.example/a.jar!/', null],
  ['intent://evil.example/', null],
  ['googlechrome://evil.example/', null],
  ['myapp://cb', null],
  ['javascript:alert(1)', null],
  ['http://evil.example/cb', null],
  // Extras da junção
  ['http://[::1]:8080/cb', 'loopback'],
  ['HTTP://127.0.0.1:1/x', 'loopback'],
  ['vscode://vscode.github-authentication/did-authenticate', 'app'],
  ['microsoft.edge:/cb', null], // domínio invertido, mas começa com prefixo proibido
  ['chrome.extension:/cb', null],
  ['edge.browser:/cb', null],
  ['http://localhost.evil.example/cb', null],
  ['http://127.0.0.1.nip.io/cb', null],
  ['https://user:senha@chatgpt.com/cb', null],
  ['data:text/html,oi', null],
  ['file:///etc/passwd', null],
  ['https://chatgpt.com/cb#frag', null],
  // FROZEN 12.8 (reteste do Argos, achado N8): domínio invertido não vale para x- e vnd.
  ['x-apple.systempreferences:com.apple.preference', null],
  ['vnd.youtube://watch', null],
  ['com.example.app:/cb?x=1', 'app'],
  ['https://evil.example:8443/cb', 'https'],
  // I-4 (reteste 2 do Argos): userinfo em esquema de app recusado no servidor e na tela
  ['com.evil.app://user@chatgpt.com/cb', null],
  ['com.evil.app://user:senha@chatgpt.com/cb', null],
  ['cursor://user@chatgpt.com/cb', null],
];

function withCode(uri) {
  return `${uri}${uri.includes('?') ? '&' : '?'}code=x&state=y`;
}

test('FROZEN 11.2: servidor e tela dão o mesmo veredito para cada retorno', () => {
  for (const [uri, expected] of CASES) {
    const server = classifyRedirectUri(uri);
    const serverKind = server.ok ? server.kind : null;
    assert.equal(serverKind, expected, `servidor: ${uri}`);
    if (!uri.includes('#')) {
      assert.equal(isNavigableRedirect(withCode(uri)), expected !== null, `tela: ${withCode(uri)}`);
    } else {
      assert.equal(isNavigableRedirect(uri), false, `tela: ${uri}`);
    }
  }
});
