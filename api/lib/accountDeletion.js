/**
 * Exclusão de conta (FROZEN 5.9, 12.4 e 12.6).
 *
 * Ordem: a conta entra no conjunto "apagando" (pedidos novos dela = 401) e espera até 30 s os que estão
 * em voo; uma transação no banco de controle apaga tudo que é dela, anonimiza o que precisa ficar e grava
 * o recibo e a purga pendente; as conexões fecham; arquivos e backups saem com a trava flock do
 * praxis-backup.sh presa por um processo filho. Sem a trava em 20 s, a purga fica na fila persistente
 * (praxis_pending_purges) e processPendingPurges termina depois.
 */
import { queueBillingCancel } from './billing/cancelQueue.js';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Marca que substitui o id da conta apagada onde a linha precisa ficar (auditoria MCP, convite gasto). */
export const DELETED_ACCOUNT_MARK = 'conta-apagada';
/** Padrão do id de conta criado pelo createUser, convite e Firebase: 16 bytes em hex. */
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const BACKUP_SUBDIRS = ['users', path.join('users', 'weekly'), path.join('users', 'monthly')];

export function isAccountId(value) {
  return typeof value === 'string' && ACCOUNT_ID.test(value);
}

export function accountHash(userId) {
  return createHash('sha256').update(String(userId)).digest('hex');
}

/** PRAXIS_DELETED_BACKUP_POLICY: retain mantém os backups; qualquer outro valor = purge (padrão). */
export function deletedBackupPolicy(env = process.env) {
  return String(env.PRAXIS_DELETED_BACKUP_POLICY ?? '').trim().toLowerCase() === 'retain' ? 'retain' : 'purge';
}

/** Pastas pela mesma regra do praxis-backup.sh: BACKUP_DIR, senão api/backups; PRAXIS_DATA_DIR, senão api/data. */
export function resolveDeletionDirs(apiDir, env = process.env) {
  return {
    dataDir: env.PRAXIS_DATA_DIR || path.join(apiDir, 'data'),
    backupDir: env.BACKUP_DIR || path.join(apiDir, 'backups'),
    uploadsDir: path.join(apiDir, 'uploads', 'captures'),
  };
}

/** Pedidos em voo por conta e o conjunto "apagando" (12.4). Em memória, por processo. */
export function createAccountActivity() {
  const inflight = new Map();
  const deleting = new Set();
  const waiters = new Set();

  const notify = () => { for (const wake of [...waiters]) wake(); };

  return {
    isDeleting: (userId) => deleting.has(userId),
    markDeleting: (userId) => { deleting.add(userId); },
    unmark: (userId) => { deleting.delete(userId); },
    inflight: (userId) => inflight.get(userId)?.size || 0,
    /** Guarda o próprio res do pedido até a resposta terminar ou a conexão cair (uma vez só). */
    track(userId, res) {
      let set = inflight.get(userId);
      if (!set) {
        set = new Set();
        inflight.set(userId, set);
      }
      set.add(res);
      const leave = () => {
        if (!set.delete(res)) return;
        if (set.size === 0 && inflight.get(userId) === set) inflight.delete(userId);
        notify();
      };
      res.once('finish', leave);
      res.once('close', leave);
    },
    /**
     * Espera os pedidos da conta que não são `self` (o res do próprio pedido de exclusão), ou o prazo.
     * Pelo objeto e não pela contagem: o close do próprio DELETE (socket caído) não libera a espera (QA r1 Q1).
     */
    waitIdle(userId, { self = null, timeoutMs = 30_000 } = {}) {
      const others = () => {
        const set = inflight.get(userId);
        if (!set) return 0;
        return set.size - (self && set.has(self) ? 1 : 0);
      };
      return new Promise((resolve) => {
        let timer = null;
        const check = () => {
          if (others() > 0) return;
          waiters.delete(check);
          clearTimeout(timer);
          resolve(true);
        };
        timer = setTimeout(() => { waiters.delete(check); resolve(others() === 0); }, timeoutMs);
        waiters.add(check);
        check();
      });
    },
  };
}

/**
 * Passo 1 (5.9 e 12.6): uma transação no banco de controle. Recusa (devolve null) se a conta não existe,
 * é titular ou demo. Grava o recibo (sem o id em claro) e a purga pendente, que só sai quando os arquivos saírem.
 */
