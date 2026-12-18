import test from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { Firestore } from '@google-cloud/firestore';
import { createTestDb } from './test-support/helpers.mjs';
import { initAuthSchema, createUser, createSession, createApiAuthMiddleware, LEGACY_OWNER } from './praxisAuth.js';
import { TERMS_VERSION } from './lib/legal.js';
import { deleteAccountRecords } from './lib/accountDeletion.js';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { createFirestoreDriver } from './storage/firestore/driver.js';
import { registerOpsRoutes } from './routes/ops.js';
import {
  SUPPORT_DAILY_LIMIT,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_SUBJECT_MAX,
  initSupportSchema,
  parseSupportEmail,
  validateSupportInput,
  createSupportService,
} from './lib/support.js';
import { supportRequestsDomain } from './storage/domains/supportRequests.js';
import { createSupportRouter } from './routes/support.js';

function startTestApp(setup) {
  const app = express();
  app.use(express.json());
  setup(app);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function makeCookieHeader(db, userId) {
  let setCookie = [];
  const fakeRes = {
    getHeader(name) {
      return name.toLowerCase() === 'set-cookie' ? setCookie : undefined;
    },
    setHeader(name, value) {
      if (name.toLowerCase() === 'set-cookie') {
        setCookie = Array.isArray(value) ? value : [value];
      }
    },
  };
  createSession(db, userId, fakeRes, { secureCookie: false });
  const raw = setCookie.find((entry) => String(entry).startsWith('praxis_sid='));
  return raw ? String(raw).split(';')[0] : '';
}

function makeSupportEnv({ now = () => Date.parse('2026-12-18T14:00:00Z'), env = {} } = {}) {
  const db = createTestDb();
  initAuthSchema(db);
  initSupportSchema(db);

  const owner = createUser(db, { username: 'jota', password: 'owner-password-1', displayName: 'João' });
  db.prepare('UPDATE praxis_users SET legacy_owner = 1 WHERE id = ?').run(owner.id);
  const alice = createUser(db, { username: 'alice.sup', password: 'alice-password-1', displayName: 'Alice' });
  const bob = createUser(db, { username: 'bob.sup', password: 'bob-password-1', displayName: 'Bob' });
  const demo = createUser(db, { username: 'demo.sup', password: 'demo-password-1', displayName: 'Visitante' });
  db.prepare('UPDATE praxis_users SET is_demo = 1 WHERE id = ?').run(demo.id);
  db.prepare('UPDATE praxis_users SET terms_version = ?, terms_accepted_at = ? WHERE id IN (?, ?, ?)')
    .run(TERMS_VERSION, '2026-12-18T10:00:00Z', owner.id, alice.id, bob.id);

  // Vincula identidade Firebase com email_hint para Alice
  db.prepare(`
    INSERT INTO praxis_identities (id, provider, subject, user_id, email_hint, email_verified, sign_in_provider, created_at)
    VALUES ('id-alice', 'firebase', 'sub-alice', ?, 'alice@exemplo.test', 1, 'google.com', '2026-12-18T10:00:00Z')
  `).run(alice.id);

  const supportStorage = createStorage({
    driver: createSqliteDriver({ open: () => db, domains: [supportRequestsDomain] }),
    currentOwner: () => LEGACY_OWNER,
    domains: [supportRequestsDomain],
  });
  const support = createSupportService({ controlDb: db, storage: supportStorage, now });

  return { db, owner, alice, bob, demo, support, supportStorage, env };
}

test('validação de PRAXIS_SUPPORT_EMAIL aceita e-mail válido e descarta ausente/inválido/[PENDENTE]', () => {
  assert.equal(parseSupportEmail(undefined), null);
  assert.equal(parseSupportEmail(''), null);
  assert.equal(parseSupportEmail('   '), null);
  assert.equal(parseSupportEmail('[PENDENTE]'), null);
  assert.equal(parseSupportEmail('nao-e-email'), null);
  assert.equal(parseSupportEmail('a@b'), null);
  assert.equal(parseSupportEmail('suporte@onepraxis.app\nBcc:x@y.com'), null);
  assert.equal(parseSupportEmail('mailto:suporte@onepraxis.app'), null);
  assert.equal(parseSupportEmail('a..b@onepraxis.app'), null);
  assert.equal(parseSupportEmail('  Suporte@OnePraxis.App  '), 'suporte@onepraxis.app');
});

test('validação de assunto e mensagem rejeita vazio e acima de 2000 caracteres', () => {
  assert.equal(validateSupportInput({ subject: '', message: 'Oi' }).ok, false);
  assert.equal(validateSupportInput({ subject: 'Ajuda', message: '   ' }).ok, false);
  assert.equal(validateSupportInput({ subject: 'a'.repeat(SUPPORT_SUBJECT_MAX + 1), message: 'Ok' }).ok, false);
  assert.equal(validateSupportInput({ subject: 'Ajuda', message: 'm'.repeat(SUPPORT_MESSAGE_MAX + 1) }).ok, false);

  const ok = validateSupportInput({ subject: '  Dúvida sobre planos  ', message: 'm'.repeat(SUPPORT_MESSAGE_MAX) });
  assert.equal(ok.ok, true);
  assert.equal(ok.subject, 'Dúvida sobre planos');
  assert.equal(ok.message.length, SUPPORT_MESSAGE_MAX);
});

test('rotas /api/support: envio, limite de 5/dia por conta, isolamento, owner_only, resolver e exportação', async (t) => {
  let clockMs = Date.parse('2026-12-18T14:00:00Z'); // 11:00 em Fortaleza
  const envObj = { PRAXIS_SUPPORT_EMAIL: 'suporte@onepraxis.test' };
  const ctx = makeSupportEnv({ now: () => clockMs, env: envObj });
  t.after(() => ctx.db.close());

  const apiKey = 'test-agent-key-support';
  const scope = new AsyncLocalStorage();
  const dataStorage = { dataExport: { read: async () => ({ tasks: [] }) } };

  const server = await startTestApp((app) => {
    app.use(createApiAuthMiddleware({
      db: ctx.db,
      runAs: (ownerId, fn) => scope.run(ownerId, fn),
      apiKey,
    }));
    app.use('/api/support', createSupportRouter({
      support: ctx.support,
      env: () => envObj,
      now: () => clockMs,
    }));
    registerOpsRoutes(app, {
      apiDir: '/tmp',
      storage: dataStorage,
      supportRequests: (req) => ctx.support.exportRows(req.praxisOwner),
    });
  });
  t.after(() => server.close());

  const ownerCookie = makeCookieHeader(ctx.db, ctx.owner.id);
  const aliceCookie = makeCookieHeader(ctx.db, ctx.alice.id);
  const bobCookie = makeCookieHeader(ctx.db, ctx.bob.id);
  const demoCookie = makeCookieHeader(ctx.db, ctx.demo.id);

  // Chave de agente é barrada com 403 needs_session
  const keyRes = await fetch(`${server.base}/api/support/requests`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  assert.equal(keyRes.status, 403);
  assert.equal((await keyRes.json()).code, 'needs_session');

  // Config retorna email validado e limite diário
  const cfgRes = await fetch(`${server.base}/api/support/config`, { headers: { Cookie: aliceCookie } });
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.equal(cfg.support_email, 'suporte@onepraxis.test');
  assert.equal(cfg.daily_limit, SUPPORT_DAILY_LIMIT);
  assert.equal(cfg.sent_today, 0);
  assert.equal(cfg.remaining_today, SUPPORT_DAILY_LIMIT);

  // Quando PRAXIS_SUPPORT_EMAIL é inválido ou ausente, support_email é null
  envObj.PRAXIS_SUPPORT_EMAIL = '[PENDENTE]';
  const cfgInvalid = await (await fetch(`${server.base}/api/support/config`, { headers: { Cookie: aliceCookie } })).json();
  assert.equal(cfgInvalid.support_email, null);
  delete envObj.PRAXIS_SUPPORT_EMAIL;
  const cfgMissing = await (await fetch(`${server.base}/api/support/config`, { headers: { Cookie: aliceCookie } })).json();
  assert.equal(cfgMissing.support_email, null);

  // Demo não pode enviar pedido (403 demo_account), mas lê config sem erro
  const demoCfg = await fetch(`${server.base}/api/support/config`, { headers: { Cookie: demoCookie } });
  assert.equal(demoCfg.status, 200);
  assert.equal((await demoCfg.json()).can_submit, false);
  const demoPost = await fetch(`${server.base}/api/support/requests`, {
    method: 'POST',
    headers: { Cookie: demoCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: 'Oi', message: 'Sou demo' }),
  });
  assert.equal(demoPost.status, 403);
  assert.equal((await demoPost.json()).code, 'demo_account');

  // Alice envia 5 pedidos no mesmo dia; 6º dá 429
  for (let i = 1; i <= SUPPORT_DAILY_LIMIT; i += 1) {
    const res = await fetch(`${server.base}/api/support/requests`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: `Assunto ${i}`, message: `Mensagem da Alice ${i}` }),
    });
    assert.equal(res.status, 201, `pedido ${i} deveria ser aceito`);
    const body = await res.json();
    assert.equal(body.remaining_today, SUPPORT_DAILY_LIMIT - i);
    assert.equal(body.request.status, 'open');
  }

  const sixth = await fetch(`${server.base}/api/support/requests`, {
    method: 'POST',
    headers: { Cookie: aliceCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: 'Assunto 6', message: 'Estouro de cota' }),
  });
  assert.equal(sixth.status, 429);
  assert.equal((await sixth.json()).code, 'support_daily_limit');

  // Limite é por conta: Bob consegue enviar no mesmo dia
  const bobPost = await fetch(`${server.base}/api/support/requests`, {
    method: 'POST',
    headers: { Cookie: bobCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: 'Pedido do Bob', message: 'Preciso de ajuda com hábitos' }),
  });
  assert.equal(bobPost.status, 201);
  const bobTicket = (await bobPost.json()).request;

  // No dia seguinte em Fortaleza, Alice volta a conseguir enviar
  clockMs = Date.parse('2026-12-19T03:05:00Z'); // 00:05 do dia 19 em Fortaleza
  const nextDayRes = await fetch(`${server.base}/api/support/requests`, {
    method: 'POST',
    headers: { Cookie: aliceCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: 'Dia seguinte', message: 'Nova cota' }),
  });
  assert.equal(nextDayRes.status, 201);

  // Conta comum NÃO pode listar fila de suporte nem marcar resolvido (403 owner_only)
  const aliceList = await fetch(`${server.base}/api/support/requests`, { headers: { Cookie: aliceCookie } });
  assert.equal(aliceList.status, 403);
  assert.equal((await aliceList.json()).code, 'owner_only');

  const aliceResolve = await fetch(`${server.base}/api/support/requests/${bobTicket.id}/resolve`, {
    method: 'POST',
    headers: { Cookie: aliceCookie },
  });
  assert.equal(aliceResolve.status, 403);
  assert.equal((await aliceResolve.json()).code, 'owner_only');

  // Legacy owner vê todos os pedidos (6 de Alice + 1 de Bob) e pode marcar como resolvido
  const ownerList = await fetch(`${server.base}/api/support/requests`, { headers: { Cookie: ownerCookie } });
  assert.equal(ownerList.status, 200);
  const { requests: allRequests } = await ownerList.json();
  assert.equal(allRequests.length, 7);
  const aliceRow = allRequests.find((r) => r.subject === 'Assunto 1');
  assert.equal(aliceRow.account_email, 'alice@exemplo.test');
  assert.equal(aliceRow.account_username, 'alice.sup');

  const resolveRes = await fetch(`${server.base}/api/support/requests/${bobTicket.id}/resolve`, {
    method: 'POST',
    headers: { Cookie: ownerCookie },
  });
  assert.equal(resolveRes.status, 200);
  const resolvedBody = await resolveRes.json();
  assert.equal(resolvedBody.request.status, 'resolved');
  assert.ok(resolvedBody.request.resolved_at);

  // Exportação leva APENAS os pedidos da própria conta (isolamento estrito)
  const aliceExport = await (await fetch(`${server.base}/api/export`, { headers: { Cookie: aliceCookie } })).json();
  assert.equal(aliceExport.support_requests.length, 6);
  assert.ok(aliceExport.support_requests.every((r) => r.subject !== 'Pedido do Bob'));

  const bobExport = await (await fetch(`${server.base}/api/export`, { headers: { Cookie: bobCookie } })).json();
  assert.equal(bobExport.support_requests.length, 1);
  assert.equal(bobExport.support_requests[0].subject, 'Pedido do Bob');
  assert.equal(bobExport.support_requests[0].status, 'resolved');

  // Exclusão da conta de Alice apaga TODOS os pedidos dela e preserva os do Bob
  const deleted = deleteAccountRecords(ctx.db, ctx.alice.id, { now: clockMs });
  assert.ok(deleted?.receiptId);
  const afterDelete = await (await fetch(`${server.base}/api/support/requests`, { headers: { Cookie: ownerCookie } })).json();
  assert.equal(afterDelete.requests.length, 1);
  assert.equal(afterDelete.requests[0].subject, 'Pedido do Bob');
});

