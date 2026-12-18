/**
 * Rotas do titular para gerenciamento de convites e pedidos de acesso (/api/access/*).
 *
 * Exige sessão web da conta legada:
 * - Chave de agente -> 403 needs_session
 * - Outra conta (inclusive demonstração) -> 403 owner_only
 */
import { Router } from 'express';
import {
  createInvite,
  InviteFlowError,
  listFounderAccounts,
  listInvites,
  revokeFounderStatus,
  revokeInvite,
} from '../lib/invites.js';
import {
  deleteAccessRequest,
  listAccessRequests,
} from '../lib/accessRequests.js';

export function createAccessRouter({ controlDb, now = () => Date.now() }) {
  const router = Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.praxisAuth?.type !== 'session') {
      return res.status(403).json({
        error: 'Esta área exige uma sessão aberta no navegador.',
        code: 'needs_session',
      });
    }
    if (!req.praxisAuth.user?.legacy_owner || req.praxisAuth.user?.is_demo) {
      return res.status(403).json({
        error: 'Apenas o titular desta Praxis pode gerenciar convites e pedidos.',
        code: 'owner_only',
      });
    }
    return next();
  });

  router.get('/requests', (_req, res) => {
    res.json({ requests: listAccessRequests(controlDb) });
  });

  router.delete('/requests/:id', (req, res) => {
    const removed = deleteAccessRequest(controlDb, req.params.id);
    if (!removed) {
      return res.status(404).json({ error: 'Pedido de acesso não encontrado.', code: 'not_found' });
    }
    return res.json({ ok: true });
  });

  router.get('/invites', (_req, res) => {
    res.json({ invites: listInvites(controlDb, { now: now() }) });
  });

  router.post('/invites', (req, res) => {
    try {
      const { name_hint: nameHint, request_id: requestId, expires_in_days: expiresInDays, is_founder: isFounder } = req.body || {};
      const result = createInvite(controlDb, {
        createdBy: req.praxisAuth.user.id,
        nameHint,
        requestId,
        expiresInDays,
        isFounder,
        now: now(),
      });
      return res.status(201).json(result);
    } catch (error) {
      if (error instanceof InviteFlowError) {
        return res.status(error.status).json({ error: error.message, code: error.code });
      }
      console.error('[access] erro ao criar convite:', error?.code || error?.name || 'Error');
      return res.status(500).json({ error: 'Não foi possível criar o convite.', code: 'internal_error' });
    }
  });

  router.delete('/invites/:id', (req, res) => {
    const revoked = revokeInvite(controlDb, req.params.id, { now: now() });
    if (!revoked) {
      return res.status(404).json({ error: 'Convite não encontrado.', code: 'not_found' });
    }
    return res.json({ ok: true });
  });

  router.get('/founders', (_req, res) => {
    return res.json({ founders: listFounderAccounts(controlDb) });
  });

  router.delete('/founders/:id', (req, res) => {
    const revoked = revokeFounderStatus(controlDb, req.params.id, { now: now() });
    if (!revoked) {
      return res.status(404).json({ error: 'Conta Founders não encontrada.', code: 'not_found' });
    }
    return res.json({ ok: true });
  });

  return router;
}
