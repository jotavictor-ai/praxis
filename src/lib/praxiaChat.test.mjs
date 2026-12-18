import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_STORAGE_PREFIX,
  MAX_HISTORY_SENT,
  MAX_HISTORY_TEXT_LENGTH,
  PRAXIA_SHORTCUTS,
  buildRequestHistory,
  chatStorageKey,
  clearChatHistory,
  formatChatError,
  formatCountdown,
  formatResetLabel,
  formatResetTime,
  formatUsageCounter,
  isActionExpired,
  isSafeInternalLink,
  loadChatHistory,
  remainingSeconds,
  safeInternalLink,
  sanitizeChatActions,
  saveChatHistory,
} from './praxiaChat.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map),
  };
}

test('histórico por conta no sessionStorage isola contas, limpa e ignora lixo salvo', () => {
  const storage = memoryStorage();
  assert.equal(chatStorageKey({ id: 'acc-1' }), `${CHAT_STORAGE_PREFIX}acc-1`);
  assert.equal(chatStorageKey({ username: 'maria' }), `${CHAT_STORAGE_PREFIX}maria`);
  assert.equal(chatStorageKey('conta-x'), `${CHAT_STORAGE_PREFIX}conta-x`);
  assert.equal(chatStorageKey(null), null);

  const msgsA = [
    { id: 'm1', role: 'user', text: 'O que tenho hoje?' },
    { id: 'm2', role: 'assistant', text: 'Você tem 2 tarefas abertas hoje.', route: 'local', actions: [] },
  ];
  const msgsB = [
    { id: 'b1', role: 'user', text: 'Como foi minha semana?' },
  ];

  assert.equal(saveChatHistory({ id: 'acc-1' }, msgsA, storage), true);
  assert.equal(saveChatHistory({ id: 'acc-2' }, msgsB, storage), true);

  const loadedA = loadChatHistory({ id: 'acc-1' }, storage);
  const loadedB = loadChatHistory({ id: 'acc-2' }, storage);
  assert.equal(loadedA.length, 2);
  assert.equal(loadedA[1].text, 'Você tem 2 tarefas abertas hoje.');
  assert.equal(loadedB.length, 1);
  assert.equal(loadedB[0].text, 'Como foi minha semana?');

  clearChatHistory({ id: 'acc-1' }, storage);
  assert.deepEqual(loadChatHistory({ id: 'acc-1' }, storage), []);
  assert.equal(loadChatHistory({ id: 'acc-2' }, storage).length, 1);

  // Lixo ou erro no storage nunca quebra
  storage.setItem(`${CHAT_STORAGE_PREFIX}corrupt`, '{invalido');
  assert.deepEqual(loadChatHistory('corrupt', storage), []);
  assert.deepEqual(loadChatHistory('acc-1', null), []);
});

test('buildRequestHistory limita a 8 falas enviadas e cada texto a 2000 caracteres', () => {
  const longText = 'a'.repeat(2500);
  const messages = [];
  for (let i = 1; i <= 12; i += 1) {
    messages.push({
      id: `m-${i}`,
      role: i % 2 === 1 ? 'user' : 'assistant',
      text: i === 12 ? longText : `Fala ${i}`,
    });
  }
  messages.push({ id: 'err', role: 'assistant', text: 'Falha local', isError: true });
  messages.push({ id: 'blank', role: 'user', text: '   ' });

  const sent = buildRequestHistory(messages);
  assert.equal(sent.length, MAX_HISTORY_SENT);
  assert.equal(sent[0].text, 'Fala 5');
  assert.equal(sent[6].text, 'Fala 11');
  assert.equal(sent[7].text.length, MAX_HISTORY_TEXT_LENGTH);
  assert.deepEqual(Object.keys(sent[0]).sort(), ['role', 'text']);
});

test('validação de link interno segue FROZEN 8.3: aceita / e recusa //, /\\ e esquemas', () => {
  assert.equal(isSafeInternalLink('/'), true);
  assert.equal(isSafeInternalLink('/tarefas'), true);
  assert.equal(isSafeInternalLink('/tarefas?scope=all&day=2026-12-15'), true);
  assert.equal(isSafeInternalLink('/assinatura?plano=pro#topo'), true);
  assert.equal(safeInternalLink('/habitos'), '/habitos');

  const blocked = [
    '',
    ' ',
    null,
    undefined,
    'tarefas',
    '//evil.example/roubo',
    '///evil.example/roubo',
    '/\\evil.example',
    '/tarefas\\x',
    'https://evil.example/?d=1',
    'http://127.0.0.1/x',
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<h1>x</h1>',
    'vbscript:msgbox(1)',
    ' /tarefas',
    '/tarefas\nLocation: https://evil.example',
  ];
  for (const bad of blocked) {
    assert.equal(isSafeInternalLink(bad), false, `deve recusar: ${String(bad)}`);
    assert.equal(safeInternalLink(bad), null, `safeInternalLink deve devolver null para: ${String(bad)}`);
  }
});

