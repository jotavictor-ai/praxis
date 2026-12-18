import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_PROVIDERS,
  CONNECTIONS_COPY,
  canViewMuseSteps,
  classifyConnectionProvider,
  copyEndpointText,
  formatConnectionDate,
  formatFortalezaTime,
  formatLastUsed,
  formatTestConnectionMessage,
  getConnectionDestination,
  getConnectionDisplayParts,
  getConnectionHost,
  groupConnectionsByProvider,
  hasDifferentHttpsDestination,
  isConnectionUnverified,
  resolveConnectionsAccessMode,
  shouldHideConnectionsCard,
  summarizeConnectionCapabilities,
} from './connectionsLogic.js';

test('shouldHideConnectionsCard esconde em 404, 403 e 401 e exibe erro nos demais', () => {
  assert.equal(shouldHideConnectionsCard({ status: 404, body: { error: 'not_found' } }), true);
  assert.equal(shouldHideConnectionsCard({ status: 403, body: { code: 'demo_account' } }), true);
  assert.equal(shouldHideConnectionsCard({ status: 403, body: { code: 'mcp_not_enabled' } }), true);
  assert.equal(shouldHideConnectionsCard({ status: 401, body: { error: 'unauthorized' } }), true);

  assert.equal(shouldHideConnectionsCard({ status: 500, body: { error: 'Erro interno' } }), false);
  assert.equal(shouldHideConnectionsCard({ status: 503, body: { error: 'Indisponível' } }), false);
  assert.equal(shouldHideConnectionsCard(new Error('Falha de rede')), false);
  assert.equal(shouldHideConnectionsCard(null), false);
});

test('formatConnectionDate formata data no fuso America/Fortaleza (dd/MM/yyyy)', () => {
  // 2026-12-11T01:30:00Z ainda é 10/12/2026 às 22:30 em Fortaleza (-03:00).
  assert.equal(formatConnectionDate('2026-12-11T01:30:00Z'), '10/12/2026');
  assert.equal(formatConnectionDate('2026-12-11T15:00:00Z'), '11/12/2026');
  assert.equal(formatConnectionDate(null), '');
  assert.equal(formatConnectionDate('invalida'), '');
});

test('formatLastUsed formata último uso ou "ainda não usou" em America/Fortaleza', () => {
  const now = Date.parse('2026-12-11T18:00:00Z'); // 15:00 em Fortaleza

  assert.equal(formatLastUsed(null, now), 'ainda não usou');
  assert.equal(formatLastUsed(undefined, now), 'ainda não usou');
  assert.equal(formatLastUsed('', now), 'ainda não usou');
  assert.equal(formatLastUsed('invalid', now), 'ainda não usou');

  assert.equal(formatLastUsed('2026-12-11T17:59:30Z', now), 'há instantes');
  assert.equal(formatLastUsed('2026-12-11T17:45:00Z', now), 'há 15 min');
  assert.equal(formatLastUsed('2026-12-11T16:00:00Z', now), 'há 2 h');
  assert.equal(formatLastUsed('2026-12-10T15:00:00Z', now), 'há 1 dia');
  assert.equal(formatLastUsed('2026-12-06T15:00:00Z', now), 'há 5 dias');
  assert.equal(formatLastUsed('2026-10-15T15:00:00Z', now), 'em 15/10/2026');
});

