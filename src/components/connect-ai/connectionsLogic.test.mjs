import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONNECTIONS_COPY,
  copyEndpointText,
  formatConnectionDate,
  formatLastUsed,
  getConnectionDestination,
  getConnectionHost,
  isConnectionUnverified,
  shouldHideConnectionsCard,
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
  const okClipboard = await copyEndpointText('https://dopraxis.vercel.app/api/mcp', {
    clipboard: {
      writeText: async (value) => {
        written = value;
      },
    },
  });
  assert.deepEqual(okClipboard, { copied: true, selected: false });
  assert.equal(written, 'https://dopraxis.vercel.app/api/mcp');

  let focused = false;
  let selected = false;
  let range = null;
  const fakeInput = {
    focus: () => { focused = true; },
    select: () => { selected = true; },
    setSelectionRange: (a, b) => { range = [a, b]; },
  };
  const okExec = await copyEndpointText('https://dopraxis.vercel.app/api/mcp', {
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
  assert.deepEqual(range, [0, 'https://dopraxis.vercel.app/api/mcp'.length]);

  let selectedOnly = false;
  const selectFallback = await copyEndpointText('https://dopraxis.vercel.app/api/mcp', {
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

test('getConnectionHost e isConnectionUnverified seguem FROZEN 11.1 e COPY.md', () => {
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

test('todos os textos de C2 seguem COPY.md, sem travessão e sem pronome tu', () => {
  assert.equal(CONNECTIONS_COPY.title, 'Conexões de IA');
  assert.equal(
    CONNECTIONS_COPY.description,
    'Ligue o ChatGPT, o Claude ou outra IA que use MCP na sua conta. Ela só enxerga o que você permitir.',
  );
  assert.equal(CONNECTIONS_COPY.endpointLabel, 'Endereço do Praxis para a sua IA');
  assert.equal(CONNECTIONS_COPY.copyButton, 'Copiar endereço');
  assert.equal(CONNECTIONS_COPY.copiedNotice, 'Endereço copiado.');
  assert.equal(CONNECTIONS_COPY.stepsTitle, 'Como conectar');
  assert.deepEqual(CONNECTIONS_COPY.steps, [
    'Na sua IA, adicione um conector MCP personalizado.',
    'Cole o endereço acima.',
    'Quando ela pedir, entre no Praxis e toque em Permitir acesso.',
  ]);
  assert.equal(CONNECTIONS_COPY.neverUsed, 'ainda não usou');
  assert.equal(CONNECTIONS_COPY.unverifiedBadge, 'Não verificada');
  assert.equal(CONNECTIONS_COPY.disconnectButton, 'Desconectar');
  assert.equal(CONNECTIONS_COPY.confirmTitle('ChatGPT'), 'Desconectar ChatGPT?');
  assert.equal(CONNECTIONS_COPY.confirmBody, 'Ela perde o acesso na hora.');
  assert.equal(CONNECTIONS_COPY.cancelButton, 'Cancelar');
  assert.equal(CONNECTIONS_COPY.disconnectedNotice('ChatGPT'), 'ChatGPT desconectada.');
  assert.equal(CONNECTIONS_COPY.empty, 'Nenhuma IA conectada ainda.');
  assert.equal(CONNECTIONS_COPY.loadError, 'Não deu para carregar suas conexões.');
  assert.equal(CONNECTIONS_COPY.retryButton, 'Tentar de novo');

  const allText = [
    CONNECTIONS_COPY.title,
    CONNECTIONS_COPY.description,
    CONNECTIONS_COPY.endpointLabel,
    CONNECTIONS_COPY.copyButton,
    CONNECTIONS_COPY.copiedNotice,
    CONNECTIONS_COPY.stepsTitle,
    ...CONNECTIONS_COPY.steps,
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
  ].join('\n');

  assert.equal(/[\u2014\u2013]/.test(allText), false, 'nenhum travessão permitido');
  assert.equal(/\btu\b/i.test(allText), false, 'nunca usar pronome tu');
});

test('getConnectionDestination devolve host ou texto do destino conforme FROZEN 12.6 e COPY', () => {
  // Quando há host, mantém o host
  assert.equal(
    getConnectionDestination({
      host: 'chatgpt.com',
      destination: { kind: 'https', display: 'chatgpt.com' },
    }),
    'chatgpt.com',
  );
  assert.equal(
    getConnectionDestination({
      host: '  evil.example  ',
      destination: { kind: 'https', display: 'evil.example:8443' },
    }),
    'evil.example',
  );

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
      host: null,
      destination: { kind: 'app', display: 'com.example.app:/oauth2redirect?x=1' },
    }),
    'app com.example.app:/oauth2redirect?x=1',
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
  assert.equal(
    getConnectionDestination({
      host: null,
      destination: { kind: 'loopback' },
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
  assert.equal(
    getConnectionDestination({
      host: null,
      destination: { kind: 'https', display: 'evil.example' },
    }),
    'evil.example',
  );
  assert.equal(
    getConnectionDestination({
      host: null,
      destination: { kind: 'https', display: '   ' },
    }),
    null,
  );

  // Campo ausente, nulo ou inválido
  assert.equal(getConnectionDestination({ host: null }), null);
  assert.equal(getConnectionDestination({}), null);
  assert.equal(getConnectionDestination({ host: null, destination: null }), null);
  assert.equal(getConnectionDestination({ host: null, destination: undefined }), null);
  assert.equal(
    getConnectionDestination({ host: null, destination: { kind: 'desconhecido', display: 'x' } }),
    null,
  );
  assert.equal(getConnectionDestination(null), null);
  assert.equal(getConnectionDestination(undefined), null);

  // Textos do COPY para destinos sem travessão e sem pronome tu
  assert.equal(
    CONNECTIONS_COPY.appDestination('com.example.app:/oauth2redirect'),
    'app com.example.app:/oauth2redirect',
  );
  assert.equal(CONNECTIONS_COPY.loopbackDestination, 'um programa no seu computador');
  const destinationCopy = [
    CONNECTIONS_COPY.appDestination('com.example.app:/oauth2redirect'),
    CONNECTIONS_COPY.loopbackDestination,
  ].join('\n');
  assert.equal(/[\u2014\u2013]/.test(destinationCopy), false, 'nenhum travessão permitido');
  assert.equal(/\btu\b/i.test(destinationCopy), false, 'nunca usar pronome tu');
});
