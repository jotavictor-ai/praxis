import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_MODULES, MODULE_CATALOG } from '../../lib/modules.js';
import { buildDefaultOnboardingModulesMap, buildOnboardingModulesMap } from '../../lib/onboarding.js';
import {
  CONSENT_COPY,
  SCOPE_COPY,
  SCOPE_ORDER,
  classifyConsentError,
  computeGrantedScopes,
  formatRedirectDestination,
  getClientInitial,
  groupScopesByArea,
  isNavigableRedirect,
  resolveClientIdentity,
} from './consentLogic.js';

test('isNavigableRedirect segue a tabela inteira da FROZEN 11.2 (com ?code=x&state=y no fim)', () => {
  const allowed = [
    // Tabela da FROZEN 11.2
    'https://chatgpt.com/connector_platform_oauth_redirect?code=x&state=y',
    'http://127.0.0.1:33418/cb?code=x&state=y',
    'http://localhost:8080/cb?code=x&state=y',
    'cursor://oauth/cb?code=x&state=y',
    'com.example.app:/oauth2redirect?code=x&state=y',
    // Casos extras da regra 11.2 (IPv6 loopback e lista curta de apps)
    'http://[::1]:8080/cb?code=x&state=y',
    'vscode://oauth/cb?code=x&state=y',
    'vscode-insiders://oauth/cb?code=x&state=y',
    'windsurf://oauth/cb?code=x&state=y',
    'zed://oauth/cb?code=x&state=y',
    'raycast://oauth/cb?code=x&state=y',
    'HTTPS://chatgpt.com/cb?code=x&state=y',
    'COM.EXAMPLE.APP:/oauth2redirect?code=x&state=y',
  ];
  for (const url of allowed) {
    assert.equal(isNavigableRedirect(url), true, `deveria permitir: ${url}`);
  }

  const rejected = [
    // Tabela da FROZEN 11.2
    'microsoft-edge:https://evil.example/cb?code=x&state=y',
    'x-safari-https://evil.example/cb?code=x&state=y',
    'ms-msdt:id?code=x&state=y',
    'search-ms:query=x?code=x&state=y',
    'view-source:https://evil.example/?code=x&state=y',
    'jar:https://evil.example/a.jar!/?code=x&state=y',
    'intent://evil.example/?code=x&state=y',
    'googlechrome://evil.example/?code=x&state=y',
    'myapp://cb?code=x&state=y',
    'javascript:alert(1)?code=x&state=y',
    'javascript:alert(1)',
    'http://evil.example/cb?code=x&state=y',
    // Demais prefixos bloqueados antes de qualquer regra (inclusive com domínio invertido)
    'ms-app.example:/cb?code=x&state=y',
    'microsoft.app:/cb?code=x&state=y',
    'search-ms.app:/cb?code=x&state=y',
    'x-safari.app:/cb?code=x&state=y',
    'googlechrome.app:/cb?code=x&state=y',
    'firefox://open-url?url=https://evil.example&code=x&state=y',
    'firefox.app:/cb?code=x&state=y',
    'opera://open?code=x&state=y',
    'brave://open?code=x&state=y',
    'edge://open?code=x&state=y',
    'chrome://settings?code=x&state=y',
    'moz-extension://id/page?code=x&state=y',
    // Demais esquemas exatos proibidos na FROZEN 11.2
    'res://ieframe.dll/navcancl.htm?code=x&state=y',
    'shell:desktop?code=x&state=y',
    'file:///etc/passwd?code=x&state=y',
    'smb://evil.example/share?code=x&state=y',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'blob:https://onepraxis.app/x',
    'about:blank',
    'ws://evil.example/cb?code=x&state=y',
    'wss://evil.example/cb?code=x&state=y',
    'ftp://evil.example/cb?code=x&state=y',
    'mk:@MSITStore:evil.chm::/a.htm',
    'its:evil.chm::/a.htm',
    // Regras de segurança adicionais (credenciais, fragmento, loopback falso, caixa mista, inválidos)
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'MICROSOFT-EDGE:https://evil.example/cb?code=x&state=y',
    'https://user:pass@chatgpt.com/cb?code=x&state=y',
    'https://user@chatgpt.com/cb?code=x&state=y',
    'http://user@localhost:8080/cb?code=x&state=y',
    'http://localhost.evil.example/cb?code=x&state=y',
    'http://127.0.0.1.nip.io/cb?code=x&state=y',
    'https://chatgpt.com/cb?code=x&state=y#frag',
    'com..example:/cb?code=x&state=y',
    '',
    '   ',
    null,
    undefined,
    'não é endereço',
  ];
  for (const url of rejected) {
    assert.equal(isNavigableRedirect(url), false, `deveria recusar: ${String(url)}`);
  }
});

