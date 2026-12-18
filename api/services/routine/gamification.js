/**
 * Gamificação sobre a camada assíncrona, com o comportamento da rota antiga (oráculos em
 * test-support/oracles/gamification.bcbadad.js, xpEvents e gamification-lib):
 *
 * - GET /: total = soma dos eventos ativos (nunca negativo), nível e progresso, conquistas
 *   `unlocked_date DESC` (NULL por último, depois id), XP da semana (segunda 00:00 de Fortaleza em UTC,
 *   sem o saldo inicial). Leituras na mesma transação: um retrato só.
 * - POST /add-xp: prêmio manual com origem única nova (UUID); depois avalia conquistas (sem bônus).
 *   O prêmio e a avaliação são duas transações, como na antiga.
 * - POST /check-achievements: avalia, desbloqueia e paga o bônus de cada conquista nova
 *   (`achievement`/id, `xp_reward`) e recalcula o espelho, tudo na MESMA transação.
 *
 * Conquistas novas voltam ordenadas por id (a antiga lia `WHERE id IN (...)` pelo índice da chave).
 * O dia do desbloqueio é a data UTC do relógio injetado (`new Date().toISOString()` da antiga).
 *
 * Diferenças intencionais (nenhum consumidor manda; tela e Alfred mandam inteiro positivo):
 * (1) falha no bônus desfaz também o desbloqueio (a antiga deixava a conquista aberta sem XP);
 * (2) valor de XP que não vira inteiro seguro e id não textual em `habits_order` de ritual antigo
 *     viram `sqlite_coercion_unsupported`.
 */
import { randomUUID } from 'node:crypto';
import {
  getLevel,
  LEVELS,
  parseFeaturedAchievementIds,
  pendingAchievements,
  validateFeaturedAchievements,
} from '../../lib/gamification.js';
import { GAMIFICATION_PROFILE_DEFAULT, GAMIFICATION_PROFILE_ID } from '../../lib/gamificationSchema.js';
import { DEFAULT_EQUIPPED, SHOP_ITEMS, coinBaseXp, coinsForNetXp, getShopItem } from '../../lib/shopCatalog.js';
import { fortalezaDay } from '../../lib/dayStreak.js';
import { resolveCommunityUrl } from '../../lib/community.js';
import { earnedXpOnDay, resolveXpDailyCap } from '../../lib/xpRules.js';
import { compareSqlite } from '../../storage/sqliteOrder.js';
import { sqlStamp } from './affinity.js';
import { summarizeCoinLedger, syncCoinsForXp } from './coins.js';
import { planXp, applyXp, awardXp, clampTotal } from './xp.js';

/** Segunda-feira 00:00 em America/Fortaleza (UTC-3, sem horário de verão) como 'YYYY-MM-DD HH:MM:SS' UTC. */
export function weekStartUtc(todayYmd) {
  const [y, m, d] = todayYmd.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return `${date.toISOString().slice(0, 10)} 03:00:00`;
}

