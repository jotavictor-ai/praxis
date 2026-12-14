import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import express from 'express';
import {
  createApiAuthMiddleware,
  createSession,
  initAuthSchema,
  registerAuthRoutes,
} from './praxisAuth.js';
import { createRequestLog } from './lib/requestLog.js';
import {
  cleanupExpiredAccessRequests,
  normalizeContactKey,
} from './lib/accessRequests.js';
import { registerPortaPublicRoutes } from './routes/portaPublic.js';
import { createAccessRouter } from './routes/access.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

function configureEnv(t, entries) {
  const prev = {};
  for (const [k, v] of Object.entries(entries)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = String(v);
  }
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

async function httpJson(base, method, url, { cookie, key, body, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}

async function buildRequestsApp(t, { now = () => Date.now() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-porta-reqs-'));
  const controlDb = new Database(path.join(dir, 'praxis.db'));
  initAuthSchema(controlDb);

  const hash = bcrypt.hashSync('senha-segura-teste', 4);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 1, 0)',
  ).run('u-owner', 'jota', hash, 'João Victor');
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 0, 0)',
  ).run('u-beta', 'bia', hash, 'Bia');
  acceptTermsInDb(controlDb, 'u-beta'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)

  const apiKey = 'chave-agente-teste';
  const logs = [];
  const app = express();
  app.use(createRequestLog({ version: 'test', write: (line) => logs.push(line) }));
  app.use(express.json());
  registerAuthRoutes(app, controlDb, { secureCookie: false });
  registerPortaPublicRoutes(app, {
    controlDb,
    dataDir: path.join(dir, 'data'),
    secureCookie: false,
    now,
  });
  app.use(createApiAuthMiddleware({ db: controlDb, apiKey }));
  app.use('/api/access', createAccessRouter({ controlDb, now }));

  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    if (controlDb.open) controlDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const cookieFor = (userId) => {
    let raw = '';
    createSession(controlDb, userId, { setHeader: (_k, v) => { raw = v.split(';')[0]; } }, { secureCookie: false });
    return raw;
  };

  return {
    base: server.base,
    controlDb,
    apiKey,
    logs,
    ownerCookie: cookieFor('u-owner'),
    betaCookie: cookieFor('u-beta'),
  };
}

test('A4: normalizeContactKey normaliza e-mail/handle e deixa telefone só com dígitos', () => {
  assert.equal(normalizeContactKey(' Maria@Exemplo.COM '), 'maria@exemplo.com');
  assert.equal(normalizeContactKey('  MARIA @ exemplo.com  '), 'maria@exemplo.com');
  assert.equal(normalizeContactKey('(84) 99999-0000'), '84999990000');
  assert.equal(normalizeContactKey('84 99999 0000'), '84999990000');
  assert.equal(normalizeContactKey('+55 (84) 99999-0000'), '5584999990000');
});