export function deleteAccountRecords(controlDb, userId, { now = Date.now(), backupPolicy = 'purge' } = {}) {
  if (!isAccountId(userId)) throw new Error('id de conta fora do padrão');
  const nowIso = new Date(now).toISOString();
  const hasTable = (name) => Boolean(controlDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  return controlDb.transaction(() => {
    const user = controlDb.prepare('SELECT id, legacy_owner, is_demo FROM praxis_users WHERE id = ?').get(userId);
    if (!user || user.legacy_owner || user.is_demo) return null;
    const hadFirebase = Boolean(controlDb.prepare('SELECT 1 FROM praxis_identities WHERE user_id = ?').get(userId));

    controlDb.prepare('DELETE FROM praxis_sessions WHERE user_id = ?').run(userId);
    for (const table of ['praxis_oauth_tokens', 'praxis_oauth_codes', 'praxis_oauth_grants', 'praxis_oauth_requests', 'praxis_mcp_daily_writes', 'praxis_devices']) {
      if (hasTable(table)) controlDb.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
    }
    if (hasTable('praxis_mcp_audit')) {
      controlDb.prepare('UPDATE praxis_mcp_audit SET user_id = ? WHERE user_id = ?').run(DELETED_ACCOUNT_MARK, userId);
    }
    // 12.6: o convite gasto fica (o titular vê que foi usado), sem nome sugerido; o pedido de acesso ligado some.
    const invites = controlDb.prepare('SELECT id, request_id FROM praxis_invites WHERE used_by = ?').all(userId);
    if (hasTable('praxis_access_requests')) {
      const dropRequest = controlDb.prepare('DELETE FROM praxis_access_requests WHERE id = ? OR invite_id = ?');
      for (const invite of invites) dropRequest.run(invite.request_id ?? '', invite.id);
    }
    controlDb.prepare("UPDATE praxis_invites SET used_by = ?, name_hint = '', request_id = NULL WHERE used_by = ?")
      .run(DELETED_ACCOUNT_MARK, userId);
    controlDb.prepare('DELETE FROM praxis_identities WHERE user_id = ?').run(userId);
    // FROZEN LF2/3 2.3 e 12.7: antes de apagar, a assinatura e o cliente do Asaas vão para a fila de cancelamento;
    // os eventos de cobrança da conta ficam sem user_id.
    queueBillingCancel(controlDb, userId, nowIso);
    if (hasTable('praxis_billing_events')) {
      controlDb.prepare('UPDATE praxis_billing_events SET user_id = NULL WHERE user_id = ?').run(userId);
    }
    // Fase 5: o medidor da PraxIA guarda o id em claro; some com a conta.
    if (hasTable('praxis_ai_usage')) controlDb.prepare('DELETE FROM praxis_ai_usage WHERE owner_ref = ?').run(userId);
    // Fase E: participação no ranking opt-in sai com a conta.
    if (hasTable('praxis_ranking_entries')) controlDb.prepare('DELETE FROM praxis_ranking_entries WHERE owner_ref = ?').run(userId);
    // Fase G: pedidos de suporte da conta saem com ela.
    if (hasTable('praxis_support_requests')) controlDb.prepare('DELETE FROM praxis_support_requests WHERE user_id = ? OR owner_ref = ?').run(userId, userId);
    const removed = controlDb.prepare('DELETE FROM praxis_users WHERE id = ? AND legacy_owner = 0 AND is_demo = 0').run(userId);
    if (removed.changes !== 1) throw new Error('a conta mudou durante a exclusão');

    const receiptId = randomBytes(16).toString('hex');
    controlDb.prepare(`
      INSERT INTO praxis_account_deletions (id, account_hash, deleted_at, files_removed, backups_removed, backup_policy)
      VALUES (?, ?, ?, 0, 0, ?)
    `).run(receiptId, accountHash(userId), nowIso, backupPolicy);
    controlDb.prepare('INSERT OR REPLACE INTO praxis_pending_purges (id, queued_at) VALUES (?, ?)').run(userId, nowIso);
    return { receiptId, hadFirebase };
  }).immediate();
}

/**
 * Trava exclusiva no BACKUP_DIR por um processo filho flock (a mesma do praxis-backup.sh: `exec 9<dir; flock -x 9`).
 * Devolve { release } com a trava presa, ou null se ela não veio no prazo (ou o flock não existe).
 */
export function acquireBackupLock(backupDir, { timeoutSeconds = 20, flockBin = 'flock' } = {}) {
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const wait = timeoutSeconds > 0 ? ['-w', String(timeoutSeconds)] : ['-n'];
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
    let child;
    try {
      child = spawn(flockBin, ['-x', ...wait, backupDir, 'sh', '-c', 'echo trava; read _'], { stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return finish(null);
    }
    child.once('error', () => finish(null));
    child.once('exit', () => finish(null));
    child.stdout.once('data', () => finish({
      release: () => new Promise((done) => {
        if (child.exitCode !== null || child.signalCode !== null) return done();
        child.once('exit', () => done());
        child.stdin.end();
      }),
    }));
  });
}

function insideBase(base, target) {
  const relative = path.relative(path.resolve(base), path.resolve(target));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function removeFile(base, target) {
  if (!insideBase(base, target)) throw new Error('caminho fora da pasta base');
  try {
    fs.unlinkSync(target);
    return 1;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

function countFiles(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    total += entry.isDirectory() ? countFiles(path.join(dir, entry.name)) : 1;
  }
  return total;
}

/** Passos 3 e 4, com a trava já presa. Devolve { files, backups } removidos. */
function purgeLocked(userId, { dataDir, uploadsDir, backupDir, backupPolicy }) {
  let files = 0;
  const usersDb = path.join(dataDir, 'users');
  for (const suffix of ['', '-wal', '-shm']) files += removeFile(usersDb, path.join(usersDb, `${userId}.db${suffix}`));

  const audioBase = path.join(uploadsDir, 'users');
  const audioDir = path.join(audioBase, userId);
  if (insideBase(audioBase, audioDir) && fs.existsSync(audioDir)) {
    files += countFiles(audioDir);
    fs.rmSync(audioDir, { recursive: true, force: true });
  }

  let backups = 0;
  if (backupPolicy === 'purge') {
    // Mesmo padrão do backup_files.py, ancorado: um id que tenha o de A como prefixo não casa.
    const pattern = new RegExp(`^praxis-user-${userId}-\\d{8}_\\d{6}\\.db\\.gz$`);
    for (const sub of BACKUP_SUBDIRS) {
      const dir = path.join(backupDir, sub);
      let names = [];
      try { names = fs.readdirSync(dir); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      for (const name of names) if (pattern.test(name)) backups += removeFile(backupDir, path.join(dir, name));
    }
    dropUserCounts(backupDir, userId);
  }
  return { files, backups };
}

/** Tira user_counts[<id>] do last-backup.json, trocando o arquivo de uma vez. */
function dropUserCounts(backupDir, userId) {
  const file = path.join(backupDir, 'last-backup.json');
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return;
    throw error;
  }
  if (!meta?.user_counts || !Object.hasOwn(meta.user_counts, userId)) return;
  delete meta.user_counts[userId];
  const temp = path.join(backupDir, `.last-backup.${randomBytes(6).toString('hex')}.json`);
  fs.writeFileSync(temp, JSON.stringify(meta, null, 0) + '\n', { mode: 0o600 });
  fs.renameSync(temp, file);
}

/**
 * Passos 3 e 4 com a trava. Sem trava no prazo: { locked: false } e a purga continua pendente.
 * Com trava: remove, atualiza o recibo e tira a linha da fila.
 */
export async function purgeAccountFiles(controlDb, userId, deps) {
  const { backupDir, lockTimeoutSeconds = 20, flockBin = 'flock' } = deps;
  if (!isAccountId(userId)) throw new Error('id de conta fora do padrão');
  const lock = await acquireBackupLock(backupDir, { timeoutSeconds: lockTimeoutSeconds, flockBin });
  if (!lock) return { locked: false };
  try {
    const policy = deps.backupPolicy ?? deletedBackupPolicy();
    const { files, backups } = purgeLocked(userId, { ...deps, backupPolicy: policy });
    controlDb.transaction(() => {
      controlDb.prepare(`
        UPDATE praxis_account_deletions SET files_removed = files_removed + ?, backups_removed = backups_removed + ?
        WHERE account_hash = ?
      `).run(files, backups, accountHash(userId));
      controlDb.prepare('DELETE FROM praxis_pending_purges WHERE id = ?').run(userId);
    })();
    return { locked: true, files, backups };
  } finally {
    await lock.release();
  }
}

/** Fila persistente (12.4): roda no runPortaCleanup. Devolve quantas purgas terminaram. */
export async function processPendingPurges(controlDb, deps) {
  const pending = controlDb.prepare('SELECT id FROM praxis_pending_purges ORDER BY queued_at').pluck().all();
  let finished = 0;
  for (const userId of pending) {
    if (!isAccountId(userId)) continue;
    // Nunca apaga arquivo de conta que voltou a existir (não deveria acontecer: o id é aleatório).
    if (controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(userId)) {
      controlDb.prepare('DELETE FROM praxis_pending_purges WHERE id = ?').run(userId);
      continue;
    }
    try { deps.closeConnections?.(userId); } catch { /* melhor esforço */ }
    const result = await purgeAccountFiles(controlDb, userId, { ...deps, lockTimeoutSeconds: deps.pendingLockTimeoutSeconds ?? 0 });
    if (result.locked) finished += 1;
  }
  return finished;
}