test('sanitizeChatActions só mantém ações válidas, valida link interno e restringe action_id a pending', () => {
  const sanitized = sanitizeChatActions([
    {
      status: 'done',
      tool: 'praxis.tasks.create',
      label: 'Tarefa criada',
      summary: 'Comprar café',
      link: '/tarefas',
      action_id: 'nao-deve-ficar-em-done',
    },
    {
      status: 'pending',
      tool: 'praxis.tasks.set_status',
      label: 'Concluir tarefa',
      summary: 'Enviar proposta',
      action_id: 'act_123',
      expires_at: '2026-12-15T15:10:00.000Z',
    },
    {
      status: 'blocked',
      tool: 'crm.dispatch.real',
      label: 'Ação bloqueada',
      summary: 'Faça o envio pelo app.',
      link: 'https://evil.example/phish',
    },
    {
      status: 'invalido',
      tool: 'x',
      label: 'Ignorar',
      summary: 'Ignorar',
    },
  ]);

  assert.equal(sanitized.length, 3);
  assert.equal(sanitized[0].link, '/tarefas');
  assert.equal('action_id' in sanitized[0], false);
  assert.equal(sanitized[1].action_id, 'act_123');
  assert.equal(sanitized[1].expires_at, '2026-12-15T15:10:00.000Z');
  assert.equal('link' in sanitized[2], false);
});

test('formatUsageCounter formata "N de M conversas hoje" e omite quando sem limite', () => {
  assert.equal(formatUsageCounter({ used_today: 3, limit_today: 10 }), '3 de 10 conversas hoje');
  assert.equal(formatUsageCounter({ used_today: 0, limit_today: 20 }), '0 de 20 conversas hoje');
  assert.equal(formatUsageCounter({ used_today: 10, limit_today: 10 }), '10 de 10 conversas hoje');
  assert.equal(formatUsageCounter({ used_today: 1, limit_today: 1 }), '1 de 1 conversa hoje');
  assert.equal(formatUsageCounter({ used_today: 5, limit_today: null }), null);
  assert.equal(formatUsageCounter(null), null);
});

test('formatResetTime, formatResetLabel e contagem regressiva de ação pendente', () => {
  // 2026-12-16T03:00:00.000Z é 00:00 do dia 16 em America/Fortaleza (-03:00)
  const resetIso = '2026-12-16T03:00:00.000Z';
  const nowSameDay = Date.parse('2026-12-15T18:00:00.000Z'); // 15/12 15:00 em Fortaleza
  const nowNextDay = Date.parse('2026-12-16T03:00:00.000Z'); // 16/12 00:00 em Fortaleza

  assert.equal(formatResetTime(resetIso), '00:00');
  assert.equal(formatResetLabel(resetIso, nowSameDay), 'Zera amanhã às 00:00');
  assert.equal(formatResetLabel(resetIso, nowNextDay), 'Zera às 00:00');
  assert.equal(formatResetTime('invalido'), '');

  const now = Date.parse('2026-12-15T15:00:00.000Z');
  const pendingFuture = { status: 'pending', expires_at: '2026-12-15T15:05:30.000Z' };
  const pendingPast = { status: 'pending', expires_at: '2026-12-15T14:59:59.000Z' };

  assert.equal(remainingSeconds(pendingFuture.expires_at, now), 330);
  assert.equal(formatCountdown(330), '5:30');
  assert.equal(formatCountdown(9), '0:09');
  assert.equal(formatCountdown(0), null);
  assert.equal(isActionExpired(pendingFuture, now), false);
  assert.equal(isActionExpired(pendingPast, now), true);
  assert.equal(isActionExpired({ status: 'done', expires_at: pendingPast.expires_at }, now), false);
});

test('mensagens de erro e atalhos não usam travessão nem termo técnico', () => {
  const texts = [
    formatChatError({ status: 400, body: { code: 'invalid_message' } }),
    formatChatError({ status: 404, body: { code: 'action_not_found' } }),
    formatChatError({ status: 503, body: { code: 'ai_unavailable' } }),
    formatChatError({ status: 403, body: { code: 'needs_session' } }),
    formatChatError({ status: 401 }),
    formatChatError({ kind: 'offline' }),
    formatChatError({ kind: 'network' }),
    formatChatError({ status: 500, body: { code: 'local_failed', error: 'Não consegui ler suas tarefas agora. Tente de novo.' } }),
    formatChatError(new Error('desconhecido')),
    ...PRAXIA_SHORTCUTS.map((s) => `${s.label} ${s.text}`),
  ].join('\n');

  assert.equal(/[\u2014\u2013]/.test(texts), false, 'nenhum travessão permitido');
  assert.equal(/\b(mcp|api|token|endpoint|webhook|preset|firebase|asaas|json|oauth|402|entitlement)\b/i.test(texts), false, 'sem termo técnico');
  assert.equal(PRAXIA_SHORTCUTS.filter((s) => s.readyQuestion).length, 4, 'as 4 perguntas prontas seguem acessíveis');
});
