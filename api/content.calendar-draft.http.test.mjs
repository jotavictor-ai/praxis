import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initContentSchema } from './lib/contentSchema.js';
import { contentHttp } from './test-support/contentHttp.mjs';

test('migração idempotente adiciona ai_draft em bancos existentes sem perder peças', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`CREATE TABLE content_cards (
      id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, profile TEXT NOT NULL, format TEXT NOT NULL,
      origin TEXT NOT NULL, reference_url TEXT, stage TEXT NOT NULL, owner TEXT NOT NULL,
      target_date TEXT, script_text TEXT, script_url TEXT, produced_url TEXT, published_url TEXT,
      published_at TEXT, result TEXT, learning TEXT, revision INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);
    db.exec(`INSERT INTO content_cards (id, title, profile, format, origin, stage, owner, script_text, revision, created_at, updated_at)
      VALUES ('antigo', 'Post antigo', 'jotav.fit', 'reels', 'joao', 'roteiro', 'athena', 'Texto original', 2, '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')`);
    initContentSchema(db);
    initContentSchema(db);
    const cols = db.pragma('table_info(content_cards)').map(c => c.name);
    assert.ok(cols.includes('ai_draft'));
    const row = db.prepare("SELECT title, script_text, ai_draft FROM content_cards WHERE id = 'antigo'").get();
    assert.deepEqual(row, { title: 'Post antigo', script_text: 'Texto original', ai_draft: null });
  } finally {
    db.close();
  }
});

test('rascunho da PraxIA nunca sobrescreve título nem roteiro sem aceite explícito', async t => {
  const { call, session, agent } = await contentHttp(t, 'sqlite');
  const originalTitle = 'Como organizar a semana em 15 minutos';
  const originalScript = 'Abertura pessoal já escrita à mão.';
  const created = await call('POST', '/cards', {
    title: originalTitle,
    profile: 'jotav.fit',
    format: 'reels',
    origin: 'joao',
    script_text: originalScript,
    target_date: '2026-12-10',
  }, session, 201);
  assert.equal(created.ai_draft, null);

  // Chave de agente não grava rascunho da interface.
  await call('POST', `/cards/${created.id}/draft`, {
    expected_revision: created.revision,
    kind: 'script',
    text: 'Sugestão externa',
  }, agent('athena'), 403);

  // Salvar rascunho mantém title e script_text intactos.
  const drafted = await call('POST', `/cards/${created.id}/draft`, {
    expected_revision: created.revision,
    kind: 'script',
    text: 'Gancho novo sugerido pela PraxIA.\nDesenvolvimento em 3 pontos.',
  }, session, 200);
  assert.equal(drafted.title, originalTitle);
  assert.equal(drafted.script_text, originalScript);
  assert.equal(drafted.ai_draft.kind, 'script');
  assert.equal(drafted.ai_draft.text, 'Gancho novo sugerido pela PraxIA.\nDesenvolvimento em 3 pontos.');
  assert.equal(drafted.revision, 1);

  // Revisão desatualizada é recusada.
  const stale = await call('POST', `/cards/${created.id}/draft/accept`, { expected_revision: 0 }, session, 409);
  assert.equal(stale.error, 'REVISION_CHANGED');

  // Descartar remove o rascunho e mantém o roteiro original intacto.
  const discarded = await call('POST', `/cards/${created.id}/draft/discard`, { expected_revision: drafted.revision }, session, 200);
  assert.equal(discarded.ai_draft, null);
  assert.equal(discarded.title, originalTitle);
  assert.equal(discarded.script_text, originalScript);

  // Aceitar sem rascunho retorna 409.
  await call('POST', `/cards/${created.id}/draft/accept`, { expected_revision: discarded.revision }, session, 409);

  // Novo rascunho seguido de aceite explícito aplica no roteiro e limpa ai_draft.
  const drafted2 = await call('POST', `/cards/${created.id}/draft`, {
    expected_revision: discarded.revision,
    kind: 'idea',
    text: 'Ângulo: mostre o caderno real de segunda a sexta.',
  }, session, 200);
  assert.equal(drafted2.script_text, originalScript);

  const accepted = await call('POST', `/cards/${created.id}/draft/accept`, {
    expected_revision: drafted2.revision,
  }, session, 200);
  assert.equal(accepted.ai_draft, null);
  assert.equal(accepted.title, originalTitle);
  assert.equal(accepted.script_text, 'Ângulo: mostre o caderno real de segunda a sexta.');

  // Invariante: revisão = quantidade de eventos - 1.
  const detail = await call('GET', `/cards/${created.id}`, undefined, session, 200);
  assert.equal(detail.revision, detail.events.length - 1);
});

test('cliente Business cria post no próprio canal, muda data, move pelas 4 etapas e anota resultado opcional com isolamento total', async t => {
  const { call, session, other, agent } = await contentHttp(t, 'sqlite');

  // Peça do dono fica isolada do cliente.
  const ownerCard = await call('POST', '/cards', {
    title: 'Post privado do João',
    profile: 'jotav.fit',
    format: 'reels',
    origin: 'joao',
  }, session, 201);
  // Move peça do dono para pauta para provar que simple-stage preserva etapa detalhada do mesmo grupo.
  const ownerPauta = await call('POST', `/cards/${ownerCard.id}/move`, {
    expected_revision: ownerCard.revision,
    stage: 'pauta',
  }, session, 200);
  const sameGroup = await call('POST', `/cards/${ownerCard.id}/simple-stage`, {
    expected_revision: ownerPauta.revision,
    stage: 'ideia',
  }, session, 200);
  assert.equal(sameGroup.stage, 'pauta');
  assert.equal(sameGroup.revision, ownerPauta.revision);

  // Cliente não vê nem altera peça do dono.
  assert.deepEqual((await call('GET', '/cards', undefined, other, 200)).cards, []);
  assert.equal((await call('GET', '/cards', undefined, other, 200)).can_create, true);
  await call('GET', `/cards/${ownerCard.id}`, undefined, other, 404);
  await call('POST', `/cards/${ownerCard.id}/simple-stage`, { expected_revision: 1, stage: 'gravar' }, other, 404);
  await call('POST', `/cards/${ownerCard.id}/draft`, { expected_revision: 1, kind: 'idea', text: 'x' }, other, 404);

  // Cliente cria post no seu próprio canal sem usar @jotav.fit.
  const clientCard = await call('POST', '/cards', {
    title: 'Bastidores do atendimento de sexta',
    profile: 'Instagram',
    format: 'carrossel',
    target_date: '2026-12-10',
  }, other, 201);
  assert.equal(clientCard.profile, 'Instagram');
  assert.equal(clientCard.stage, 'ideia');
  assert.equal(clientCard.target_date, '2026-12-10');

  // Dono não vê peça do cliente.
  await call('GET', `/cards/${clientCard.id}`, undefined, session, 404);

  // Mudar data (arrastar no calendário).
  const movedDate = await call('PATCH', `/cards/${clientCard.id}`, {
    expected_revision: clientCard.revision,
    target_date: '2026-12-14',
  }, other, 200);
  assert.equal(movedDate.target_date, '2026-12-14');

  // Mover pelas 4 etapas visuais: gravar -> postar -> resultado -> voltar para ideia.
  const gravar = await call('POST', `/cards/${clientCard.id}/simple-stage`, {
    expected_revision: movedDate.revision,
    stage: 'gravar',
  }, other, 200);
  assert.equal(gravar.stage, 'roteiro');

  const postar = await call('POST', `/cards/${clientCard.id}/simple-stage`, {
    expected_revision: gravar.revision,
    stage: 'postar',
  }, other, 200);
  assert.equal(postar.stage, 'publicado');
  assert.ok(postar.published_at);

  // Resultado manual opcional (só visualizações e comentários).
  const measured = await call('POST', `/cards/${clientCard.id}/quick-result`, {
    expected_revision: postar.revision,
    views: 840,
    comments: 19,
    learning: 'Carrossel com lista curta gerou mais comentários.',
  }, other, 200);
  assert.equal(measured.stage, 'medido');
  assert.equal(measured.result.alcance, 840);
  assert.equal(measured.result.comentarios, 19);
  assert.equal(measured.learning, 'Carrossel com lista curta gerou mais comentários.');

  // Validação: negativo ou decimal rejeitado com 400.
  await call('POST', `/cards/${clientCard.id}/quick-result`, {
    expected_revision: measured.revision,
    views: -1,
  }, other, 400);
  await call('POST', `/cards/${clientCard.id}/quick-result`, {
    expected_revision: measured.revision,
    comments: 1.5,
  }, other, 400);

  // Chave de agente não usa endpoints simplificados de sessão.
  await call('POST', `/cards/${ownerCard.id}/simple-stage`, {
    expected_revision: ownerPauta.revision,
    stage: 'gravar',
  }, agent('athena'), 403);
  await call('POST', `/cards/${ownerCard.id}/quick-result`, {
    expected_revision: ownerPauta.revision,
    views: 100,
  }, agent('iris'), 403);

  const detail = await call('GET', `/cards/${clientCard.id}`, undefined, other, 200);
  assert.equal(detail.revision, detail.events.length - 1);
  assert.equal(detail.actions.simple, true);
  assert.equal(detail.actions.review, false);
});
