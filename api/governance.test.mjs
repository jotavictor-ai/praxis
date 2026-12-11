/**
 * Governança honesta (contrato congelado, seção 2; achado S-A2 e S-B4).
 * actors[].domains só com áreas de matriz de permissão real; unchecked_domains declara o resto;
 * as leituras de eventos para recent_activity são limitadas no storage.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGovernanceSnapshot } from './services/governance.js';
import { PERMISSIONS } from './services/business/permissions.js';
import { CONTENT_PERMISSIONS } from './services/content/permissions.js';
import { contentFixture } from './test-support/contentFixture.mjs';
import { crmFixture } from './test-support/crmFixture.mjs';

const emptyStorage = () => ({
  bizEvents: { activity: async () => [] },
  crmEvents: { recent: async () => [] },
  contentCards: { list: async () => [] },
  contentEvents: { recent: async () => [], list: async () => [] },
  projects: { list: async () => [] },
  projectUpdates: { list: async () => [] },
});

/** Áreas em que o backend confere o ator, lidas direto das matrizes (fonte independente da governança). */
function enforcedAreasOf(actor) {
  const areas = new Set();
  for (const entry of Object.values(PERMISSIONS)) {
    const actors = entry.rules ? Object.keys(entry.rules) : entry.actors || [];
    if (actors.includes(actor)) areas.add(entry.area);
  }
  if (Object.values(CONTENT_PERMISSIONS).some((list) => list.includes(actor))) areas.add('conteudo');
  return areas;
}

test('nenhum agente aparece com área que não esteja numa matriz de permissão real', async () => {
  const snap = await buildGovernanceSnapshot({ storage: emptyStorage(), owner: 'legacy' });
  assert.ok(snap.actors.length > 0);
  for (const actor of snap.actors) {
    const enforced = enforcedAreasOf(actor.id);
    for (const domain of actor.domains) {
      assert.ok(enforced.has(domain), `${actor.id} aparece com ${domain}, que nenhuma matriz confere`);
    }
  }
  const byId = Object.fromEntries(snap.actors.map((a) => [a.id, a]));
  assert.deepEqual(byId.seneca.domains, ['negocios']);
  for (const actor of snap.actors) {
    for (const free of ['rotina', 'frentes', 'financas']) assert.ok(!actor.domains.includes(free), `${actor.id}: ${free}`);
  }
});

test('auth_posture declara conferência parcial e unchecked_domains lista as áreas sem ator', async () => {
  const snap = await buildGovernanceSnapshot({ storage: emptyStorage(), owner: 'legacy' });
  assert.deepEqual(snap.auth_posture, {
    agent_auth_mode: 'shared_key_declared_actor',
    actor_check: 'partial',
    human_approval_enforced: ['content.review', 'crm.dispatch.real', 'ops.export'],
  });
  assert.deepEqual(snap.unchecked_domains, ['rotina', 'frentes', 'financas_manual']);
});

test('rótulo do ator joao: Titular na demo, João na conta do titular', async () => {
  const demo = await buildGovernanceSnapshot({ storage: emptyStorage(), owner: 'u-demo', isDemo: true });
  const owner = await buildGovernanceSnapshot({ storage: emptyStorage(), owner: 'legacy' });
  assert.equal(demo.actors.find((a) => a.id === 'joao').label, 'Titular');
  assert.equal(owner.actors.find((a) => a.id === 'joao').label, 'João');
});

test('recent_activity lê eventos de CRM e conteúdo com limite, nunca a tabela inteira', async () => {
  const limits = [];
  const ev = (id, at, extra = {}) => ({ id, created_at: at, actor: 'atlas', kind: 'nota', summary: id, ...extra });
  const storage = {
    ...emptyStorage(),
    crmEvents: {
      list: async () => { throw new Error('crmEvents.list sem limite'); },
      recent: async (limit) => { limits.push(['crm', limit]); return [ev('c2', '2026-12-10T10:00:00.000Z'), ev('c1', '2026-12-09T10:00:00.000Z')]; },
    },
    contentCards: { list: async (q) => (q?.stage === 'aprovacao' ? [{ id: 'p1', title: 'Peça', stage: 'aprovacao' }] : [{ id: 'p1', title: 'Peça', stage: 'aprovacao' }, { id: 'p2', title: 'Outra', stage: 'ideia' }]) },
    contentEvents: {
      list: async (q) => {
        if (!q?.card_id) throw new Error('contentEvents.list sem filtro');
        return [ev('e1', '2026-12-08T10:00:00.000Z', { card_id: q.card_id, kind: 'moveu', to_stage: 'aprovacao' })];
      },
      recent: async (limit) => { limits.push(['conteudo', limit]); return [ev('e1', '2026-12-08T10:00:00.000Z', { card_id: 'p1', kind: 'moveu', to_stage: 'aprovacao' })]; },
    },
  };
  const snap = await buildGovernanceSnapshot({ storage, owner: 'legacy' });
  assert.deepEqual(limits.sort(), [['conteudo', 25], ['crm', 25]]);
  assert.deepEqual(snap.pending_approvals.map((p) => p.id), ['p1']);
  assert.deepEqual(snap.recent_activity.map((a) => a.id), ['c2', 'c1', 'e1']);
});

test('sqlite: crmEvents.recent e contentEvents.recent devolvem os N mais novos em ordem decrescente', async (t) => {
  const crm = crmFixture('sqlite'); t.after(crm.close);
  await crm.as('titular', async () => {
    for (const [id, at] of [['a', '2026-12-01T10:00:00.000Z'], ['b', '2026-12-03T10:00:00.000Z'], ['c', '2026-12-02T10:00:00.000Z']]) {
      await crm.storage.crmEvents.create({ id, account_id: 'conta-x', kind: 'nota', summary: id, actor: 'atlas', payload_json: null, created_at: at });
    }
    assert.deepEqual((await crm.storage.crmEvents.recent(2)).map((e) => e.id), ['b', 'c']);
    await assert.rejects(crm.storage.crmEvents.recent(0));
    await assert.rejects(crm.storage.crmEvents.recent(1000));
  });
  const content = contentFixture(t, 'sqlite');
  await content.as('titular', async () => {
    for (const [id, at] of [['x', '2026-12-01T10:00:00.000Z'], ['y', '2026-12-05T10:00:00.000Z'], ['z', '2026-12-04T10:00:00.000Z']]) {
      await content.storage.transaction(async (tx) => {
        await tx.contentEvents.reserve();
        await tx.contentEvents.create({ id, card_id: 'p', actor: 'iris', kind: 'nota', from_stage: null, to_stage: 'ideia', comment: null, created_at: at });
      });
    }
    assert.deepEqual((await content.storage.contentEvents.recent(2)).map((e) => e.id), ['y', 'z']);
  });
});