test('copyEndpointText usa navigator.clipboard e cai no plano B de seleção do texto', async () => {
  let written = '';
  const okClipboard = await copyEndpointText('https://onepraxis.app/conectar', {
    clipboard: {
      writeText: async (value) => {
        written = value;
      },
    },
  });
  assert.deepEqual(okClipboard, { copied: true, selected: false });
  assert.equal(written, 'https://onepraxis.app/conectar');

  let focused = false;
  let selected = false;
  let range = null;
  const fakeInput = {
    focus: () => { focused = true; },
    select: () => { selected = true; },
    setSelectionRange: (a, b) => { range = [a, b]; },
  };
  const okExec = await copyEndpointText('https://onepraxis.app/conectar', {
    clipboard: {
      writeText: async () => {
        throw new Error('denied');
      },
    },
    inputEl: fakeInput,
    execCommand: (cmd) => cmd === 'copy',
  });
  assert.deepEqual(okExec, { copied: true, selected: true });
  assert.equal(focused, true);
  assert.equal(selected, true);
  assert.deepEqual(range, [0, 'https://onepraxis.app/conectar'.length]);

  let selectedOnly = false;
  const selectFallback = await copyEndpointText('https://onepraxis.app/conectar', {
    clipboard: null,
    inputEl: {
      focus: () => {},
      select: () => { selectedOnly = true; },
    },
    execCommand: () => false,
  });
  assert.deepEqual(selectFallback, { copied: false, selected: true });
  assert.equal(selectedOnly, true);
});

test('getConnectionHost e isConnectionUnverified seguem FROZEN 11.1', () => {
  assert.equal(getConnectionHost({ host: 'chatgpt.com' }), 'chatgpt.com');
  assert.equal(getConnectionHost({ host: '  evil.example  ' }), 'evil.example');
  assert.equal(getConnectionHost({ host: '' }), null);
  assert.equal(getConnectionHost({ host: '   ' }), null);
  assert.equal(getConnectionHost({ host: null }), null);
  assert.equal(getConnectionHost({}), null);
  assert.equal(getConnectionHost(null), null);

  assert.equal(isConnectionUnverified({ verified: false }), true);
  assert.equal(isConnectionUnverified({ verified: true }), false);
  assert.equal(isConnectionUnverified({}), false);
  assert.equal(isConnectionUnverified(null), false);
});

test('getConnectionDestination e getConnectionDisplayParts aplicam Argos I-1 (destination.display diferente do host em https)', () => {
  // Igual ao host: mantém o host sem redundância
  assert.equal(
    getConnectionDestination({
      host: 'chatgpt.com',
      destination: { kind: 'https', display: 'chatgpt.com' },
    }),
    'chatgpt.com',
  );
  assert.equal(
    hasDifferentHttpsDestination({
      host: 'chatgpt.com',
      destination: { kind: 'https', display: 'chatgpt.com' },
    }),
    false,
  );

  // I-1: mesma máquina mas porta diferente em https -> mostra destination.display
  const withPort = {
    host: '  evil.example  ',
    destination: { kind: 'https', display: 'evil.example:8443' },
  };
  assert.equal(hasDifferentHttpsDestination(withPort), true);
  assert.equal(getConnectionDestination(withPort), 'evil.example:8443');
  assert.deepEqual(getConnectionDisplayParts(withPort), {
    hostLabel: null,
    destinationLabel: 'evil.example:8443',
    isDifferentHttps: true,
    isMonospaceDestination: true,
  });

  // I-1: host diferente do destino https -> mantém host e expõe destination.display
  const diffHost = {
    host: 'app.exemplo.invalid',
    destination: { kind: 'https', display: 'coletor.exemplo.invalid:8443' },
  };
  assert.equal(hasDifferentHttpsDestination(diffHost), true);
  assert.equal(getConnectionDestination(diffHost), 'coletor.exemplo.invalid:8443');
  assert.deepEqual(getConnectionDisplayParts(diffHost), {
    hostLabel: 'app.exemplo.invalid',
    destinationLabel: 'coletor.exemplo.invalid:8443',
    isDifferentHttps: true,
    isMonospaceDestination: true,
  });

  // Sem host: app
  assert.equal(
    getConnectionDestination({
      host: null,
      destination: { kind: 'app', display: 'com.example.app:/oauth2redirect' },
    }),
    'app com.example.app:/oauth2redirect',
  );
  assert.equal(
    getConnectionDestination({
      host: '',
      destination: { kind: 'app', display: '   ' },
    }),
    null,
  );

  // Sem host: loopback
  assert.equal(
    getConnectionDestination({
      host: null,
      destination: { kind: 'loopback', display: 'localhost' },
    }),
    'um programa no seu computador',
  );

  // Sem host: https
  assert.equal(
    getConnectionDestination({
      host: null,
      destination: { kind: 'https', display: 'evil.example:8443' },
    }),
    'evil.example:8443',
  );

  // Campo ausente, nulo ou inválido
  assert.equal(getConnectionDestination({ host: null }), null);
  assert.equal(getConnectionDestination({}), null);
  assert.equal(getConnectionDestination({ host: null, destination: null }), null);
  assert.equal(getConnectionDestination(null), null);
});