function coreOnlyModulesMap() {
  return Object.fromEntries(MODULE_CATALOG.map((mod) => [mod.id, Boolean(mod.core)]));
}

test('computeGrantedScopes segue FROZEN seção 6 nos quatro cenários de módulos e escopos', () => {
  // 1. Padrão do catálogo (financas, negocios e crm ligados)
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: DEFAULT_ENABLED_MODULES,
      isOwner: true,
      requestedScopes: null,
    }),
    [
      'routine:read',
      'routine:write',
      'finance:read',
      'finance:write',
      'business:read',
      'business:write',
      'crm:read',
      'governance:read',
      'offline_access',
    ],
  );

  // Padrão do catálogo para conta não titular: sem crm:read nem governance:read (só legacy)
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: DEFAULT_ENABLED_MODULES,
      isOwner: false,
      requestedScopes: null,
    }),
    [
      'routine:read',
      'routine:write',
      'finance:read',
      'finance:write',
      'business:read',
      'business:write',
      'offline_access',
    ],
  );

  // 2. Conta nova depois do onboarding (padrão do onboarding: só foco + sempre ligados)
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: buildDefaultOnboardingModulesMap(),
      isOwner: false,
      requestedScopes: null,
    }),
    ['routine:read', 'routine:write', 'offline_access'],
  );

  // Conta nova depois do onboarding com finanças selecionado
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: buildOnboardingModulesMap(['foco', 'financas']),
      isOwner: false,
      requestedScopes: null,
    }),
    ['routine:read', 'routine:write', 'finance:read', 'finance:write', 'offline_access'],
  );

  // 3. Só o núcleo (hoje, habitos-tarefas, configuracoes)
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: coreOnlyModulesMap(),
      isOwner: false,
      requestedScopes: null,
    }),
    ['routine:read', 'routine:write', 'offline_access'],
  );

  // Só o núcleo na conta titular ainda inclui governance:read
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: coreOnlyModulesMap(),
      isOwner: true,
      requestedScopes: null,
    }),
    ['routine:read', 'routine:write', 'governance:read', 'offline_access'],
  );

  // 4. requested_scopes parcial corta pela interseção mantendo a ordem do COPY
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: DEFAULT_ENABLED_MODULES,
      isOwner: true,
      requestedScopes: ['offline_access', 'crm:read', 'routine:read'],
    }),
    ['routine:read', 'crm:read', 'offline_access'],
  );

  // requested_scopes com escopo que a conta não usa é filtrado fora
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: buildOnboardingModulesMap(['foco', 'financas']),
      isOwner: false,
      requestedScopes: ['routine:read', 'finance:read', 'business:write', 'governance:read'],
    }),
    ['routine:read', 'finance:read'],
  );

  // Interseção vazia: IA só pediu partes que a conta não usa
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: coreOnlyModulesMap(),
      isOwner: false,
      requestedScopes: ['finance:read', 'crm:read', 'governance:read'],
    }),
    [],
  );

  // requested_scopes desconhecido também gera interseção vazia
  assert.deepEqual(
    computeGrantedScopes({
      enabledModules: DEFAULT_ENABLED_MODULES,
      isOwner: true,
      requestedScopes: ['unknown:scope'],
    }),
    [],
  );
});

