/**
 * Prova de ponta a ponta do Alfred em Negócios: a API de verdade numa cópia isolada (banco novo, agenda
 * desligada) e o dispatch de verdade do adaptador apontado (PRAXIS_ALFRED_ADAPTER; padrão, o vivo), num
 * processo Python, pelo script de apoio `alfred-adapter-driver.py`. Endereço, chave e registro de
 * idempotência da cópia entram por variável de ambiente só deste teste; nenhuma constante de produção muda.
 *
 * Quando o adaptador apontado ainda não descreve Negócios (o vivo, até a publicação), o teste é pulado e
 * diz o motivo. Para rodar com o candidato: PRAXIS_ALFRED_ADAPTER=<candidato>/praxis_adapter.py.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { startSandboxApi, sandboxToday } from '../test-support/sandboxApi.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LIVE_ADAPTER = '/root/.hermes/workspaces/labs/hermes-gpt/extensions/apps_access/praxis_adapter.py';
const ADAPTER = process.env.PRAXIS_ALFRED_ADAPTER || LIVE_ADAPTER;
const DRIVER = path.join(ROOT, 'api/contracts/alfred-adapter-driver.py');
const COLLECTOR = path.join(ROOT, 'scripts/migration/freeze-alfred.py');

const described = spawnSync('python3', ['-B', COLLECTOR, '--operations'], { encoding: 'utf8', timeout: 30000, env: { ...process.env, PRAXIS_ALFRED_ADAPTER: ADAPTER } });
const OPERATIONS = described.status === 0 ? JSON.parse(described.stdout) : [];
const READY = OPERATIONS.includes('business.deals.update') && OPERATIONS.includes('business.clients.update');
const SKIP = READY ? false : `o adaptador apontado (${process.env.PRAXIS_ALFRED_ADAPTER ? 'PRAXIS_ALFRED_ADAPTER' : 'vivo'}) ainda não descreve Negócios`;
console.log(`# alfred.business.e2e: ${READY ? 'roda' : 'pulado'}; adaptador ${process.env.PRAXIS_ALFRED_ADAPTER || 'vivo'}`);

test('Alfred em Negócios de ponta a ponta: leitura, prévia, aplicação, repetição, conflito, limpar campo e valor confirmado', { skip: SKIP, timeout: 120000 }, async () => {
  const API_KEY = `chave-${crypto.randomBytes(8).toString('hex')}`;
  const PASS = `p-${crypto.randomBytes(8).toString('hex')}`;
  const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'alfred-e2e-'));
  const api = await startSandboxApi({ apiKey: API_KEY, password: PASS, prefix: 'praxis-alfred-e2e-' });
  try {
    /** Chamadas pelo adaptador de verdade (um processo Python por lote, mesmo registro de idempotência). */
    const alfred = (...calls) => {
      const r = spawnSync('python3', ['-B', DRIVER], {
        input: JSON.stringify(calls), encoding: 'utf8', timeout: 60000,
        env: { PATH: process.env.PATH, PRAXIS_ALFRED_ADAPTER: ADAPTER, PRAXIS_TEST_API_BASE: api.base, PRAXIS_TEST_API_KEY: API_KEY, PRAXIS_TEST_WORK_DIR: work },
      });
      assert.equal(r.status, 0, r.stderr);
      const out = JSON.parse(r.stdout);
      return calls.length === 1 ? out[0] : out;
    };
    const preview = (operation, payload, requestId) => alfred({ operation, payload, dry_run: true, request_id: requestId });
    const apply = (operation, payload, requestId) => alfred({ operation, payload, dry_run: false, request_id: requestId });
    const read = (operation, payload = {}) => alfred({ operation, payload });

    /** Leitura direta da API de teste (conferência independente do adaptador). */
    const direct = async (method, url, { body, cookie } = {}) => {
      const res = await fetch(api.base + url, {
        method,
        headers: { ...(cookie ? { cookie } : { authorization: `Bearer ${API_KEY}` }), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
    };
    const activity = async () => (await direct('GET', '/api/business/activity?limit=100')).json;
    const dealRow = async (slug) => (await direct('GET', `/api/business/deals/${slug}`)).json.deal;

    assert.equal((await direct('POST', '/api/projects', { body: { name: 'Frente Alfred', slug: 'frente-alfred' } })).status, 201);

    // --- Leituras ---
    for (const [operation, payload] of [['business.overview', {}], ['business.deals.list', {}], ['business.clients.list', {}], ['business.activity', { actor: 'alfred' }]]) {
      const r = read(operation, payload);
      assert.equal(r.ok, true, `${operation}: ${JSON.stringify(r)}`);
    }
    const missing = read('business.deals.get', { id: 'nao-existe' });
    assert.deepEqual([missing.ok, missing.error, missing.status, missing.message], [false, 'not_found', 404, 'Negócio não encontrado']);

    // --- Cliente: prévia não grava, aplicação grava com autor alfred, repetição não duplica ---
    const clientPayload = { slug: 'padaria-alfred', name: 'Padaria Alfred', kind: 'empresa', status: 'ativo', notes: 'Fala à tarde', contact_name: 'Rita' };
    const clientPreview = preview('business.clients.create', clientPayload, 'cli-1');
    assert.equal(clientPreview.dry_run, true);
    assert.deepEqual((await direct('GET', '/api/business/clients')).json, []);
    const client = apply('business.clients.create', clientPayload, 'cli-1');
    assert.equal(client.verified, true, JSON.stringify(client));
    assert.deepEqual(apply('business.clients.create', clientPayload, 'cli-1'), client);
    assert.equal((await direct('GET', '/api/business/clients')).json.length, 1);
    const taken = apply('business.clients.create', { name: 'Padaria Alfred', kind: 'empresa' }, 'cli-2');
    assert.deepEqual([taken.error, taken.status, taken.written], ['SLUG_TAKEN', 409, false]);

    // --- Negócio: criar ---
    const dealPayload = { slug: 'cardapio-alfred', title: 'Cardápio Alfred', type: 'projeto', category: 'site', client_id: 'padaria-alfred', frente_slug: 'frente-alfred', stage: 'negociacao', next_step: 'Mandar proposta', next_step_due: '2026-12-10', monthly_cents: 15000 };
    assert.equal(preview('business.deals.create', dealPayload, 'deal-1').dry_run, true);
    assert.deepEqual((await direct('GET', '/api/business/deals')).json, []);
    const deal = apply('business.deals.create', dealPayload, 'deal-1');
    assert.equal(deal.verified, true, JSON.stringify(deal));
    assert.deepEqual(apply('business.deals.create', dealPayload, 'deal-1'), deal);
    assert.equal((await direct('GET', '/api/business/deals')).json.length, 1);
    assert.equal(deal.data.deal.money_source, 'alfred');
    const listed = read('business.deals.list', { client_id: 'padaria-alfred' });
    assert.deepEqual(listed.data.map((d) => d.slug), ['cardapio-alfred']);

    // --- Negócio: alterar (prévia, aplicação, repetição e conflito de revisão) ---
    let current = await dealRow('cardapio-alfred');
    const update = { id: 'cardapio-alfred', next_step: 'Ligar para a Rita', expected_revision: current.revision };
    const updatePreview = preview('business.deals.update', update, 'upd-1');
    assert.deepEqual([updatePreview.before, updatePreview.after], [{ next_step: 'Mandar proposta' }, { next_step: 'Ligar para a Rita' }]);
    assert.equal((await dealRow('cardapio-alfred')).next_step, 'Mandar proposta');
    const updated = apply('business.deals.update', update, 'upd-1');
    assert.equal(updated.verified, true, JSON.stringify(updated));
    assert.equal(updated.data.deal.revision, current.revision + 1);
    assert.deepEqual(apply('business.deals.update', update, 'upd-1'), updated);
    assert.equal((await dealRow('cardapio-alfred')).revision, current.revision + 1);
    const stale = apply('business.deals.update', { id: 'cardapio-alfred', next_step: 'Outra coisa', expected_revision: current.revision }, 'upd-2');
    assert.deepEqual([stale.ok, stale.error, stale.status, stale.current_revision, stale.written], [false, 'REVISION_CHANGED', 409, current.revision + 1, false]);
    assert.match(stale.next_step, /Releia/);
    const stalePreview = preview('business.deals.update', { id: 'cardapio-alfred', next_step: 'x', expected_revision: current.revision }, 'upd-3');
    assert.deepEqual([stalePreview.error, stalePreview.current_revision], ['REVISION_CHANGED', current.revision + 1]);
    assert.equal((await dealRow('cardapio-alfred')).next_step, 'Ligar para a Rita');

    // --- Limpar campo: data, frente e (virando produto próprio) cliente ---
    current = await dealRow('cardapio-alfred');
    const both = apply('business.deals.update', { id: 'cardapio-alfred', next_step_due: '2026-12-20', clear: ['next_step_due'], expected_revision: current.revision }, 'clr-0');
    assert.equal(both.error, 'clear_conflicts_with_value');
    const cleared = apply('business.deals.update', { id: 'cardapio-alfred', clear: ['next_step_due', 'frente_slug'], expected_revision: current.revision }, 'clr-1');
    assert.equal(cleared.verified, true, JSON.stringify(cleared));
    current = await dealRow('cardapio-alfred');
    assert.deepEqual([current.next_step_due, current.frente_slug, current.client_id], [null, null, client.data.client.id]);

    // --- Estágio ---
    const badStage = apply('business.deals.change_stage', { id: 'cardapio-alfred', stage: 'perdido', expected_revision: current.revision }, 'stg-0');
    assert.deepEqual([badStage.error, badStage.status, badStage.message], ['lost_reason_required', 400, 'Negócio perdido precisa do motivo (lost_reason)']);
    const stagePayload = { id: 'cardapio-alfred', stage: 'piloto', note: 'Fechou o piloto', expected_revision: current.revision };
    assert.deepEqual(preview('business.deals.change_stage', stagePayload, 'stg-1').after, { stage: 'piloto' });
    const staged = apply('business.deals.change_stage', stagePayload, 'stg-1');
    assert.equal(staged.verified, true, JSON.stringify(staged));
    assert.deepEqual(apply('business.deals.change_stage', stagePayload, 'stg-1'), staged);
    assert.equal((await dealRow('cardapio-alfred')).stage, 'piloto');

    // --- Evento manual ---
    const eventPayload = { entity_type: 'deal', entity_id: 'cardapio-alfred', kind: 'nota', summary: 'Cobrar retorno na sexta' };
    assert.equal(preview('business.events.create', eventPayload, 'evt-1').dry_run, true);
    const event = apply('business.events.create', eventPayload, 'evt-1');
    assert.equal(event.verified, true, JSON.stringify(event));
    assert.deepEqual(apply('business.events.create', eventPayload, 'evt-1'), event);
    assert.equal(event.data.date, sandboxToday());

    // --- Cliente: alterar e limpar ---
    let clientRow = (await direct('GET', '/api/business/clients/padaria-alfred')).json.client;
    const clientUpdate = { id: 'padaria-alfred', contact_channel: 'WhatsApp', clear: ['notes'], expected_revision: clientRow.revision };
    assert.deepEqual(preview('business.clients.update', clientUpdate, 'cli-3').before, { contact_channel: null, notes: 'Fala à tarde' });
    const clientUpdated = apply('business.clients.update', clientUpdate, 'cli-3');
    assert.equal(clientUpdated.verified, true, JSON.stringify(clientUpdated));
    assert.deepEqual(apply('business.clients.update', clientUpdate, 'cli-3'), clientUpdated);
    clientRow = (await direct('GET', '/api/business/clients/padaria-alfred')).json.client;
    assert.deepEqual([clientRow.notes, clientRow.contact_channel, clientRow.revision], [null, 'WhatsApp', 1]);

    // --- Valor confirmado pelo João: o Alfred não confirma nem sobrescreve ---
    const confirmTry = apply('business.deals.update', { id: 'cardapio-alfred', money_confirmed: 1, expected_revision: (await dealRow('cardapio-alfred')).revision }, 'mny-0');
    assert.deepEqual([confirmTry.ok, confirmTry.error], [false, 'invalid_payload']);
    assert.equal((await dealRow('cardapio-alfred')).money_confirmed, 0);
    const joao = (await direct('POST', '/api/auth/login', { body: { password: PASS } })).cookie;
    assert.ok(joao);
    current = await dealRow('cardapio-alfred');
    const confirmed = await direct('PATCH', '/api/business/deals/cardapio-alfred', { cookie: joao, body: { money_confirmed: 1, expected_revision: current.revision } });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));
    current = await dealRow('cardapio-alfred');
    const moneyPayload = { id: 'cardapio-alfred', monthly_cents: 99000, expected_revision: current.revision };
    assert.equal(preview('business.deals.update', moneyPayload, 'mny-1').error, 'MONEY_CONFIRMED');
    const money = apply('business.deals.update', moneyPayload, 'mny-1');
    assert.deepEqual([money.ok, money.error, money.status, money.written], [false, 'MONEY_CONFIRMED', 409, false]);
    assert.match(money.message, /O João confirmou/);
    const clearMoney = apply('business.deals.update', { id: 'cardapio-alfred', clear: ['monthly_cents'], expected_revision: current.revision }, 'mny-2');
    assert.equal(clearMoney.error, 'MONEY_CONFIRMED');
    assert.deepEqual(await dealRow('cardapio-alfred'), current);

    // --- Atividade: tudo do Alfred com o autor certo, uma vez só ---
    const feed = await activity();
    const mine = feed.filter((item) => item.actor === 'alfred').map((item) => `${item.kind}:${item.entity?.slug}`).sort();
    assert.deepEqual(mine, ['criado:cardapio-alfred', 'criado:padaria-alfred', 'estagio:cardapio-alfred', 'nota:cardapio-alfred']);
    assert.deepEqual(feed.filter((item) => item.actor !== 'alfred').map((item) => `${item.actor}:${item.kind}`), ['joao:dinheiro']);
    const viaAlfred = read('business.activity', { actor: 'alfred', entity_type: 'deal', kind: 'estagio' });
    assert.deepEqual(viaAlfred.data.map((item) => item.summary), ['Fechou o piloto']);
  } finally {
    api.stop();
    fs.rmSync(work, { recursive: true, force: true });
  }
});