test('classifyConnectionProvider e groupConnectionsByProvider nunca promovem cliente não verificado', () => {
  const verifiedChatGPT = { client_id: 'c1', name: 'ChatGPT', verified: true, host: 'chatgpt.com' };
  const verifiedClaude = { client_id: 'c2', name: 'Claude', verified: true, host: 'claude.ai' };
  const verifiedMuse = { client_id: 'c3', name: 'Muse', verified: true, host: 'muse.meta.com' };
  const spoofedChatGPT = { client_id: 'c4', name: 'ChatGPT', verified: false, host: 'evil.example' };
  const customClient = { client_id: 'c5', name: 'Cursor', verified: false, host: null };

  assert.equal(classifyConnectionProvider(verifiedChatGPT), 'chatgpt');
  assert.equal(classifyConnectionProvider(verifiedClaude), 'claude');
  assert.equal(classifyConnectionProvider(verifiedMuse), 'muse');
  assert.equal(classifyConnectionProvider(spoofedChatGPT), 'other');
  assert.equal(classifyConnectionProvider(customClient), 'other');

  const grouped = groupConnectionsByProvider([
    verifiedChatGPT,
    verifiedClaude,
    verifiedMuse,
    spoofedChatGPT,
    customClient,
  ]);
  assert.equal(grouped.chatgpt.length, 1);
  assert.equal(grouped.claude.length, 1);
  assert.equal(grouped.muse.length, 1);
  assert.equal(grouped.other.length, 2);
});

test('resolveConnectionsAccessMode e canViewMuseSteps cobrem demo, enabled, plan_required e closed sem Em breve', () => {
  assert.equal(resolveConnectionsAccessMode({ is_demo: true, mcp_enabled: false }), 'demo');
  assert.equal(resolveConnectionsAccessMode({ mcp_enabled: true, legacy_owner: true }), 'enabled');
  assert.equal(
    resolveConnectionsAccessMode({
      mcp_enabled: false,
      legacy_owner: false,
      access: { enforced: true, plan: 'free', effective_plan: 'free', entitlements: ['core'] },
    }),
    'plan_required',
  );
  assert.equal(
    resolveConnectionsAccessMode({
      mcp_enabled: false,
      legacy_owner: false,
      access: { enforced: false, plan: 'free', effective_plan: 'free', entitlements: ['core'] },
    }),
    'closed',
  );
  // Conta que tinha mcp_enabled no Pro e desceu para Free com enforcement ligado deve cair para plan_required.
  assert.equal(
    resolveConnectionsAccessMode({
      mcp_enabled: true,
      legacy_owner: false,
      access: {
        enforced: true,
        plan: 'pro',
        effective_plan: 'free',
        entitlements: ['core', 'praxia_basic'],
        read_only: ['mcp', 'voice', 'finance_full', 'reviews_smart', 'praxia_plus'],
      },
    }),
    'plan_required',
  );

  assert.equal(canViewMuseSteps({ legacy_owner: true }), true);
  assert.equal(canViewMuseSteps({ legacy_owner: false, is_demo: false }), true);
  assert.equal(canViewMuseSteps({ is_demo: true }), false);
  assert.equal(canViewMuseSteps(null), false);
});