test('formatRedirectDestination usa redirect.display e cai em label quando display faltar', () => {
  assert.equal(
    formatRedirectDestination({ kind: 'https', label: 'chatgpt.com', display: 'chatgpt.com' }),
    'Depois de permitir, você volta para chatgpt.com.',
  );
  assert.equal(
    formatRedirectDestination({ kind: 'https', label: 'evil.example', display: 'evil.example' }),
    'Depois de permitir, você volta para evil.example.',
  );
  assert.equal(
    formatRedirectDestination({ kind: 'https', label: 'chatgpt.com' }),
    'Depois de permitir, você volta para chatgpt.com.',
  );
  assert.equal(
    formatRedirectDestination({
      kind: 'app',
      label: 'com.example.app',
      display: 'com.example.app:/oauth2redirect',
    }),
    'Depois de permitir, você volta para o app com.example.app:/oauth2redirect.',
  );
  assert.equal(
    formatRedirectDestination({ kind: 'app', label: 'cursor' }),
    'Depois de permitir, você volta para o app cursor.',
  );
  assert.equal(
    formatRedirectDestination({ kind: 'app', label: 'cursor', display: '   ' }),
    'Depois de permitir, você volta para o app cursor.',
  );
  assert.equal(
    formatRedirectDestination({ kind: 'loopback', label: 'localhost', display: 'localhost' }),
    'Depois de permitir, você volta para um programa no seu computador.',
  );
  assert.equal(
    formatRedirectDestination(null),
    'Depois de permitir, você volta para um programa no seu computador.',
  );
});

test('resolveClientIdentity distingue IA verificada e não verificada (inclusive com verified ausente)', () => {
  // IA verificada (ChatGPT)
  assert.deepEqual(
    resolveClientIdentity({
      name: 'ChatGPT',
      kind: 'cimd',
      verified: true,
      client_id_host: 'chatgpt.com',
    }),
    {
      verified: true,
      declaredName: 'ChatGPT',
      title: 'ChatGPT quer acessar sua conta',
      notice: null,
      badge: 'chatgpt.com',
      approvedMessage: 'Pronto. Voltando para ChatGPT.',
      cancelledMessage: 'Conexão cancelada. Voltando para ChatGPT.',
    },
  );

  // DCR que se diz ChatGPT com retorno evil.example (verified: false)
  assert.deepEqual(
    resolveClientIdentity({
      name: 'ChatGPT',
      kind: 'dcr',
      verified: false,
      client_id_host: 'evil.example',
    }),
    {
      verified: false,
      declaredName: 'ChatGPT',
      title: 'Uma IA não verificada quer acessar sua conta',
      notice:
        'Ela se apresenta como ChatGPT, mas o Praxis não confirma quem ela é. Só permita se foi você que pediu essa conexão agora.',
      badge: 'Não verificada',
      approvedMessage: 'Pronto. Voltando para a sua IA.',
      cancelledMessage: 'Conexão cancelada. Voltando para a sua IA.',
    },
  );

  // Campo verified ausente ou não-booleano: sempre tratado como não verificada (falha fechada)
  for (const unverifiedClient of [
    { name: 'ChatGPT', client_id_host: 'chatgpt.com' },
    { name: 'ChatGPT', verified: undefined, client_id_host: 'chatgpt.com' },
    { name: 'ChatGPT', verified: null, client_id_host: 'chatgpt.com' },
    { name: 'ChatGPT', verified: 'true', client_id_host: 'chatgpt.com' },
    { name: 'ChatGPT', verified: 1, client_id_host: 'chatgpt.com' },
  ]) {
    const resolved = resolveClientIdentity(unverifiedClient);
    assert.equal(resolved.verified, false);
    assert.equal(resolved.title, 'Uma IA não verificada quer acessar sua conta');
    assert.equal(resolved.badge, 'Não verificada');
    assert.equal(
      resolved.notice,
      'Ela se apresenta como ChatGPT, mas o Praxis não confirma quem ela é. Só permita se foi você que pediu essa conexão agora.',
    );
    assert.equal(resolved.approvedMessage, 'Pronto. Voltando para a sua IA.');
    assert.equal(resolved.cancelledMessage, 'Conexão cancelada. Voltando para a sua IA.');
  }

  // DCR sem host e sem nome cai no nome reserva
  const fallback = resolveClientIdentity({ name: '   ', kind: 'dcr', verified: false, client_id_host: null });
  assert.equal(fallback.verified, false);
  assert.equal(fallback.declaredName, 'Aplicativo IA');
  assert.equal(
    fallback.notice,
    'Ela se apresenta como Aplicativo IA, mas o Praxis não confirma quem ela é. Só permita se foi você que pediu essa conexão agora.',
  );
});

