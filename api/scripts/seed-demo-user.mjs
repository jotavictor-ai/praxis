#!/usr/bin/env node
/**
 * Semeia (ou reinicializa com --reset) a conta isolada de demonstração ("demo").
 *
 * Uso:
 *   PRAXIS_DEMO_PASSWORD='...' node api/scripts/seed-demo-user.mjs
 *   PRAXIS_DEMO_PASSWORD='...' node api/scripts/seed-demo-user.mjs --reset
 *   node api/scripts/seed-demo-user.mjs --dev        (senha fixa de desenvolvimento, só máquina local)
 *   PRAXIS_DEMO_PASSWORD='...' node api/scripts/seed-demo-user.mjs --adopt
 *     (assume um usuário "demo" já existente que ainda não é conta de demonstração)
 *
 * Regras de segurança:
 * - Cria/atualiza a conta `demo` em praxis_users com `legacy_owner = 0` e `is_demo = 1`.
 * - Usuário "demo" já existente com is_demo diferente de 1 aborta, salvo --adopt: nada nele é tocado.
 * - PRAXIS_DEMO_PASSWORD é obrigatória; a senha fixa de desenvolvimento só vale com --dev.
 * - Grava dados EXCLUSIVAMENTE no banco isolado `<PRAXIS_DATA_DIR>/users/<id>.db`.
 * - NUNCA altera nem apaga dados do banco do titular (`praxis.db`).
 * - Massa 100% fictícia (zero dado real, zero CNPJ/telefone real).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { resolveDbPath } from '../lib/dbInit.js';
import { initAuthSchema, createUser } from '../praxisAuth.js';
import {
  DEFAULT_DEV_PASSWORD,
  DEMO_DISPLAY_NAME,
  DEMO_USERNAME,
  localToday,
  populateDemoDatabase,
  prepareDemoSchema,
} from '../lib/demoSeed.js';

function ensureDemoAccount(controlDb, { password, reset, adopt }) {
  initAuthSchema(controlDb);
  const existing = controlDb
    .prepare('SELECT id, username, display_name, legacy_owner, is_demo FROM praxis_users WHERE lower(username) = ?')
    .get(DEMO_USERNAME);

  if (existing) {
    if (existing.legacy_owner) {
      throw new Error('Abortado: conta "demo" marcada como titular legado.');
    }
    if (Number(existing.is_demo) !== 1 && !adopt) {
      throw new Error('Abortado: já existe o usuário "demo" e ele não é conta de demonstração (is_demo diferente de 1). Nada foi alterado. Para assumir essa conta, rode de novo com --adopt.');
    }
    const hash = bcrypt.hashSync(password, 10);
    controlDb.transaction(() => {
      controlDb.prepare(
        'UPDATE praxis_users SET display_name = ?, is_demo = 1, password_hash = ? WHERE id = ?',
      ).run(DEMO_DISPLAY_NAME, hash, existing.id);
      if (reset) {
        controlDb.prepare('DELETE FROM praxis_sessions WHERE user_id = ?').run(existing.id);
      }
    })();
    return { id: existing.id, username: existing.username, created: false };
  }

  const created = createUser(controlDb, {
    username: DEMO_USERNAME,
    password,
    displayName: DEMO_DISPLAY_NAME,
    isDemo: true,
  });
  return { id: created.id, username: created.username, created: true };
}

/**
 * Executa o seed da conta demo de forma isolada e idempotente.
 * @param {object} [options]
 * @param {string} [options.controlDbDir] Pasta do praxis.db de controle
 * @param {string} [options.dataDir] Pasta base PRAXIS_DATA_DIR (onde fica users/<id>.db)
 * @param {string} [options.password] Senha da conta demo
 * @param {boolean} [options.reset] Se true, apaga e recria apenas o banco da conta demo
 * @param {string} [options.today] Data local YYYY-MM-DD (padrão: hoje em America/Fortaleza)
 * @param {boolean} [options.adopt] Se true, assume um usuário "demo" existente que ainda não é demo
 * @param {boolean} [options.dev] Se true e sem senha informada, usa a senha fixa de desenvolvimento
 */
