/**
 * Conta da Fase 1: login pelo Firebase (FROZEN 5.2, pública, antes do middleware de auth),
 * identidades ligadas (5.3 a 5.5 e 12.3), aceite dos termos (5.7) e exclusão da conta (5.9, 12.4 e 12.6),
 * depois do middleware.
 * Erros sempre { error, code }; reautenticação errada é 403 reauth_failed, nunca 401 (princípio 7).
 * Nada de e-mail inteiro, uid ou token em log.
 */
import bcrypt from 'bcryptjs';
import { asyncRoute } from '../lib/asyncRoute.js';
import { clearSessionCookie, createSession, serializeAuthUser, setSessionCookie } from '../praxisAuth.js';
import {
  deleteAccountRecords,
  deletedBackupPolicy,
  isAccountId,
  purgeAccountFiles,
} from '../lib/accountDeletion.js';
import { FirebaseTokenError } from '../lib/firebaseToken.js';
import { acceptInviteWithFirebase, InviteFlowError } from '../lib/invites.js';
import {
  findIdentityBySubject,
  findIdentityOfUser,
  insertFirebaseIdentity,
  serializeIdentity,
} from '../lib/identities.js';
import { TERMS_VERSION, termsStatus } from '../lib/legal.js';
import { createDualRateLimiter } from '../lib/portaLimits.js';
import { createKeyedRateLimiter } from '../lib/keyedLimiter.js';

const WINDOW_MS = 15 * 60 * 1000;
/** Vincular exige login Firebase recente (5.4). */
const LINK_MAX_AUTH_AGE_SECONDS = 10 * 60;
/** Excluir pelo Google exige login de no máximo 5 min (5.9). */
const DELETE_MAX_AUTH_AGE_SECONDS = 5 * 60;
const DELETE_CONFIRM = 'EXCLUIR';

const FIREBASE_DISABLED = { error: 'O login com Google não está ligado neste servidor.', code: 'firebase_disabled' };

function firebaseEnabled(firebase) {
  return Boolean(firebase?.verifier && firebase?.config && firebase.config.mode !== 'off');
}

function rateLimited(res, retryAfterSeconds, message = 'Muitas tentativas. Tente de novo em alguns minutos.') {
  res.set('Retry-After', String(retryAfterSeconds));
  return res.status(429).json({ error: message, code: 'rate_limited', retry_after_seconds: retryAfterSeconds });
}

async function verifyIdToken(firebase, idToken, res) {
  try {
    return await firebase.verifier.verify(idToken);
  } catch (error) {
    if (error instanceof FirebaseTokenError) {
      res.status(error.status).json({ error: error.message, code: error.code });
    } else {
      console.error('[firebase] falha inesperada ao verificar token:', error?.code || error?.name || 'Error');
      res.status(503).json({ error: 'O login com Google está indisponível agora.', code: 'firebase_unavailable' });
    }
    return null;
  }
}

/** Limite de reautenticação: 5 erros por conta a cada 15 min, dividido entre vincular, desvincular e excluir. */
export function createReauthLimiter({ now = () => Date.now() } = {}) {
  return createKeyedRateLimiter({ windowMs: WINDOW_MS, max: 5, now });
}

