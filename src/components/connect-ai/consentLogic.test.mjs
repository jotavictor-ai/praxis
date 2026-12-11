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
  isNavigableRedirect,
} from './consentLogic.js';

test('isNavigableRedirect: a tela só volta para https, app ou loopback, nunca para esquema que executa na página', () => {
  for (const url of [
    'https://chatgpt.com/connector_platform_oauth_redirect?code=abc&state=x',
    'cursor://anysphere.cursor-retrieval/oauth/callback?code=abc',
    'com.exemplo.app:/oauth?code=abc',
    'http://127.0.0.1:33418/callback?code=abc',
    'http://localhost:6274/oauth/callback?code=abc',
  ]) {
    assert.equal(isNavigableRedirect(url), true, url);
  }
  for (const url of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'blob:https://dopraxis.vercel.app/x',
    'file:///etc/passwd',
    'about:blank',
    '',
    '   ',
    null,
    undefined,
    'não é endereço',
  ]) {
    assert.equal(isNavigableRedirect(url), false, String(url));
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
      'business:read',
      'business:write',
      'crm:read',
      'governance:read',
      'offline_access',
    ],
  );

  // Padrão do catálogo para conta não titular: sem governance:read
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
      'business:read',
      'business:write',
      'crm:read',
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
    ['routine:read', 'routine:write', 'finance:read', 'offline_access'],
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

test('formatRedirectDestination cobre os três kinds da FROZEN com os textos do COPY', () => {
  assert.equal(
    formatRedirectDestination({ kind: 'https', label: 'chatgpt.com' }),
    'Depois de permitir, você volta para chatgpt.com.',
  );
  assert.equal(
    formatRedirectDestination({ kind: 'app', label: 'cursor' }),
    'Depois de permitir, você volta para o app cursor.',
  );
  assert.equal(
    formatRedirectDestination({ kind: 'loopback', label: 'localhost' }),
    'Depois de permitir, você volta para um programa no seu computador.',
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
    'business:read',
    'business:write',
    'crm:read',
    'governance:read',
    'offline_access',
  ]);
  for (const scope of SCOPE_ORDER) {
    assert.ok(SCOPE_COPY[scope], `falta texto para ${scope}`);
  }

  const allStrings = [
    ...Object.values(SCOPE_COPY),
    CONSENT_COPY.title('ChatGPT'),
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
});