test('classifyConsentError mapeia os 7 códigos de erro da FROZEN seção 3 e falhas genéricas', () => {
  assert.equal(
    classifyConsentError({ status: 403, body: { code: 'demo_account' } }),
    'demo_account',
  );
  assert.equal(
    classifyConsentError({ status: 403, body: { code: 'mcp_not_enabled' } }),
    'mcp_not_enabled',
  );
  assert.equal(
    classifyConsentError({ status: 410, body: { code: 'request_expired' } }),
    'request_expired',
  );
  assert.equal(
    classifyConsentError({ status: 409, body: { code: 'request_used' } }),
    'request_expired',
  );
  assert.equal(
    classifyConsentError({ status: 404, body: { code: 'request_not_found' } }),
    'request_not_found',
  );
  assert.equal(
    classifyConsentError({ status: 403, body: { code: 'csrf_invalid' } }),
    'submit_failed',
  );
  assert.equal(
    classifyConsentError({ status: 400, body: { code: 'invalid_scope' } }),
    'submit_failed',
  );
  assert.equal(
    classifyConsentError({ status: 500, body: { error: 'Erro interno' } }),
    'submit_failed',
  );
  assert.equal(
    classifyConsentError(new Error('Falha de rede')),
    'submit_failed',
  );
});

test('getClientInitial extrai inicial maiúscula segura sem depender de logo', () => {
  assert.equal(getClientInitial('ChatGPT'), 'C');
  assert.equal(getClientInitial('  claude desktop'), 'C');
  assert.equal(getClientInitial('águia'), 'Á');
  assert.equal(getClientInitial(''), 'I');
  assert.equal(getClientInitial(null), 'I');
});

test('todos os textos de C1 seguem COPY.md, sem travessão e sem pronome tu', () => {
  assert.deepEqual(SCOPE_ORDER, [
    'routine:read',
    'routine:write',
    'finance:read',
    'finance:write',
    'business:read',
    'business:write',
    'crm:read',
    'governance:read',
    'offline_access',
  ]);
  for (const scope of SCOPE_ORDER) {
    assert.ok(SCOPE_COPY[scope], `falta texto para ${scope}`);
  }

  assert.equal(CONSENT_COPY.unverifiedTitle, 'Uma IA não verificada quer acessar sua conta');
  assert.equal(CONSENT_COPY.unverifiedBadge, 'Não verificada');
  assert.equal(
    CONSENT_COPY.unverifiedNotice('ChatGPT'),
    'Ela se apresenta como ChatGPT, mas o Praxis não confirma quem ela é. Só permita se foi você que pediu essa conexão agora.',
  );
  assert.equal(CONSENT_COPY.approvedUnverified, 'Pronto. Voltando para a sua IA.');
  assert.equal(CONSENT_COPY.cancelledUnverified, 'Conexão cancelada. Voltando para a sua IA.');

  const allGroups = groupScopesByArea(SCOPE_ORDER);
  const allStrings = [
    ...Object.values(SCOPE_COPY),
    ...allGroups.flatMap((g) => [g.title, g.detail]),
    CONSENT_COPY.verifiedBadge,
    CONSENT_COPY.title('ChatGPT'),
    CONSENT_COPY.unverifiedTitle,
    CONSENT_COPY.unverifiedBadge,
    CONSENT_COPY.unverifiedNotice('ChatGPT'),
    CONSENT_COPY.subtitle,
    CONSENT_COPY.accountLine('João Victor'),
    CONSENT_COPY.signOut,
    CONSENT_COPY.scopesHeading,
    CONSENT_COPY.forbiddenLine,
    CONSENT_COPY.allow,
    CONSENT_COPY.cancel,
    CONSENT_COPY.submitting,
    CONSENT_COPY.approved('ChatGPT'),
    CONSENT_COPY.cancelled('ChatGPT'),
    CONSENT_COPY.approvedUnverified,
    CONSENT_COPY.cancelledUnverified,
    CONSENT_COPY.errors.demo_account.title,
    CONSENT_COPY.errors.demo_account.body,
    CONSENT_COPY.errors.demo_account.cta,
    CONSENT_COPY.errors.mcp_not_enabled.title,
    CONSENT_COPY.errors.mcp_not_enabled.cta,
    CONSENT_COPY.errors.request_expired.title,
    CONSENT_COPY.errors.request_expired.body,
    CONSENT_COPY.errors.request_not_found.title,
    CONSENT_COPY.errors.request_not_found.body,
    CONSENT_COPY.errors.submit_failed.message,
    CONSENT_COPY.errors.submit_failed.cta,
    CONSENT_COPY.errors.no_access.title,
    CONSENT_COPY.errors.no_access.cta,
  ].join('\n');

  assert.equal(/[\u2014\u2013]/.test(allStrings), false, 'nenhum travessão permitido');
  assert.equal(/\btu\b/i.test(allStrings), false, 'nunca usar pronome tu');
  assert.equal(CONSENT_COPY.allow, 'Permitir');
  assert.equal(CONSENT_COPY.cancel, 'Agora não');
});

