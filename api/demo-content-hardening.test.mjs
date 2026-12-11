/**
 * BK5: aprovação editorial e dados sintéticos da demo (S-M3, S-B3, R-M3), sessão com flags
 * conflitantes (S-B5) e ator do registro de requisições (S-B2).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import Database from 'better-sqlite3';
import { contentFixture } from './test-support/contentFixture.mjs';
import { createTestDb, startTestServer } from './test-support/helpers.mjs';
import { createContentService } from './services/content/index.js';
import { createContentRouter } from './routes/content.js';
import { createStorageRuntime } from './storage/runtime.js';
import { seedDemoUser } from './scripts/seed-demo-user.mjs';
import { createApiAuthMiddleware, createSession, initAuthSchema, registerAuthRoutes } from './praxisAuth.js';
import bcrypt from 'bcryptjs';
import { createRequestLog } from './lib/requestLog.js';

function clockedContent(storage) {
  let tick = Date.parse('2026-12-01T10:00:00.000Z');
  return createContentService({ storage, tasks: { create: async () => ({ status: 201, body: {} }) }, now: () => new Date(tick += 1000) });
}

test('aprovação por revisão: aprovar, editar depois, reprovar, refazer e reaprovar', async (t) => {
  const { storage, as } = contentFixture(t, 'sqlite');
  await as('legacy', async () => {
    const content = clockedContent(storage);
    const card = await content.create({ title: 'Peça', profile: 'jotav.sg', format: 'reels', origin: 'briefing' }, 'iris');
    await content.move(card.id, { stage: 'roteiro', expected_revision: 0 }, 'athena');
    await content.move(card.id, { stage: 'aprovacao', expected_revision: 1 }, 'athena');

    await content.review(card.id, 'approve', { expected_revision: 2 }, 'joao');
    let d = await content.detail(card.id, 'joao');
    assert.deepEqual([d.approved, d.approved_revision, d.approval_invalidated], [true, 3, false], 'aprovar');

    await content.edit(card.id, { expected_revision: 3, script_text: 'Mudou depois de aprovar.' }, 'athena');
    d = await content.detail(card.id, 'joao');
    assert.deepEqual([d.approved, d.approved_revision, d.approval_invalidated], [false, 3, true], 'editar depois de aprovar');

    await content.review(card.id, 'reject', { expected_revision: 4, comment: 'Refazer o gancho.' }, 'joao');
    d = await content.detail(card.id, 'joao');
    assert.deepEqual([d.stage, d.approved, d.approval_invalidated], ['pauta', false, false], 'reprovar');

    await content.move(card.id, { stage: 'roteiro', expected_revision: 5 }, 'athena');
    await content.move(card.id, { stage: 'aprovacao', expected_revision: 6 }, 'athena');
    d = await content.detail(card.id, 'joao');
    assert.equal(d.approved, false);
    assert.equal(d.approval_invalidated, false, 'novo ciclo aguardando leitura não é "editada após a aprovação"');
    assert.equal(d.actions.review, true);

    await content.review(card.id, 'approve', { expected_revision: 7 }, 'joao');
    d = await content.detail(card.id, 'joao');
    assert.deepEqual([d.approved, d.approved_revision, d.approval_invalidated], [true, 8, false], 'refazer e reaprovar');
  });
});

function seedInTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-demo-content-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = seedDemoUser({ controlDbDir: dir, dataDir: path.join(dir, 'data'), password: 'senha-de-teste-longa' });
  return result;
}

test('semente: revisão de cada peça = eventos - 1 (premissa do approved_revision) e nenhum evento no futuro', async (t) => {
  const seededAt = new Date().toISOString();
  const { db_path: dbPath } = seedInTemp(t);
  const db = new Database(dbPath, { readonly: true });
  const cards = db.prepare('SELECT c.id, c.revision, (SELECT COUNT(*) FROM content_events e WHERE e.card_id = c.id) AS events FROM content_cards c').all();
  const future = db.prepare('SELECT id FROM content_events WHERE created_at > ?').pluck().all(seededAt);
  db.close();
  for (const card of cards) assert.equal(card.revision, card.events - 1, card.id);
  assert.deepEqual(future, [], 'evento de conteúdo com data futura passa na frente de uma aprovação feita agora');

  // A ficha da peça publicada aponta para uma revisão que existiu (aprovada na revisão 1).
  const runtime = createStorageRuntime({ engine: 'sqlite', currentOwner: () => 'legacy', sqlite: { pathFor: () => dbPath } });
  t.after(() => runtime.close());
  const detail = await createContentService({ storage: runtime.storage, tasks: {} }).detail('demo-content-5', 'joao');
  assert.equal(detail.approved_revision, 1);
  assert.ok(detail.approved_revision <= detail.revision);
});

test('semente: a demo usa perfis fictícios com prefixo demo., nunca os perfis reais', (t) => {
  const { db_path: dbPath } = seedInTemp(t);
  const db = new Database(dbPath, { readonly: true });
  const profiles = db.prepare('SELECT DISTINCT profile FROM content_cards').pluck().all();
  db.close();
  assert.ok(profiles.length > 0);
  for (const profile of profiles) assert.match(profile, /^demo\./);
});

test('perfil demo.* só é aceito na conta demo; a conta do titular não muda', async (t) => {
  const { storage, as } = contentFixture(t, 'sqlite');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const demo = req.get('x-test-demo') === '1';
    req.praxisOwner = demo ? 'conta-demo' : 'legacy';
    req.praxisAuth = { type: 'session', user: { is_demo: demo } };
    as(req.praxisOwner, next);
  });
  app.use('/api/content', createContentRouter({ storage, tasks: {} }));
  const server = await startTestServer(app);
  t.after(server.close);
  const post = async (body, demo) => {
    const res = await fetch(server.base + '/api/content/cards', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(demo ? { 'x-test-demo': '1' } : {}) }, body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  const base = { title: 'Peça', format: 'reels', origin: 'briefing' };
  assert.equal((await post({ ...base, profile: 'demo.rotina' }, true)).status, 201);
  const owner = await post({ ...base, profile: 'demo.rotina' }, false);
  assert.equal(owner.status, 400);
  assert.equal(owner.json.error, 'invalid_profile');
  assert.equal((await post({ ...base, profile: 'jotav.fit' }, false)).status, 201);
  assert.equal((await post({ ...base, profile: 'demo.' }, true)).status, 400);
  const filtered = await fetch(server.base + '/api/content/cards?profile=demo.rotina', { headers: { 'x-test-demo': '1' } });
  assert.equal(filtered.status, 200);
  assert.equal((await filtered.json()).cards.length, 1);
});

test('conta com is_demo e legacy_owner ligados ao mesmo tempo: sessão recusada e login sem sessão', async (t) => {
  const db = createTestDb();
  initAuthSchema(db);
  t.after(() => db.close());
  db.prepare('UPDATE praxis_users SET legacy_owner = 0').run();
  db.prepare('INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 1, 1)')
    .run('conflito', 'conflito', bcrypt.hashSync('senha-de-teste-longa', 4), 'Conflito');
  let cookie;
  createSession(db, 'conflito', { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, { secureCookie: false });
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, db, { secureCookie: false });
  app.use(createApiAuthMiddleware({ db, apiKey: 'chave-de-teste' }));
  app.get('/api/tasks', (req, res) => res.json({ owner: req.praxisOwner }));
  const server = await startTestServer(app);
  t.after(server.close);
  const res = await fetch(server.base + '/api/tasks', { headers: { cookie } });
  assert.equal(res.status, 401);
  const login = await fetch(server.base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'conflito', password: 'senha-de-teste-longa' }),
  });
  assert.notEqual(login.status, 200);
  assert.equal(login.headers.get('set-cookie'), null);
});

test('registro de requisição: ator só com chave e só o ator validado', async (t) => {
  const lines = [];
  const app = express();
  app.use(createRequestLog({ version: 'teste', write: (line) => lines.push(JSON.parse(line.replace(/^\[req\] /, ''))) }));
  app.use((req, _res, next) => {
    req.praxisOwner = 'legacy';
    req.praxisAuth = { type: req.get('x-test-auth') || 'session', user: { is_demo: false } };
    next();
  });
  app.get('/api/tasks', (_req, res) => res.json([]));
  const server = await startTestServer(app);
  t.after(server.close);
  const get = (headers) => fetch(server.base + '/api/tasks', { headers });
  await get({ 'x-praxis-actor': 'joao' });
  await get({ 'x-test-auth': 'api_key', 'x-praxis-actor': '5585999990001' });
  await get({ 'x-test-auth': 'api_key', 'x-praxis-actor': ' Atlas ' });
  await get({ 'x-test-auth': 'api_key', 'x-praxis-actor': 'iris' });
  assert.equal(lines[0].actor, undefined, 'sessão: o cabeçalho é ignorado pelo backend e não vai ao registro');
  assert.equal(lines[1].actor, undefined, 'chave com ator que não existe não é gravado');
  assert.equal(lines[2].actor, 'atlas');
  assert.equal(lines[3].actor, 'iris');
});