test('A4: POST /api/auth/access-request valida campos, filtra interests, respeita armadilha website, desativa com flag e não loga PII', async (t) => {
  configureEnv(t, { PRAXIS_ACCESS_REQUESTS: undefined });
  let clock = Date.parse('2099-07-01T10:00:00.000Z');
  const { base, controlDb, ownerCookie, logs } = await buildRequestsApp(t, { now: () => clock });

  // Nome inválido -> 400 invalid_name
  for (const badName of ['', 'A', '   ', 'x'.repeat(81)]) {
    const res = await httpJson(base, 'POST', '/api/auth/access-request', {
      headers: { 'x-forwarded-for': '198.51.100.1' },
      body: { name: badName, contact: 'maria@exemplo.com' },
    });
    assert.equal(res.status, 400, `name=${badName.length}`);
    assert.equal(res.json.code, 'invalid_name');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }

  // Contato inválido -> 400 invalid_contact
  for (const badContact of ['', 'a@b', '1234', 'x'.repeat(121)]) {
    const res = await httpJson(base, 'POST', '/api/auth/access-request', {
      headers: { 'x-forwarded-for': '198.51.100.2' },
      body: { name: 'Maria Souza', contact: badContact },
    });
    assert.equal(res.status, 400, `contact=${badContact.length}`);
    assert.equal(res.json.code, 'invalid_contact');
  }

  // Armadilha website preenchida -> 201 { ok: true } e NADA gravado
  const bot = await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.3' },
    body: {
      name: 'Robô Spam',
      contact: 'bot@spam.invalid',
      interests: ['rotina'],
      website: 'https://spam.invalid',
    },
  });
  assert.equal(bot.status, 201);
  assert.deepEqual(bot.json, { ok: true });
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM praxis_access_requests').pluck().get(), 0);

  // Pedido válido filtra interests desconhecidos e deduplica
  const ok = await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.4' },
    body: {
      name: 'Maria Souza',
      contact: 'maria@exemplo.com',
      interests: ['rotina', 'dinheiro', 'desconhecido', 'rotina', 'negocio'],
      website: '',
    },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(ok.json, { ok: true });

  const list = await httpJson(base, 'GET', '/api/access/requests', { cookie: ownerCookie });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.requests, [
    {
      id: list.json.requests[0].id,
      name: 'Maria Souza',
      contact: 'maria@exemplo.com',
      interests: ['rotina', 'dinheiro', 'negocio'],
      created_at: '2099-07-01T10:00:00.000Z',
      status: 'new',
      invite_id: null,
    },
  ]);
  assert.equal(Object.hasOwn(list.json.requests[0], 'contact_key'), false);

  // Flag desligada -> 403 requests_disabled
  process.env.PRAXIS_ACCESS_REQUESTS = '0';
  const disabled = await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.5' },
    body: { name: 'Pedro Lima', contact: 'pedro@exemplo.com' },
  });
  assert.equal(disabled.status, 403);
  assert.equal(disabled.json.code, 'requests_disabled');

  // Logs nunca carregam nome ou contato
  const joinedLogs = logs.join('\n');
  assert.equal(joinedLogs.includes('Maria Souza'), false);
  assert.equal(joinedLogs.includes('maria@exemplo.com'), false);
});

