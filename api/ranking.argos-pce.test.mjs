// Revisão do Argos na Fase E (PCE-1, PCE-2, PCE-3): apelido que imita outro, demo no ranking e XP manual.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { validateRankingNickname, seasonXpFromEvents } from './lib/seasonRanking.js';
import { createGamificationRouter } from './routes/gamification.js';

test('PCE-1: apelido normaliza, recusa invisíveis e letras de outro alfabeto, e compara sem acento', () => {
  const ok = validateRankingNickname('João Silva');
  assert.equal(ok.ok, true);
  assert.equal(ok.norm, 'joao silva');
  assert.equal(validateRankingNickname('Joao Silva').norm, ok.norm, 'com e sem acento colidem');
  assert.equal(validateRankingNickname('Ｊｏａｏ Silva').norm, ok.norm, 'largura total vira a letra comum (NFKC) e colide');
  for (const bad of ['Joao Silva\u3164', '\u3164\u3164\u3164', 'Joa\u200Bo Silva', 'J\u043eao Silva', '\u2800\u2800\u2800', '123', '...']) {
    const out = validateRankingNickname(bad);
    assert.equal(out.ok, false, JSON.stringify(bad));
  }
  assert.equal(validateRankingNickname('Ana_B. 2026').ok, true);
});

test('PCE-3: XP manual não conta ponto de temporada', () => {
  const rows = [
    { source_type: 'task', amount: 10, created_date: '2026-12-10 15:00:00', reversed_date: null },
    { source_type: 'manual', amount: 300, created_date: '2026-12-10 15:00:00', reversed_date: null },
  ];
  assert.equal(seasonXpFromEvents(rows, '2026-12', 300), 10);
});

function montar(user, owner) {
  const calls = { addXp: 0, join: 0 };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.praxisAuth = { user }; req.praxisOwner = owner; next(); });
  app.use('/api/gamification', createGamificationRouter({
    gamification: { addXp: async () => { calls.addXp += 1; return { xp_total: 1 }; } },
    ranking: { join: async () => { calls.join += 1; return { status: 200, body: { ok: true } }; } },
  }));
  return { app, calls };
}

async function chamar(app, method, path, body) {
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return res.status;
  } finally {
    server.close();
  }
}

test('PCE-2: visita de demonstração não entra no ranking (403); conta real entra', async () => {
  const demo = montar({ id: 'u-visita', is_demo: 1 }, 'u-visita');
  assert.equal(await chamar(demo.app, 'POST', '/api/gamification/ranking/join', { nickname: 'Joao Victor' }), 403);
  assert.equal(demo.calls.join, 0);
  const real = montar({ id: 'u-bia', is_demo: 0 }, 'u-bia');
  assert.equal(await chamar(real.app, 'POST', '/api/gamification/ranking/join', { nickname: 'Bia' }), 200);
});

test('PCE-3: XP manual não gera moeda (só atividade)', async () => {
  const { coinBaseXp, coinsForNetXp } = await import('./lib/shopCatalog.js');
  const events = [
    { source_type: 'baseline', amount: 3525, reversed_date: null },
    { source_type: 'task', amount: 10, reversed_date: null },
    { source_type: 'manual', amount: 300, reversed_date: null },
    { source_type: 'manual', amount: 100, reversed_date: '2026-12-10' },
  ];
  assert.equal(coinBaseXp(3835, events), 3535);
  assert.equal(coinsForNetXp(coinBaseXp(3835, events)), 353);
});