test('groupScopesByArea agrupa permissões por área em português claro sem jargão técnico', () => {
  const full = groupScopesByArea([
    'routine:read',
    'routine:write',
    'finance:read',
    'finance:write',
    'business:read',
    'business:write',
    'offline_access',
  ]);
  assert.deepEqual(
    full.map((g) => [g.id, g.title]),
    [
      ['routine', 'Ver e organizar suas tarefas e hábitos'],
      ['finance', 'Ver e lançar suas finanças'],
      ['business', 'Ver e atualizar seus negócios e conteúdo'],
      ['connection', 'Manter a conexão ativa'],
    ],
  );

  const readOnly = groupScopesByArea(['routine:read', 'finance:read']);
  assert.deepEqual(
    readOnly.map((g) => [g.id, g.title]),
    [
      ['routine', 'Ver suas tarefas e hábitos'],
      ['finance', 'Ver suas finanças'],
    ],
  );
  assert.deepEqual(readOnly.flatMap((g) => g.scopes), ['routine:read', 'finance:read']);
});

test('isNavigableRedirect segue a tabela nova da FROZEN 12.8 e recusa x- e vnd.', () => {
  const allowed128 = [
    // Linhas aceitas da tabela da FROZEN 12.8 (com code e state no fim)
    'com.example.app:/cb?x=1&code=x&state=y',
    'https://evil.example:8443/cb?code=x&state=y',
    // Domínio invertido que contém x- ou vnd. no meio (não começa com o prefixo) e vnd sem ponto
    'com.x-example.app:/cb?code=x&state=y',
    'com.vnd.app:/cb?code=x&state=y',
    'vndapp.example:/cb?code=x&state=y',
  ];
  for (const url of allowed128) {
    assert.equal(isNavigableRedirect(url), true, `deveria permitir: ${url}`);
  }

  const rejected128 = [
    // Linhas recusadas da tabela da FROZEN 12.8 (com ?code=x&state=y no fim)
    'x-apple.systempreferences:com.apple.preference?code=x&state=y',
    'vnd.youtube://watch?code=x&state=y',
    // Variantes de x- e vnd. (maiúsculas, com pontos extras, sem ponto)
    'X-APPLE.SYSTEMPREFERENCES:com.apple.preference?code=x&state=y',
    'VND.YOUTUBE://watch?code=x&state=y',
    'x-custom.app:/cb?code=x&state=y',
    'x-custom://cb?code=x&state=y',
    'vnd.com.example.app:/cb?code=x&state=y',
  ];
  for (const url of rejected128) {
    assert.equal(isNavigableRedirect(url), false, `deveria recusar: ${url}`);
  }

  // formatRedirectDestination preserva query no app e porta no https (FROZEN 12.8)
  assert.equal(
    formatRedirectDestination({
      kind: 'app',
      label: 'com.example.app',
      display: 'com.example.app:/cb?x=1',
    }),
    'Depois de permitir, você volta para o app com.example.app:/cb?x=1.',
  );
  assert.equal(
    formatRedirectDestination({
      kind: 'https',
      label: 'evil.example',
      display: 'evil.example:8443',
    }),
    'Depois de permitir, você volta para evil.example:8443.',
  );
  const longAppDisplay =
    'com.example.app:/oauth2redirect?x=1&y=2&tenant=abcdefghijklmnopqrstuvwxyz0123456789abcdefghij';
  assert.equal(
    formatRedirectDestination({
      kind: 'app',
      label: 'com.example.app',
      display: longAppDisplay,
    }),
    `Depois de permitir, você volta para o app ${longAppDisplay}.`,
  );
});