test('A4: deduplicação em 30 dias (e-mail e telefone normalizados), teto de 500 abertos e limites de taxa', async (t) => {
  configureEnv(t, { PRAXIS_ACCESS_REQUESTS: '1' });
  let clock = Date.parse('2099-08-01T10:00:00.000Z');
  const { base, controlDb } = await buildRequestsApp(t, { now: () => clock });

  // E-mail repetido em caixa/espaços diferentes dentro de 30 dias -> 201 sem duplicar
  assert.equal((await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.10' },
    body: { name: 'Maria', contact: 'Maria@Exemplo.com' },
  })).status, 201);
  assert.equal((await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.11' },
    body: { name: 'Maria 2', contact: '  maria@exemplo.com ' },
  })).status, 201);

  // Telefone formatado vs só dígitos -> 201 sem duplicar
  assert.equal((await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.12' },
    body: { name: 'Pedro', contact: '(84) 99999-0000' },
  })).status, 201);
  assert.equal((await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.13' },
    body: { name: 'Pedro', contact: '84 99999 0000' },
  })).status, 201);

  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM praxis_access_requests').pluck().get(), 2);

  // Depois de 31 dias, o mesmo contato pode abrir novo pedido
  clock += 31 * 86400_000;
  assert.equal((await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.14' },
    body: { name: 'Maria', contact: 'maria@exemplo.com' },
  })).status, 201);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM praxis_access_requests').pluck().get(), 3);

  // Teto de 500 pedidos abertos (status = 'new') -> 503 requests_full
  const ins = controlDb.prepare(`
    INSERT INTO praxis_access_requests (id, name, contact, contact_key, interests, created_at, status, invite_id)
    VALUES (?, 'Pessoa', ?, ?, '[]', ?, ?, NULL)
  `);
  controlDb.transaction(() => {
    for (let i = 0; i < 497; i += 1) {
      ins.run(`fill-${i}`, `u${i}@exemplo.com`, `u${i}@exemplo.com`, new Date(clock).toISOString(), 'new');
    }
    // Pedidos 'invited' não ocupam o teto de abertos
    ins.run('inv-old', 'convidado@exemplo.com', 'convidado@exemplo.com', new Date(clock).toISOString(), 'invited');
  })();
  assert.equal(controlDb.prepare("SELECT COUNT(*) FROM praxis_access_requests WHERE status = 'new'").pluck().get(), 500);

  const full = await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.15' },
    body: { name: 'Excedente', contact: 'excedente@exemplo.com' },
  });
  assert.equal(full.status, 503);
  assert.equal(full.json.code, 'requests_full');

  // Limites de taxa: 5/cliente/hora e 30/global/hora -> 429 requests_busy
  const app2 = await buildRequestsApp(t, { now: () => clock });
  for (let i = 0; i < 5; i += 1) {
    const res = await httpJson(app2.base, 'POST', '/api/auth/access-request', {
      headers: { 'x-forwarded-for': '203.0.113.20' },
      body: { name: `Cliente ${i}`, contact: `c${i}@exemplo.com` },
    });
    assert.equal(res.status, 201);
  }
  const clientBusy = await httpJson(app2.base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '203.0.113.20' },
    body: { name: 'Cliente 6', contact: 'c6@exemplo.com' },
  });
  assert.equal(clientBusy.status, 429);
  assert.equal(clientBusy.json.code, 'requests_busy');
  assert.ok(clientBusy.json.retry_after_seconds > 0);
  assert.equal(Number(clientBusy.headers.get('retry-after')), clientBusy.json.retry_after_seconds);

  for (let c = 1; c <= 5; c += 1) {
    for (let i = 0; i < 5; i += 1) {
      const res = await httpJson(app2.base, 'POST', '/api/auth/access-request', {
        headers: { 'x-forwarded-for': `203.0.113.${20 + c}` },
        body: { name: `Global ${c}-${i}`, contact: `g${c}-${i}@exemplo.com` },
      });
      assert.equal(res.status, 201);
    }
  }
  const globalBusy = await httpJson(app2.base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '203.0.113.99' },
    body: { name: 'Global 31', contact: 'g31@exemplo.com' },
  });
  assert.equal(globalBusy.status, 429);
  assert.equal(globalBusy.json.code, 'requests_busy');
});