for (const kind of ['sqlite', 'firestore']) {
  test(`paridade de storage (${kind}): domínio supportRequests cria, conta por dia, lista, resolve e apaga por conta`, {
    skip: kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST,
  }, async (t) => {
    const scope = new AsyncLocalStorage();
    let driver;
    let close;
    if (kind === 'sqlite') {
      const db = createTestDb();
      initSupportSchema(db);
      driver = createSqliteDriver({ open: () => db, domains: [supportRequestsDomain] });
      close = () => db.close();
    } else {
      const client = new Firestore({ projectId: 'demo-praxis-storage', host: process.env.FIRESTORE_EMULATOR_HOST, ssl: false });
      driver = createFirestoreDriver({ client, root: client.collection('supportRuns').doc(randomUUID()), domains: [supportRequestsDomain] });
      close = () => client.terminate();
    }
    t.after(close);

    const storage = createStorage({ driver, currentOwner: () => scope.getStore(), domains: [supportRequestsDomain] });
    await scope.run(LEGACY_OWNER, async () => {
      await storage.transaction(async (tx) => {
        const before = await tx.supportRequests.countByOwnerOnDay('user-a', '2026-12-18');
        assert.equal(before, 0);
        await tx.supportRequests.create({
          id: 'req-1',
          user_id: 'user-a',
          owner_ref: 'user-a',
          account_username: 'alice',
          account_name: 'Alice',
          account_email: 'alice@exemplo.test',
          subject: 'Primeiro',
          message: 'Ajuda 1',
          status: 'open',
          created_day: '2026-12-18',
          created_at: '2026-12-18T12:00:00.000Z',
          resolved_at: null,
        });
      });

      await storage.supportRequests.create({
        id: 'req-2',
        user_id: 'user-b',
        owner_ref: 'user-b',
        account_username: 'bob',
        account_name: 'Bob',
        account_email: '',
        subject: 'Segundo',
        message: 'Ajuda 2',
        status: 'open',
        created_day: '2026-12-18',
        created_at: '2026-12-18T13:00:00.000Z',
        resolved_at: null,
      });

      assert.equal(await storage.supportRequests.countByOwnerOnDay('user-a', '2026-12-18'), 1);
      assert.equal((await storage.supportRequests.listByOwner('user-a')).length, 1);
      assert.equal((await storage.supportRequests.listAll()).length, 2);

      const resolved = await storage.supportRequests.resolve('req-1', '2026-12-18T14:00:00.000Z');
      assert.equal(resolved.status, 'resolved');
      assert.equal(resolved.resolved_at, '2026-12-18T14:00:00.000Z');

      const removed = await storage.supportRequests.deleteByOwner('user-a', 'user-a');
      assert.equal(removed, 1);
      assert.equal((await storage.supportRequests.listAll()).length, 1);
      assert.equal((await storage.supportRequests.listByOwner('user-a')).length, 0);
    });
  });
}