export function createGamificationService({ storage, getLocalDateString, now = () => new Date(), newId = randomUUID, dailyCap, onProgressChange = null, env = process.env }) {
  if (!storage?.xpEvents || !storage?.achievementFacts || typeof storage.transaction !== 'function') throw new TypeError('gamification service requires storage');
  if (typeof getLocalDateString !== 'function') throw new TypeError('gamification service requires getLocalDateString');
  const deps = { now, newId, getLocalDateString, dailyCap };
  const notifyProgress = async () => {
    if (typeof onProgressChange !== 'function') return;
    try { await onProgressChange(); } catch { /* melhor esforço: não falha a gravação principal */ }
  };

  /** Avalia e desbloqueia dentro da transação; devolve as linhas novas, por id. Só LÊ antes de gravar. */
  async function readUnlocks(tx) {
    const achievements = await tx.achievements.list();
    const facts = await tx.achievementFacts.load();
    const today = now().toISOString().split('T')[0];
    const ids = pendingAchievements(facts, achievements, { getLocalDateString });
    return { today, fresh: ids.map((id) => achievements.find((a) => a.id === id)) };
  }
  async function writeUnlocks(tx, { today, fresh }) {
    for (const a of fresh) await tx.achievements.patch(a.id, { unlocked_date: today });
    return fresh.map((a) => ({ ...a, unlocked_date: today })).sort((a, b) => compareSqlite(a.id, b.id));
  }

  function normalizeProfile(row) {
    return {
      ...GAMIFICATION_PROFILE_DEFAULT,
      ...(row || {}),
      id: GAMIFICATION_PROFILE_ID,
      equipped_theme: getShopItem(row?.equipped_theme)?.category === 'theme' ? row.equipped_theme : DEFAULT_EQUIPPED.theme,
      equipped_frame: getShopItem(row?.equipped_frame)?.category === 'frame' ? row.equipped_frame : DEFAULT_EQUIPPED.frame,
      equipped_cover: getShopItem(row?.equipped_cover)?.category === 'cover' ? row.equipped_cover : DEFAULT_EQUIPPED.cover,
    };
  }

  function ownedIdsFrom(inventoryRows) {
    const owned = new Set(SHOP_ITEMS.filter((item) => item.default).map((item) => item.id));
    for (const row of inventoryRows || []) {
      if (row?.item_id && getShopItem(row.item_id)) owned.add(row.item_id);
    }
    return [...owned];
  }

  function equippedFrom(profile) {
    return {
      theme: profile.equipped_theme,
      frame: profile.equipped_frame,
      cover: profile.equipped_cover,
    };
  }

  async function summary() {
    const today = getLocalDateString();
    const since = weekStartUtc(today);
    const capDay = fortalezaDay(now());
    const effectiveCap = Number.isInteger(dailyCap) && dailyCap >= 0 ? dailyCap : resolveXpDailyCap();
    const { raw, achievements, week, events, profileRow, coinRows, inventoryRows } = await storage.transaction(async (tx) => ({
      raw: await tx.xpEvents.activeTotal(),
      achievements: await tx.achievements.list(),
      week: await tx.xpEvents.weekTotal(since),
      events: await tx.xpEvents.list(),
      profileRow: tx.gamificationProfile ? await tx.gamificationProfile.get() : null,
      coinRows: tx.coinEvents ? await tx.coinEvents.list() : [],
      inventoryRows: tx.shopInventory ? await tx.shopInventory.list() : [],
    }));
    const xpTotal = clampTotal(raw);
    const levelInfo = getLevel(xpTotal);
    let progress_pct = 100;
    if (levelInfo.next_level_xp !== null) {
      const xpInLevel = xpTotal - levelInfo.current_xp;
      const xpNeeded = levelInfo.next_level_xp - levelInfo.current_xp;
      progress_pct = xpNeeded > 0 ? Math.round((xpInLevel / xpNeeded) * 100) : 0;
    }
    const profile = normalizeProfile(profileRow);
    const unlockedSet = new Set(achievements.filter((a) => Boolean(a.unlocked_date)).map((a) => a.id));
    const featuredIds = parseFeaturedAchievementIds(profile.featured_achievements_json).filter((id) => unlockedSet.has(id));
    const featuredSet = new Set(featuredIds);
    const enrichedAchievements = achievements.map((a) => ({
      ...a,
      unlocked: Boolean(a.unlocked_date),
      unlocked_at: a.unlocked_date || null,
      featured: featuredSet.has(a.id),
    }));
    const byId = new Map(enrichedAchievements.map((a) => [a.id, a]));
    const featured_achievements = featuredIds.map((id) => byId.get(id)).filter(Boolean);

    const ledger = summarizeCoinLedger(coinRows);
    const pendingCoinDelta = coinsForNetXp(coinBaseXp(xpTotal, events)) - ledger.earned;
    const coinsRaw = ledger.rawBalance + pendingCoinDelta;
    const coins_balance = Math.max(0, coinsRaw);
    const owned_item_ids = ownedIdsFrom(inventoryRows);

    return {
      xp_total: xpTotal,
      level: levelInfo.level,
      level_name: levelInfo.name,
      current_level_xp: levelInfo.current_xp,
      next_level_xp: levelInfo.next_level_xp,
      max_level: LEVELS.length,
      progress_pct,
      achievements: enrichedAchievements,
      featured_achievement_ids: featuredIds,
      featured_achievements,
      xp_week: Number(week) || 0,
      xp_today: earnedXpOnDay(events, capDay),
      xp_daily_cap: effectiveCap,
      coins_balance,
      coins_earned_total: ledger.earned + pendingCoinDelta,
      coins_spent_total: ledger.spent,
      equipped: equippedFrom(profile),
      owned_item_ids,
      community_url: resolveCommunityUrl(env),
    };
  }

  async function setFeaturedAchievements(achievementIds) {
    return storage.transaction(async (tx) => {
      const achievements = await tx.achievements.list();
      const existingProfile = normalizeProfile(tx.gamificationProfile ? await tx.gamificationProfile.get() : null);
      const check = validateFeaturedAchievements(achievementIds, achievements);
      if (!check.ok) return { status: 400, body: { error: check.error, code: check.code } };
      const stamp = sqlStamp(now());
      const nextProfile = {
        ...existingProfile,
        id: GAMIFICATION_PROFILE_ID,
        featured_achievements_json: JSON.stringify(check.ids),
        updated_date: stamp,
      };
      await tx.gamificationProfile.save(nextProfile);
      const byId = new Map(achievements.map((a) => [a.id, { ...a, unlocked: Boolean(a.unlocked_date), unlocked_at: a.unlocked_date || null, featured: check.ids.includes(a.id) }]));
      return {
        status: 200,
        body: {
          featured_achievement_ids: check.ids,
          featured_achievements: check.ids.map((id) => byId.get(id)).filter(Boolean),
        },
      };
    });
  }

  async function shop() {
    return storage.transaction(async (tx) => {
      const rawXp = await tx.xpEvents.activeTotal();
      const coinRows = await tx.coinEvents.list();
      const inventoryRows = await tx.shopInventory.list();
      const profile = normalizeProfile(await tx.gamificationProfile.get());
      const xpTotal = clampTotal(rawXp);
      const stamp = sqlStamp(now());
      const events = await tx.xpEvents.list();
      const coins = await syncCoinsForXp(tx, { coinRows, xpTotal: coinBaseXp(xpTotal, events), stamp, newId });
      const ownedSet = new Set(ownedIdsFrom(inventoryRows));
      const equipped = equippedFrom(profile);
      const items = SHOP_ITEMS.map((item) => ({
        ...item,
        owned: ownedSet.has(item.id),
        equipped: equipped[item.category] === item.id,
      }));
      return {
        coins_balance: coins.balance,
        coins_earned_total: coins.earned,
        coins_spent_total: coins.spent,
        equipped,
        owned_item_ids: [...ownedSet],
        items,
      };
    });
  }

  async function buyItem(itemId) {
    const item = getShopItem(itemId);
    if (!item) {
      return { status: 404, body: { error: 'Item não encontrado na loja.', code: 'shop_item_not_found' } };
    }
    return storage.transaction(async (tx) => {
      const rawXp = await tx.xpEvents.activeTotal();
      const coinRows = await tx.coinEvents.list();
      const existingOwned = await tx.shopInventory.get(item.id);
      const inventoryRows = await tx.shopInventory.list();
      const profile = normalizeProfile(await tx.gamificationProfile.get());
      const xpTotal = clampTotal(rawXp);
      const stamp = sqlStamp(now());
      const events = await tx.xpEvents.list();

      const coins = await syncCoinsForXp(tx, { coinRows, xpTotal: coinBaseXp(xpTotal, events), stamp, newId });
      const ownedSet = new Set(ownedIdsFrom(inventoryRows));

      if (item.default || existingOwned) {
        return {
          status: 200,
          body: {
            purchased: false,
            already_owned: true,
            item,
            coins_balance: coins.balance,
            equipped: equippedFrom(profile),
            owned_item_ids: [...ownedSet],
          },
        };
      }

      if (coins.rawBalance < item.price) {
        return {
          status: 409,
          body: {
            error: 'Você ainda não tem moedas suficientes para este item.',
            code: 'insufficient_coins',
            coins_balance: coins.balance,
            required: item.price,
          },
        };
      }

      await tx.coinEvents.create({
        id: newId(),
        kind: 'spend',
        source_type: 'shop_item',
        source_id: item.id,
        amount: -item.price,
        reason: `Compra na loja: ${item.name}`,
        created_date: stamp,
        reversed_date: null,
      });
      await tx.shopInventory.create({
        id: item.id,
        item_id: item.id,
        category: item.category,
        price_paid: item.price,
        acquired_at: stamp,
      });

      ownedSet.add(item.id);
      return {
        status: 200,
        body: {
          purchased: true,
          already_owned: false,
          item,
          coins_balance: Math.max(0, coins.rawBalance - item.price),
          equipped: equippedFrom(profile),
          owned_item_ids: [...ownedSet],
        },
      };
    });
  }

  async function equipItem(itemId) {
    const item = getShopItem(itemId);
    if (!item) {
      return { status: 404, body: { error: 'Item não encontrado na loja.', code: 'shop_item_not_found' } };
    }
    const res = await storage.transaction(async (tx) => {
      const existingOwned = item.default ? true : Boolean(await tx.shopInventory.get(item.id));
      const profile = normalizeProfile(await tx.gamificationProfile.get());
      if (!existingOwned) {
        return {
          status: 403,
          body: {
            error: 'Adquira este item na loja antes de equipar.',
            code: 'item_not_owned',
          },
        };
      }
      const fieldByCategory = {
        theme: 'equipped_theme',
        frame: 'equipped_frame',
        cover: 'equipped_cover',
      };
      const nextProfile = {
        ...profile,
        id: GAMIFICATION_PROFILE_ID,
        [fieldByCategory[item.category]]: item.id,
        updated_date: sqlStamp(now()),
      };
      await tx.gamificationProfile.save(nextProfile);
      return {
        status: 200,
        body: {
          equipped: equippedFrom(nextProfile),
          item,
        },
      };
    });
    if (res.status === 200) await notifyProgress();
    return res;
  }

  /** `amount` e `reason` já validados pela rota (400). */
  async function addXp({ amount, reason, eventDate }) {
    const award = await storage.transaction((tx) => awardXp(tx, {
      sourceType: 'manual',
      sourceId: newId(),
      amount,
      reason: typeof reason === 'string' ? reason : null,
      ...(eventDate !== undefined ? { eventDate } : {}),
    }, { ...deps, today: getLocalDateString() }));
    const newLevelInfo = getLevel(award.xp_total);
    const new_achievements = await storage.transaction(async (tx) => {
      const unlocks = await readUnlocks(tx);
      return writeUnlocks(tx, unlocks);
    });
    await notifyProgress();
    return {
      xp_total: award.xp_total,
      level: newLevelInfo.level,
      level_name: newLevelInfo.name,
      leveled_up: award.leveled_up,
      new_achievements,
      reason: reason || null,
    };
  }

  async function checkAchievements() {
    const res = await storage.transaction(async (tx) => {
      const unlocks = await readUnlocks(tx);
      const awards = [...unlocks.fresh].sort((a, b) => compareSqlite(a.id, b.id)).map((a) => ({
        sourceType: 'achievement', sourceId: a.id, amount: a.xp_reward || 0, reason: `Conquista: ${a.name}`,
      }));
      const plan = await planXp(tx, { awards }, { today: getLocalDateString(), dailyCap });
      const new_achievements = await writeUnlocks(tx, unlocks);
      const out = await applyXp(tx, plan, deps);
      return { new_achievements, bonus_xp: out.results.reduce((sum, r) => sum + r.awarded, 0) };
    });
    if (res.bonus_xp > 0) await notifyProgress();
    return res;
  }

  return Object.freeze({ summary, addXp, checkAchievements, setFeaturedAchievements, shop, buyItem, equipItem });
}