test('A4: titular lista/apaga pedidos, convite com request_id marca invited, guarda bloqueia chave/outra conta e limpeza apaga new > 90 dias', async (t) => {
  let clock = Date.parse('2099-09-01T12:00:00.000Z');
  const { base, controlDb, apiKey, ownerCookie, betaCookie } = await buildRequestsApp(t, { now: () => clock });

  // Guarda do titular em /api/access/requests
  assert.equal((await httpJson(base, 'GET', '/api/access/requests')).status, 401);
  assert.equal((await httpJson(base, 'GET', '/api/access/requests', { key: apiKey })).json.code, 'needs_session');
  assert.equal((await httpJson(base, 'GET', '/api/access/requests', { cookie: betaCookie })).json.code, 'owner_only');
  assert.equal((await httpJson(base, 'DELETE', '/api/access/requests/x', { key: apiKey })).json.code, 'needs_session');
  assert.equal((await httpJson(base, 'DELETE', '/api/access/requests/x', { cookie: betaCookie })).json.code, 'owner_only');

  // Cria 2 pedidos em instantes distintos (mais novo primeiro)
  assert.equal((await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.30' },
    body: { name: 'Maria Souza', contact: 'maria@exemplo.com', interests: ['rotina'] },
  })).status, 201);
  clock += 5000;
  assert.equal((await httpJson(base, 'POST', '/api/auth/access-request', {
    headers: { 'x-forwarded-for': '198.51.100.31' },
    body: { name: 'Pedro Lima', contact: '(84) 99999-0000', interests: ['dinheiro'] },
  })).status, 201);

  const list1 = await httpJson(base, 'GET', '/api/access/requests', { cookie: ownerCookie });
  assert.equal(list1.status, 200);
  assert.equal(list1.headers.get('cache-control'), 'no-store');
  assert.deepEqual(list1.json.requests.map((r) => r.name), ['Pedro Lima', 'Maria Souza']);

  const [pedroReq, mariaReq] = list1.json.requests;

  // Convite com request_id inexistente -> 404 not_found e sem gravar convite
  const missingReq = await httpJson(base, 'POST', '/api/access/invites', {
    cookie: ownerCookie,
    body: { name_hint: 'Fantasma', request_id: 'nao-existe' },
  });
  assert.equal(missingReq.status, 404);
  assert.equal(missingReq.json.code, 'not_found');
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM praxis_invites').pluck().get(), 0);

  // Convite com request_id válido -> marca pedido como invited com invite_id
  const invited = await httpJson(base, 'POST', '/api/access/invites', {
    cookie: ownerCookie,
    body: { name_hint: 'Maria', request_id: mariaReq.id },
  });
  assert.equal(invited.status, 201);
  assert.equal(invited.json.invite.request_id, mariaReq.id);

  const list2 = await httpJson(base, 'GET', '/api/access/requests', { cookie: ownerCookie });
  const mariaUpdated = list2.json.requests.find((r) => r.id === mariaReq.id);
  assert.equal(mariaUpdated.status, 'invited');
  assert.equal(mariaUpdated.invite_id, invited.json.invite.id);

  // DELETE pedido -> 200 ok; inexistente -> 404 not_found
  const del = await httpJson(base, 'DELETE', `/api/access/requests/${pedroReq.id}`, { cookie: ownerCookie });
  assert.equal(del.status, 200);
  assert.deepEqual(del.json, { ok: true });

  const delMissing = await httpJson(base, 'DELETE', `/api/access/requests/${pedroReq.id}`, { cookie: ownerCookie });
  assert.equal(delMissing.status, 404);
  assert.equal(delMissing.json.code, 'not_found');

  // Limpeza de pedidos 'new' com mais de 90 dias (preserva 'new' recente e 'invited' antigo)
  const now90 = Date.parse('2099-12-10T12:00:00.000Z');
  const oldIso = new Date(now90 - 91 * 86400_000).toISOString();
  const recentIso = new Date(now90 - 30 * 86400_000).toISOString();
  const ins = controlDb.prepare(`
    INSERT INTO praxis_access_requests (id, name, contact, contact_key, interests, created_at, status, invite_id)
    VALUES (?, ?, ?, ?, '[]', ?, ?, ?)
  `);
  ins.run('req-old-new', 'Antigo', 'old@exemplo.com', 'old@exemplo.com', oldIso, 'new', null);
  ins.run('req-recent-new', 'Recente', 'rec@exemplo.com', 'rec@exemplo.com', recentIso, 'new', null);
  ins.run('req-old-invited', 'Convidado Antigo', 'inv@exemplo.com', 'inv@exemplo.com', oldIso, 'invited', 'inv-1');

  const swept = cleanupExpiredAccessRequests(controlDb, { now: now90 });
  assert.equal(swept.removedCount, 1);
  const remainingIds = controlDb.prepare('SELECT id FROM praxis_access_requests ORDER BY id').pluck().all();
  assert.equal(remainingIds.includes('req-old-new'), false);
  assert.equal(remainingIds.includes('req-recent-new'), true);
  assert.equal(remainingIds.includes('req-old-invited'), true);
  assert.equal(remainingIds.includes(mariaReq.id), true);
});