export function registerFirebaseLoginRoute(app, {
  controlDb,
  firebase,
  secureCookie = true,
  provisionUserDb = null,
  cleanupFailedProvision = null,
  now = () => Date.now(),
  clientLimiter = createDualRateLimiter({ windowMs: WINDOW_MS, maxPerClient: 30, maxGlobal: 600, now }),
  subjectLimiter = createKeyedRateLimiter({ windowMs: WINDOW_MS, max: 10, now }),
  accountActivity = null,
}) {
  app.post('/api/auth/firebase', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!firebaseEnabled(firebase)) return res.status(503).json(FIREBASE_DISABLED);

    // N1 (Argos): o token é verificado primeiro. Os baldes cliente (30) e global (600) contam e recusam só
    // token inválido; token válido nunca é recusado por eles (fica o limite por uid). Google fora do ar
    // (503) não conta em balde nenhum.
    let claims = null;
    try {
      claims = await firebase.verifier.verify(req.body?.id_token);
    } catch (error) {
      if (!(error instanceof FirebaseTokenError) || error.status >= 500) {
        if (!(error instanceof FirebaseTokenError)) {
          console.error('[firebase] falha inesperada ao verificar token:', error?.code || error?.name || 'Error');
        }
        return res.status(503).json({ error: 'O login com Google está indisponível agora.', code: 'firebase_unavailable' });
      }
      const clientLimit = clientLimiter.consume(req);
      if (!clientLimit.allowed) return rateLimited(res, clientLimit.retryAfterSeconds);
      return res.status(error.status).json({ error: error.message, code: error.code });
    }

    const subjectLimit = subjectLimiter.consume(claims.sub);
    if (!subjectLimit.allowed) return rateLimited(res, subjectLimit.retryAfterSeconds);

    const identity = findIdentityBySubject(controlDb, claims.sub);
    if (identity) {
      // Identidade já ligada: login normal; um invite_token junto é ignorado e o convite fica intacto (12.11).
      const user = controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?').get(identity.user_id);
      if (!user || user.is_demo) {
        res.locals.authFailure = 'conta_indisponivel';
        return res.status(403).json({ error: 'Esta conta não pode entrar por aqui.', code: 'account_unavailable' });
      }
      if (accountActivity?.isDeleting(user.id)) {
        // 12.4 (QA r1 Q5): conta sendo apagada não abre sessão nova.
        res.locals.authFailure = 'conta_apagando';
        return res.status(401).json({ error: 'Unauthorized', code: 'auth_required', reason: 'conta_apagando' });
      }
      const nowIso = new Date(now()).toISOString();
      controlDb.prepare('UPDATE praxis_identities SET last_login_at = ? WHERE id = ?').run(nowIso, identity.id);
      createSession(controlDb, user.id, res, { secureCookie });
      return res.status(200).json({ user: serializeAuthUser(user, now()), auth: 'session', terms: termsStatus(user) });
    }

    const inviteToken = typeof req.body?.invite_token === 'string' ? req.body.invite_token : '';
    if (!inviteToken.trim()) {
      return res.status(404).json({
        error: 'Essa conta Google ainda não tem uma Praxis. Se você recebeu convite, abra o link do convite.',
        code: 'identity_not_linked',
      });
    }

    try {
      const result = await acceptInviteWithFirebase(controlDb, inviteToken, claims, req.body || {}, {
        now, provisionUserDb, cleanupFailedProvision,
      });
      setSessionCookie(res, result.sessionToken, { secureCookie, maxAgeSeconds: result.maxAgeSeconds });
      return res.status(201).json({ user: serializeAuthUser(result.user, now()), auth: 'session', terms: termsStatus(result.user) });
    } catch (error) {
      if (error instanceof InviteFlowError) {
        return res.status(error.status).json({ error: error.message, code: error.code });
      }
      console.error('[firebase] falha ao criar conta por convite:', error?.code || error?.name || 'Error');
      return res.status(500).json({ error: 'Não foi possível concluir o cadastro agora. Tente novamente.', code: 'invite_accept_failed' });
    }
  }));
}

/**
 * @param {object} [options.deletion] dependências da exclusão: dataDir, uploadsDir, backupDir, closeConnections,
 *   accountActivity, inflightWaitMs (30 s), lockTimeoutSeconds (20 s), backupPolicy, flockBin
 */