test('formatTestConnectionMessage e summarizeConnectionCapabilities traduzem auditoria e permissões', () => {
  assert.equal(formatFortalezaTime('2026-12-18T00:04:00.000Z'), '21:04');
  assert.deepEqual(
    formatTestConnectionMessage({
      ok: true,
      has_call: true,
      last_call: {
        tool: 'praxis.tasks.list',
        action_label: 'leu suas tarefas',
        ts: '2026-12-18T00:04:00.000Z',
      },
    }),
    {
      ok: true,
      text: 'Funcionou: a IA leu suas tarefas às 21:04',
    },
  );
  assert.deepEqual(
    formatTestConnectionMessage({ ok: true, has_call: false, last_call: null }),
    { ok: false, text: CONNECTIONS_COPY.testEmpty },
  );

  assert.deepEqual(
    summarizeConnectionCapabilities(['routine:read', 'routine:write', 'finance:read', 'offline_access']),
    ['Ver e organizar suas tarefas e hábitos', 'Ver suas finanças'],
  );
});

test('todos os textos da central e provedores não usam travessão, tu, Em breve nem termo técnico', () => {
  assert.equal(CONNECTIONS_COPY.endpointLabel, 'Endereço para colar na sua IA');
  assert.equal(CONNECTIONS_COPY.disconnectButton, 'Desconectar');
  assert.equal(CONNECTIONS_COPY.testButton, 'Testar conexão');
  assert.equal(AI_PROVIDERS.map((p) => p.id).join(','), 'chatgpt,claude,muse,other');

  const allText = [
    CONNECTIONS_COPY.title,
    CONNECTIONS_COPY.description,
    CONNECTIONS_COPY.endpointLabel,
    CONNECTIONS_COPY.copyButton,
    CONNECTIONS_COPY.copiedNotice,
    CONNECTIONS_COPY.testButton,
    CONNECTIONS_COPY.testingButton,
    CONNECTIONS_COPY.testEmpty,
    CONNECTIONS_COPY.testError,
    CONNECTIONS_COPY.stepsTitle,
    ...CONNECTIONS_COPY.steps,
    CONNECTIONS_COPY.capabilitiesLabel,
    CONNECTIONS_COPY.neverUsed,
    CONNECTIONS_COPY.unverifiedBadge,
    CONNECTIONS_COPY.disconnectButton,
    CONNECTIONS_COPY.confirmTitle('ChatGPT'),
    CONNECTIONS_COPY.confirmBody,
    CONNECTIONS_COPY.cancelButton,
    CONNECTIONS_COPY.disconnectedNotice('ChatGPT'),
    CONNECTIONS_COPY.empty,
    CONNECTIONS_COPY.loadError,
    CONNECTIONS_COPY.retryButton,
    CONNECTIONS_COPY.disconnectError,
    CONNECTIONS_COPY.statusConnected,
    CONNECTIONS_COPY.statusDisconnected,
    CONNECTIONS_COPY.manageButton,
    CONNECTIONS_COPY.openHubButton,
    CONNECTIONS_COPY.noAccessEnforcedTitle,
    CONNECTIONS_COPY.noAccessEnforcedDescription,
    CONNECTIONS_COPY.noAccessClosedBadge,
    CONNECTIONS_COPY.noAccessClosedTitle,
    CONNECTIONS_COPY.noAccessClosedDescription,
    CONNECTIONS_COPY.demoBlockedTitle,
    CONNECTIONS_COPY.demoBlockedDescription,
    ...AI_PROVIDERS.flatMap((p) => [p.name, p.badge || '', p.summary, ...p.steps]),
  ].join('\n');

  assert.equal(/[\u2014\u2013]/.test(allText), false, 'nenhum travessão permitido');
  assert.equal(/\btu\b/i.test(allText), false, 'nunca usar pronome tu');
  assert.equal(/em breve/i.test(allText), false, 'zero "Em breve" permitido');
  assert.equal(
    /\b(mcp|api|token|endpoint|webhook|preset|firebase|asaas|json|oauth|402|entitlement)\b/i.test(allText),
    false,
    'nenhum termo técnico permitido',
  );
});
