import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { SHOP_ITEMS, coinsForNetXp, getShopItemsByCategory } from './lib/shopCatalog.js';
import { createTasksRouter } from './routes/tasks.js';
import { createGamificationRouter } from './routes/gamification.js';
import { createGamificationService } from './services/routine/gamification.js';
import { sqliteStorageFor, tasksServiceFor } from './test-support/httpParity.fase3.mjs';
import { buildRouteCtx, createTestDb, fixedDate, requestJson, startTestServer } from './test-support/helpers.mjs';

const TODAY = '2026-10-15';
const NOW = () => new Date('2026-10-15T15:00:00Z');

async function setup(t, { dailyCap = 300 } = {}) {
  const db = createTestDb({ withTaskRoutine: true });
  const app = express();
  app.use(express.json());
  const { storage, scoped } = sqliteStorageFor(db);
  const ctx = buildRouteCtx(db, {
    getLocalDateString: fixedDate(TODAY),
    syncTaskToCalendar: () => ({ skipped: true }),
  });
  const tasks = tasksServiceFor(storage, ctx, { now: NOW, dailyCap });
  const gamification = createGamificationService({
    storage,
    getLocalDateString: fixedDate(TODAY),
    now: NOW,
    dailyCap,
  });
  app.use('/api/tasks', scoped(createTasksRouter({ tasks })));
  app.use('/api/gamification', scoped(createGamificationRouter({ gamification })));
  const server = await startTestServer(app);
  t.after(() => {
    db.close();
    return server.close();
  });
  const reqRaw = async (path, opts = {}) => {
    const res = await fetch(`${server.base}${path}`, {
      method: opts.method || 'GET',
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return {
    db,
    storage,
    req: (path, opts) => requestJson(server.base, path, opts),
    reqRaw,
  };
}

test('catálogo tem >= 4 temas, >= 4 molduras e >= 4 capas sem dinheiro real nem URL externa', () => {
  const purchasable = (cat) => getShopItemsByCategory(cat).filter((i) => !i.default);
  assert.ok(purchasable('theme').length >= 4, 'ao menos 4 temas compráveis');
  assert.ok(purchasable('frame').length >= 4, 'ao menos 4 molduras compráveis');
  assert.ok(purchasable('cover').length >= 4, 'ao menos 4 capas compráveis');
  const serialized = JSON.stringify(SHOP_ITEMS);
  assert.doesNotMatch(serialized, /https?:\/\//i, 'nenhuma imagem ou link externo no catálogo');
  assert.doesNotMatch(serialized, /R\$|BRL|USD|checkout|pagamento|asaas|stripe|pix/i, 'nenhum dinheiro real');
  assert.equal(coinsForNetXp(0), 0);
  assert.equal(coinsForNetXp(9), 0);
  assert.equal(coinsForNetXp(10), 1);
  assert.equal(coinsForNetXp(3465), 346);
});

test('moedas seguem 1 a cada 10 XP líquido, respeitam teto diário e estorno, saindo do registro coin_events', async (t) => {
  const { db, req } = await setup(t, { dailyCap: 30 });

  // 3 tarefas = 30 XP -> 3 moedas
  const created = [];
  for (let i = 0; i < 3; i += 1) {
    created.push(await req('/api/tasks', { method: 'POST', body: { title: `T${i}`, date: TODAY, status: 'completed' } }));
  }
  let shop = await req('/api/gamification/shop');
  assert.equal(shop.coins_balance, 3);

  // 4ª tarefa além do teto de 30 XP -> 0 XP e 0 moedas novas
  await req('/api/tasks', { method: 'POST', body: { title: 'Além do teto', date: TODAY, status: 'completed' } });
  shop = await req('/api/gamification/shop');
  assert.equal(shop.coins_balance, 3, 'excedente do teto não gera moeda');

  // Desmarcar uma tarefa estorna 10 XP e 1 moeda no registro coin_events
  await req(`/api/tasks/${created[0].id}`, { method: 'PUT', body: { status: 'pending' } });
  shop = await req('/api/gamification/shop');
  assert.equal(shop.coins_balance, 2);

  // Saldo vem do registro coin_events (soma ativa bate com coins_balance)
  const ledgerSum = db.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM coin_events WHERE reversed_date IS NULL').get().s;
  assert.equal(ledgerSum, 2);
});

test('compra é idempotente, nunca deixa saldo negativo, equipa só item possuído e evita farm por estorno pós-compra', async (t) => {
  const { db, req, reqRaw } = await setup(t, { dailyCap: 300 });

  // Sem moedas: comprar tema falha com 409 e saldo permanece 0
  const broke = await reqRaw('/api/gamification/shop/buy', { method: 'POST', body: { item_id: 'theme_ambar' } });
  assert.equal(broke.status, 409);
  assert.equal(broke.body.code, 'insufficient_coins');
  assert.equal(broke.body.coins_balance, 0);

  // Equipar item não comprado falha com 403
  const equipLocked = await reqRaw('/api/gamification/shop/equip', { method: 'POST', body: { item_id: 'theme_ambar' } });
  assert.equal(equipLocked.status, 403);
  assert.equal(equipLocked.body.code, 'item_not_owned');

  // Ganha 200 XP (20 tarefas) -> 20 moedas
  const taskIds = [];
  for (let i = 0; i < 20; i += 1) {
    const task = await req('/api/tasks', { method: 'POST', body: { title: `Meta ${i}`, date: TODAY, status: 'completed', allow_duplicate: true } });
    taskIds.push(task.id);
  }
  assert.equal((await req('/api/gamification/shop')).coins_balance, 20);

  // Compra theme_ambar (20 moedas)
  const buy1 = await req('/api/gamification/shop/buy', { method: 'POST', body: { item_id: 'theme_ambar' } });
  assert.equal(buy1.purchased, true);
  assert.equal(buy1.already_owned, false);
  assert.equal(buy1.coins_balance, 0);
  assert.ok(buy1.owned_item_ids.includes('theme_ambar'));

  // Comprar de novo o mesmo item é idempotente (200, não cobra duas vezes, saldo continua 0)
  const buy2 = await req('/api/gamification/shop/buy', { method: 'POST', body: { item_id: 'theme_ambar' } });
  assert.equal(buy2.purchased, false);
  assert.equal(buy2.already_owned, true);
  assert.equal(buy2.coins_balance, 0);
  const spendRows = db.prepare("SELECT COUNT(*) AS c FROM coin_events WHERE kind = 'spend' AND source_id = 'theme_ambar'").get().c;
  assert.equal(spendRows, 1);

  // Equipar tema comprado grava no perfil da conta
  const eq = await req('/api/gamification/shop/equip', { method: 'POST', body: { item_id: 'theme_ambar' } });
  assert.equal(eq.equipped.theme, 'theme_ambar');
  assert.equal((await req('/api/gamification')).equipped.theme, 'theme_ambar');

  // Tentar comprar outro item com saldo 0 falha e não fica negativo
  const noCoins = await reqRaw('/api/gamification/shop/buy', { method: 'POST', body: { item_id: 'frame_ouro_fino' } });
  assert.equal(noCoins.status, 409);
  assert.equal(noCoins.body.coins_balance, 0);

  // Anti-exploit: desmarcar tarefas pós-compra NÃO permite ficar negativo nem gerar moedas grátis ao remarcar
  for (const id of taskIds.slice(0, 10)) {
    await req(`/api/tasks/${id}`, { method: 'PUT', body: { status: 'pending' } });
  }
  assert.equal((await req('/api/gamification/shop')).coins_balance, 0, 'saldo exibido nunca é negativo');
  for (const id of taskIds.slice(0, 10)) {
    await req(`/api/tasks/${id}`, { method: 'PUT', body: { status: 'completed' } });
  }
  assert.equal((await req('/api/gamification/shop')).coins_balance, 0, 'remarcar depois de gastar não fabrica moedas novas');
});
