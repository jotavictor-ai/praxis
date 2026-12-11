/**
 * Unidade D5 · Memória por conta no MCP (FROZEN 11.8, achado I4):
 * - Janela de repetição (idempotência) e limitador MCP têm teto de 500 entradas por conta,
 *   além do teto total (5000).
 * - Uma conta que cria 600 entradas nunca expulsa a entrada de outra conta e fica com no máximo 500.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMcpIdempotencyStore,
  DEFAULT_MAX_IDEMPOTENCY_ENTRIES,
  DEFAULT_MAX_IDEMPOTENCY_ENTRIES_PER_ACCOUNT,
} from './lib/mcp/idempotency.js';
import {
  createMcpRateLimiter,
  DEFAULT_MCP_MAX_TRACKED_KEYS,
  DEFAULT_MCP_MAX_TRACKED_KEYS_PER_ACCOUNT,
} from './lib/mcp/auth.js';

test('D5 idempotência (FROZEN 11.8, I4): conta com 600 entradas fica em no máximo 500 e nunca expulsa outra conta', async () => {
  assert.equal(DEFAULT_MAX_IDEMPOTENCY_ENTRIES, 5000);
  assert.equal(DEFAULT_MAX_IDEMPOTENCY_ENTRIES_PER_ACCOUNT, 500);

  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const store = createMcpIdempotencyStore({ now: () => nowMs });

  // Conta B grava uma entrada que precisa sobreviver
  let victimExecutions = 0;
  const victimInput = { text: 'captura protegida da conta B' };
  const firstB = await store.run(
    { userId: 'conta-b', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: victimInput },
    () => {
      victimExecutions += 1;
      return { content: [{ type: 'text', text: `cap-b-${victimExecutions}` }], isError: false };
    },
  );
  assert.equal(firstB.replayed, false);
  assert.equal(victimExecutions, 1);

  // Conta A cria 600 entradas distintas dentro da janela de 120 s
  let attackerExecutions = 0;
  for (let i = 0; i < 600; i += 1) {
    nowMs += 10;
    const res = await store.run(
      { userId: 'conta-a', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: { text: `flood-${i}` } },
      () => {
        attackerExecutions += 1;
        return { content: [{ type: 'text', text: `cap-a-${i}` }], isError: false };
      },
    );
    assert.equal(res.replayed, false);
  }
  assert.equal(attackerExecutions, 600);

  // Conta A fica com no máximo 500 entradas; conta B mantém a sua
  assert.equal(store.sizeForAccount('conta-a'), 500);
  assert.equal(store.sizeForAccount('conta-b'), 1);

  // Entrada da conta B continua no cache (replay sem reexecutar!)
  const replayB = await store.run(
    { userId: 'conta-b', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: victimInput },
    () => {
      victimExecutions += 1;
      return { content: [{ type: 'text', text: 'nao-deveria-rodar' }], isError: false };
    },
  );
  assert.equal(replayB.replayed, true, 'conta A não pode ter expulsado a entrada da conta B');
  assert.equal(victimExecutions, 1);

  // As 100 entradas mais antigas da conta A (0..99) foram expulsas, e a mais recente (599) continuou
  const evictedA = await store.run(
    { userId: 'conta-a', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: { text: 'flood-0' } },
    () => ({ content: [{ type: 'text', text: 'reexecutado' }], isError: false }),
  );
  assert.equal(evictedA.replayed, false, 'a entrada mais antiga da própria conta A deveria ter saído');

  const keptA = await store.run(
    { userId: 'conta-a', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: { text: 'flood-599' } },
    () => ({ content: [{ type: 'text', text: 'nao-deveria-rodar' }], isError: false }),
  );
  assert.equal(keptA.replayed, true, 'entradas recentes da conta A dentro das 500 permanecem');
  assert.equal(store.sizeForAccount('conta-a'), 500);
});

test('D5 limitador MCP (FROZEN 11.8, I4): conta com 600 entradas fica em no máximo 500 e nunca expulsa outra conta', () => {
  assert.equal(DEFAULT_MCP_MAX_TRACKED_KEYS, 5000);
  assert.equal(DEFAULT_MCP_MAX_TRACKED_KEYS_PER_ACCOUNT, 500);

  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const limiter = createMcpRateLimiter({
    maxReads: 2,
    maxWrites: 2,
    now: () => nowMs,
  });

  const readCall = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'praxis.tasks.list', arguments: {} } };
  const writeCall = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'praxis.tasks.create', arguments: {} } };

  // Conta B esgota sua cota de 2 leituras no client-b
  assert.equal(limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed, true);
  assert.equal(limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed, true);
  assert.equal(limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed, false);

  // Conta A cria 600 entradas (300 leituras + 300 escritas em 600 clientIds diferentes)
  for (let i = 0; i < 600; i += 1) {
    nowMs += 10;
    const body = i % 2 === 0 ? readCall : writeCall;
    const res = limiter.consume({ userId: 'conta-a', clientId: `cli-${i}`, body });
    assert.equal(res.allowed, true);
  }

  // Conta A fica com no máximo 500 entradas; conta B mantém a sua e segue limitada
  assert.equal(limiter.sizeForAccount('conta-a'), 500);
  assert.equal(limiter.sizeForAccount('conta-b'), 1);
  assert.equal(
    limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed,
    false,
    'o histórico de limite da conta B não pode ter sido expulso pela conta A',
  );
});

test('D5 memória por conta: mesmo com teto global apertado, conta A expulsa a própria entrada e preserva conta B', async () => {
  const nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const store = createMcpIdempotencyStore({ maxEntries: 5, maxEntriesPerAccount: 5, now: () => nowMs });

  await store.run(
    { userId: 'conta-b', clientId: 'c1', toolName: 'praxis.captures.add_text', input: { text: 'b' } },
    () => ({ content: [{ type: 'text', text: 'ok-b' }], isError: false }),
  );
  for (let i = 0; i < 10; i += 1) {
    await store.run(
      { userId: 'conta-a', clientId: 'c1', toolName: 'praxis.captures.add_text', input: { text: `a-${i}` } },
      () => ({ content: [{ type: 'text', text: `ok-a-${i}` }], isError: false }),
    );
  }

  assert.equal(store.sizeForAccount('conta-b'), 1);
  assert.ok(store.sizeForAccount('conta-a') <= 4);
  const replayB = await store.run(
    { userId: 'conta-b', clientId: 'c1', toolName: 'praxis.captures.add_text', input: { text: 'b' } },
    () => ({ content: [{ type: 'text', text: 'nao' }], isError: false }),
  );
  assert.equal(replayB.replayed, true);
});