export function seedDemoUser({
  controlDbDir,
  dataDir,
  password,
  reset = false,
  today = localToday(),
  adopt = false,
  dev = false,
} = {}) {
  const apiDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const resolvedControlDir = controlDbDir || process.env.PRAXIS_DB_DIR || apiDir;
  const resolvedDataDir = dataDir || process.env.PRAXIS_DATA_DIR || path.join(apiDir, 'data');

  const secret = String(password || process.env.PRAXIS_DEMO_PASSWORD || (dev ? DEFAULT_DEV_PASSWORD : '')).trim();
  if (secret.length < 10) {
    throw new Error('Defina PRAXIS_DEMO_PASSWORD com pelo menos 10 caracteres (ou use --dev para a senha fixa de desenvolvimento).');
  }

  const controlDbPath = resolveDbPath(resolvedControlDir);
  const controlDb = new Database(controlDbPath);
  controlDb.pragma('busy_timeout = 5000');

  let demoUser;
  try {
    demoUser = ensureDemoAccount(controlDb, { password: secret, reset, adopt });
  } finally {
    controlDb.close();
  }

  const usersDir = path.join(resolvedDataDir, 'users');
  fs.mkdirSync(usersDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(usersDir, 0o700);
  const demoDbPath = path.join(usersDir, `${demoUser.id}.db`);

  if (reset) {
    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(demoDbPath + suffix, { force: true });
    }
  }

  const demoDb = new Database(demoDbPath);
  demoDb.pragma('busy_timeout = 5000');
  demoDb.pragma('journal_mode = WAL');
  try {
    fs.chmodSync(demoDbPath, 0o600);
    prepareDemoSchema(demoDb);
    populateDemoDatabase(demoDb, today);

    const summary = {
      user_id: demoUser.id,
      username: demoUser.username,
      display_name: DEMO_DISPLAY_NAME,
      is_demo: true,
      db_path: demoDbPath,
      reset: Boolean(reset),
      counts: {
        tasks: demoDb.prepare("SELECT COUNT(*) FROM tasks WHERE category != 'ideias'").pluck().get(),
        ideas: demoDb.prepare("SELECT COUNT(*) FROM tasks WHERE category = 'ideias'").pluck().get(),
        habits: demoDb.prepare("SELECT COUNT(*) FROM habits WHERE kind = 'simple'").pluck().get(),
        habit_logs: demoDb.prepare('SELECT COUNT(*) FROM habit_logs').pluck().get(),
        focus_sessions: demoDb.prepare('SELECT COUNT(*) FROM focus_sessions').pluck().get(),
        finance_accounts: demoDb.prepare('SELECT COUNT(*) FROM finance_accounts').pluck().get(),
        finance_transactions: demoDb.prepare('SELECT COUNT(*) FROM finance_transactions').pluck().get(),
        biz_clients: demoDb.prepare('SELECT COUNT(*) FROM biz_clients').pluck().get(),
        biz_deals: demoDb.prepare('SELECT COUNT(*) FROM biz_deals').pluck().get(),
        ops_monitors: demoDb.prepare('SELECT COUNT(*) FROM ops_monitors').pluck().get(),
        crm_accounts: demoDb.prepare('SELECT COUNT(*) FROM crm_accounts').pluck().get(),
        content_cards: demoDb.prepare('SELECT COUNT(*) FROM content_cards').pluck().get(),
        content_pending_approval: demoDb.prepare("SELECT COUNT(*) FROM content_cards WHERE stage = 'aprovacao'").pluck().get(),
        goals: demoDb.prepare('SELECT COUNT(*) FROM goals').pluck().get(),
        purchase_items: demoDb.prepare('SELECT COUNT(*) FROM purchase_items').pluck().get(),
      },
    };
    return summary;
  } finally {
    demoDb.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const reset = process.argv.includes('--reset');
  const adopt = process.argv.includes('--adopt');
  const dev = process.argv.includes('--dev');
  try {
    const result = seedDemoUser({ reset, adopt, dev });
    console.log(
      `[demo-seed] conta "${result.username}" (${result.user_id.slice(0, 8)}…) ${reset ? 'reinicializada' : 'pronta'} em ${result.db_path}`,
    );
    console.log(JSON.stringify(result.counts));
  } catch (error) {
    console.error(`[demo-seed] erro: ${error.message}`);
    process.exitCode = 1;
  }
}