export function registerAccountRoutes(app, {
  controlDb,
  firebase,
  secureCookie = true,
  now = () => Date.now(),
  reauthLimiter = createReauthLimiter({ now }),
  deletion = null,
}) {
  const accountActivity = deletion?.accountActivity || null;
  /** Contas com DELETE /api/auth/account em andamento neste processo (o segundo pedido responde na hora). */
  const deletionsInProgress = new Set();
  /** Só sessão web de conta não demo. Devolve a linha da conta ou null (resposta já enviada). */
  function sessionAccount(req, res) {
    res.set('Cache-Control', 'no-store');
    const auth = req.praxisAuth;
    if (!auth || auth.type !== 'session' || !auth.user?.id) {
      res.status(403).json({ error: 'Esta ação exige uma sessão aberta no navegador.', code: 'needs_session' });
      return null;
    }
    if (auth.user.is_demo) {
      res.status(403).json({ error: 'A demonstração não tem conta para configurar.', code: 'demo_account' });
      return null;
    }
    const user = controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?').get(auth.user.id);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized', code: 'auth_required' });
      return null;
    }
    return user;
  }

  /**
   * Senha da conta no mesmo pedido (12.3). A tentativa é reservada ANTES do bcrypt e só volta na senha
   * certa: uma rajada paralela não passa de 5 erros por conta (QA r1 Q2). Com o limite cheio, nem a certa passa.
   */
  async function reauthenticate(user, password, res) {
    const reserved = reauthLimiter.consume(user.id);
    if (!reserved.allowed) {
      rateLimited(res, reserved.retryAfterSeconds);
      return false;
    }
    const typed = typeof password === 'string' ? password.trim() : '';
    const matches = await bcrypt.compare(typed, user.password_hash);
    if (!typed || !matches || Number(user.password_login) === 0) {
      res.status(403).json({ error: 'Não foi possível confirmar que é você. Confira a senha.', code: 'reauth_failed' });
      return false;
    }
    reauthLimiter.release(user.id);
    return true;
  }

  /** Dentro da transação: a conta ainda existe e não está sendo apagada (QA r1 Q1; nunca FK nem 500). */
  function assertAccountStillHere(userId) {
    if (!controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(userId)) {
      throw new InviteFlowError(401, 'auth_required', 'Unauthorized');
    }
    if (accountActivity?.isDeleting(userId) || deletionsInProgress.has(userId)) {
      throw new InviteFlowError(409, 'deletion_in_progress', 'Esta conta está sendo excluída.');
    }
  }

  function revokeOtherSessions(userId, sessionId) {
    controlDb.prepare('DELETE FROM praxis_sessions WHERE user_id = ? AND id <> ?').run(userId, sessionId || '');
  }

  app.get('/api/auth/identities', (req, res) => {
    const user = sessionAccount(req, res);
    if (!user) return undefined;
    const rows = controlDb.prepare('SELECT * FROM praxis_identities WHERE user_id = ? ORDER BY created_at').all(user.id);
    return res.json({ identities: rows.map(serializeIdentity), password_login: Number(user.password_login) !== 0 });
  });

  app.post('/api/auth/identities/firebase', asyncRoute(async (req, res) => {
    const user = sessionAccount(req, res);
    if (!user) return undefined;
    if (!firebaseEnabled(firebase)) return res.status(503).json(FIREBASE_DISABLED);
    if (!(await reauthenticate(user, req.body?.password, res))) return undefined;

    const claims = await verifyIdToken(firebase, req.body?.id_token, res);
    if (!claims) return undefined;
    if (Math.floor(now() / 1000) - claims.authTime > LINK_MAX_AUTH_AGE_SECONDS) {
      return res.status(403).json({ error: 'Entre com o Google de novo para confirmar.', code: 'reauth_required' });
    }

    const nowIso = new Date(now()).toISOString();
    try {
      const identity = controlDb.transaction(() => {
        assertAccountStillHere(user.id);
        const bySubject = findIdentityBySubject(controlDb, claims.sub);
        if (bySubject && bySubject.user_id !== user.id) {
          throw new InviteFlowError(409, 'identity_in_use', 'Essa conta Google já está ligada a outra conta Praxis.');
        }
        if (bySubject || findIdentityOfUser(controlDb, user.id)) {
          throw new InviteFlowError(409, 'already_linked', 'Esta conta já tem um login Google ligado.');
        }
        const id = insertFirebaseIdentity(controlDb, { userId: user.id, claims, nowIso });
        revokeOtherSessions(user.id, req.praxisAuth.session_id);
        return controlDb.prepare('SELECT * FROM praxis_identities WHERE id = ?').get(id);
      }).immediate();
      return res.status(201).json({ identity: serializeIdentity(identity) });
    } catch (error) {
      if (error instanceof InviteFlowError) return res.status(error.status).json({ error: error.message, code: error.code });
      throw error;
    }
  }));

  app.delete('/api/auth/identities/firebase', asyncRoute(async (req, res) => {
    const user = sessionAccount(req, res);
    if (!user) return undefined;
    const identity = findIdentityOfUser(controlDb, user.id);
    if (!identity) return res.status(404).json({ error: 'Nenhum login Google ligado a esta conta.', code: 'not_linked' });
    if (Number(user.password_login) === 0) {
      return res.status(409).json({ error: 'O Google é o único jeito de entrar nesta conta.', code: 'last_login_method' });
    }
    if (!(await reauthenticate(user, req.body?.password, res))) return undefined;
    try {
      controlDb.transaction(() => {
        assertAccountStillHere(user.id);
        controlDb.prepare('DELETE FROM praxis_identities WHERE id = ?').run(identity.id);
        revokeOtherSessions(user.id, req.praxisAuth.session_id);
      }).immediate();
    } catch (error) {
      if (error instanceof InviteFlowError) return res.status(error.status).json({ error: error.message, code: error.code });
      throw error;
    }
    return res.json({ unlinked: true });
  }));

  app.post('/api/auth/terms', (req, res) => {
    const user = sessionAccount(req, res);
    if (!user) return undefined;
    if (req.body?.version !== TERMS_VERSION) {
      return res.status(400).json({ error: 'A versão dos termos mudou. Recarregue a página.', code: 'terms_version_mismatch' });
    }
    const nowIso = new Date(now()).toISOString();
    controlDb.prepare('UPDATE praxis_users SET terms_version = ?, terms_accepted_at = ? WHERE id = ?').run(TERMS_VERSION, nowIso, user.id);
    const updated = controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?').get(user.id);
    return res.json({ terms: termsStatus(updated) });
  });

  // Uma exclusão por vez no processo (5.9).
  let deletionChain = Promise.resolve();
  const exclusive = (task) => {
    const run = deletionChain.then(task, task);
    deletionChain = run.catch(() => {});
    return run;
  };

  /**
   * Reautenticação da exclusão: senha (password_login 1) ou id_token do mesmo uid ligado, recente.
   * Reserva antes do await (QA r1 Q2). Google fora do ar = 503 firebase_unavailable sem gastar tentativa
   * (FROZEN 4, QA r1 Q4); token recusado ou de outro uid = 403 reauth_failed e conta.
   */
  async function reauthenticateForDeletion(user, body, res) {
    const idToken = typeof body?.id_token === 'string' ? body.id_token : '';
    if (!idToken) return reauthenticate(user, body?.password, res);
    const reserved = reauthLimiter.consume(user.id);
    if (!reserved.allowed) {
      rateLimited(res, reserved.retryAfterSeconds);
      return false;
    }
    if (!firebaseEnabled(firebase)) {
      reauthLimiter.release(user.id);
      res.status(503).json(FIREBASE_DISABLED);
      return false;
    }
    let claims = null;
    try {
      claims = await firebase.verifier.verify(idToken);
    } catch (error) {
      if (!(error instanceof FirebaseTokenError) || error.status >= 500) {
        reauthLimiter.release(user.id);
        if (!(error instanceof FirebaseTokenError)) {
          console.error('[firebase] falha inesperada ao verificar token:', error?.code || error?.name || 'Error');
        }
        res.status(503).json({ error: 'O login com Google está indisponível agora.', code: 'firebase_unavailable' });
        return false;
      }
      claims = null;
    }
    const identity = findIdentityOfUser(controlDb, user.id);
    if (!claims || !identity || identity.subject !== claims.sub) {
      res.status(403).json({ error: 'Não foi possível confirmar que é você. Entre com o Google de novo.', code: 'reauth_failed' });
      return false;
    }
    reauthLimiter.release(user.id);
    if (Math.floor(now() / 1000) - claims.authTime > DELETE_MAX_AUTH_AGE_SECONDS) {
      res.status(403).json({ error: 'Entre com o Google de novo para confirmar.', code: 'reauth_required' });
      return false;
    }
    return true;
  }

  const deletionDeps = deletion ? { backupPolicy: deletedBackupPolicy(), ...deletion } : null;

  app.delete('/api/auth/account', asyncRoute(async (req, res) => {
    const user = sessionAccount(req, res);
    if (!user) return undefined;
    if (user.legacy_owner) {
      return res.status(403).json({ error: 'A conta principal não pode ser excluída por aqui.', code: 'owner_cannot_delete' });
    }
    if (req.body?.confirm !== DELETE_CONFIRM) {
      return res.status(400).json({ error: 'Digite EXCLUIR para confirmar.', code: 'confirm_required' });
    }
    if (!deletionDeps || !isAccountId(user.id)) {
      return res.status(503).json({ error: 'A exclusão de conta está indisponível agora.', code: 'deletion_unavailable' });
    }
    if (!(await reauthenticateForDeletion(user, req.body, res))) return undefined;
    // Segundo DELETE da mesma conta responde na hora; esperar o primeiro travaria os dois até o prazo (QA r1 Q1).
    if (deletionsInProgress.has(user.id)) {
      return res.status(409).json({ error: 'A exclusão desta conta já está em andamento.', code: 'deletion_in_progress' });
    }
    deletionsInProgress.add(user.id);

    const { closeConnections, inflightWaitMs = 30_000 } = deletionDeps;
    try {
      const result = await exclusive(async () => {
        // 12.4 passo 0: pedidos novos da conta recebem 401; os em voo (todos menos este res) têm até 30 s.
        accountActivity?.markDeleting(user.id);
        try {
          await accountActivity?.waitIdle(user.id, { self: res, timeoutMs: inflightWaitMs });
          const records = deleteAccountRecords(controlDb, user.id, { now: now(), backupPolicy: deletionDeps.backupPolicy });
          if (!records) return null;
          try { closeConnections?.(user.id); } catch { /* melhor esforço: a purga roda de novo pela fila */ }
          // 12.7: cancela no Asaas na hora; falha de rede não impede a exclusão (a limpeza tenta de novo).
          try {
            await deletionDeps.cancelBilling?.();
          } catch (error) {
            console.error('[billing] cancelamento adiado:', error?.code || error?.name || 'Error');
          }
          // A conta já não existe: falha nos arquivos vira purga pendente (a fila conclui), nunca 500.
          let purge = { locked: false };
          try {
            purge = await purgeAccountFiles(controlDb, user.id, deletionDeps);
          } catch (error) {
            console.error('[conta] purga adiada:', error?.code || error?.name || 'Error');
          }
          return { ...records, filesPending: !purge.locked };
        } finally {
          accountActivity?.unmark(user.id);
        }
      });
      if (!result) return res.status(409).json({ error: 'Esta conta não pode ser excluída.', code: 'account_unavailable' });
      clearSessionCookie(res, { secureCookie });
      return res.json({
        deleted: true,
        firebase_delete: result.hadFirebase,
        ...(result.filesPending && { files_pending: true }),
      });
    } catch (error) {
      console.error('[conta] falha ao excluir:', error?.code || error?.name || 'Error');
      return res.status(500).json({ error: 'Não foi possível excluir a conta agora. Tente de novo.', code: 'deletion_failed' });
    } finally {
      deletionsInProgress.delete(user.id);
    }
  }));

  return { reauthLimiter, deletionDeps };
}
