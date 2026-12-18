import test from 'node:test';
import assert from 'node:assert/strict';
import { contentHttp } from './test-support/contentHttp.mjs';

const idea = { title: 'Como retomar a corrida', profile: 'jotav.fit', format: 'reels', origin: 'radar' };
const hora = '2026-12-06T10:00:00.000Z';
const motores = ['sqlite', 'firestore'];
const options = motor => ({ skip: motor === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST });

for (const motor of motores) {
  test(motor + ': ideia nasce com dona, histórico e leitura por perfil, etapa, dono e formato', options(motor), async t => {
    const { call, agent, session, other } = await contentHttp(t, motor);
    await call('GET', '/cards', undefined, {}, 401);
    for (const actor of [null, 'joao', 'desconhecido']) await call('POST', '/cards', idea, agent(actor), 400);
    for (const actor of ['alfred', 'seneca', 'midas', 'argos']) {
      assert.equal((await call('POST', '/cards', idea, agent(actor), 403)).error, 'actor_forbidden');
      assert.deepEqual((await call('GET', '/cards', undefined, agent(actor))).cards, []);
    }
    // Fase C: conta cliente cria no próprio espaço isolado, sem ver nem alterar peças do titular.
    assert.equal((await call('GET', '/cards', undefined, other)).can_create, true);
    const a = await call('POST', '/cards', { ...idea, reference_url: 'https://example.org/fonte', target_date: '2026-12-12' }, agent('iris'), 201);
    assert.equal(a.owner, 'iris');
    assert.equal(a.stage, 'ideia');
    assert.equal(a.revision, 0);
    assert.equal(a.result, null);
    for (const author of ['ana', 'athena', 'joao']) {
      const headers = author === 'joao' ? { ...session, 'x-praxis-actor': 'athena' } : agent(author);
      const b = await call('POST', '/cards', { ...idea, profile: 'jotav.sg', format: 'post' }, headers, 201);
      const detail = await call('GET', '/cards/' + b.id);
      assert.equal(detail.events[0].actor, author);
    }
    const detail = await call('GET', '/cards/' + a.id, undefined, agent());
    assert.equal(detail.events.length, 1);
    assert.deepEqual([detail.events[0].kind, detail.events[0].actor, detail.events[0].to_stage, detail.events[0].created_at],
      ['criado', 'iris', 'ideia', hora]);
    for (const filter of ['profile=jotav.fit', 'format=reels', 'profile=jotav.fit&owner=iris&format=reels&stage=ideia']) {
      assert.deepEqual((await call('GET', '/cards?' + filter)).cards.map(c => c.id), [a.id]);
    }
    for (const filter of ['stage=medido', 'owner=athena']) assert.deepEqual((await call('GET', '/cards?' + filter)).cards, []);
    assert.deepEqual((await call('GET', '/cards', undefined, other)).cards, []);
    await call('GET', '/cards/' + a.id, undefined, other, 404);
    const own = await call('POST', '/cards', { title: 'Post do cliente', profile: 'Instagram', format: 'reels' }, other, 201);
    assert.equal(own.profile, 'Instagram');
    await call('GET', '/cards/' + own.id, undefined, session, 404);
    for (const extra of [{ owner: 'joao' }, { stage: 'publicado' }, { actor: 'iris' }, { result: {} },
      { profile: 'outro' }, { target_date: '2026-02-30' }, { reference_url: 'javascript:alert(1)' }]) {
      await call('POST', '/cards', { ...idea, ...extra }, session, 400);
    }
    await call('GET', '/cards?format=indefinido', undefined, session, 400);
  });
}

for (const motor of motores) {
  test(motor + ': edição mantém histórico e uma revisão só admite uma escrita concorrente', options(motor), async t => {
    const { call, agent, session } = await contentHttp(t, motor);
    const a = await call('POST', '/cards', idea, session, 201);
    const path = '/cards/' + a.id;
    await call('PATCH', path, { title: 'Título atualizado' }, session, 400);
    for (const extra of [{ stage: 'medido' }, { owner: 'joao' }, { produced_url: 'https://example.org' }, { result: {} }]) {
      await call('PATCH', path, { expected_revision: 0, ...extra }, session, 400);
    }
    await call('PATCH', path, { expected_revision: 0, title: 'Outro título' }, agent('alfred'), 403);
    const body = { expected_revision: 0, script_text: 'Comece caminhando.' };
    const saved = await call('PATCH', path, body, agent('athena'));
    assert.equal(saved.revision, 1);
    assert.equal(saved.script_text, body.script_text);
    const stale = await call('PATCH', path, { expected_revision: 0, title: 'Título antigo' }, session, 409);
    assert.equal(stale.error, 'REVISION_CHANGED');
    assert.equal(stale.current_revision, 1);
    assert.equal((await call('PATCH', path, { ...body, expected_revision: 1 })).revision, 1);
    const updates = await Promise.allSettled(['Treino curto', 'Treino longo'].map(title =>
      call('PATCH', path, { expected_revision: 1, title }, session)));
    assert.equal(updates.filter(item => item.status === 'fulfilled').length, 1);
    assert.match(updates.find(item => item.status === 'rejected').reason.message, /409|mudou/);
    const detail = await call('GET', path);
    assert.equal(detail.revision, 2);
    assert.equal(detail.events.length, 3);
    assert.deepEqual(detail.events.map(e => [e.kind, e.actor]), [['nota', 'joao'], ['nota', 'athena'], ['criado', 'joao']]);
    assert.equal(detail.events[1].created_at, hora);
  });
}

async function enviarParaRevisao(http) {
  const a = await http.call('POST', '/cards', idea, http.agent('iris'), 201);
  let card = a;
  for (const stage of ['pauta', 'roteiro', 'aprovacao']) {
    card = await http.call('POST', '/cards/' + a.id + '/move', { stage, expected_revision: card.revision }, http.agent('athena'));
  }
  return card;
}

for (const motor of motores) {
  test(motor + ': mover atribui o responsável e repetir a etapa conserva revisão, hora e histórico', options(motor), async t => {
    const http = await contentHttp(t, motor), { call, agent, session } = http;
    const a = await call('POST', '/cards', idea, agent('iris'), 201);
    const path = '/cards/' + a.id;
    const move = (stage, revision, headers = session, status = 200) =>
      call('POST', path + '/move', { stage, expected_revision: revision }, headers, status);
    await move('pauta', 0, agent('midas'), 403);
    await move('aprovacao', 0, session, 409);
    const pauta = await move('pauta', 0, agent('iris'));
    assert.equal(pauta.owner, 'athena');
    assert.deepEqual(await move('pauta', 1), pauta);
    assert.equal((await call('GET', path)).events.length, 2);
    assert.equal((await move('roteiro', 1, agent('ana'))).owner, 'athena');
    assert.equal((await move('aprovacao', 2, agent('athena'))).owner, 'joao');
    await move('pauta', 3, session, 409);
    const detail = await call('GET', path);
    assert.deepEqual(detail.events.map(e => [e.kind, e.actor, e.from_stage, e.to_stage, e.created_at]), [
      ['moveu', 'athena', 'roteiro', 'aprovacao', hora], ['moveu', 'ana', 'pauta', 'roteiro', hora],
      ['moveu', 'iris', 'ideia', 'pauta', hora], ['criado', 'iris', null, 'ideia', hora],
    ]);
    assert.equal(detail.actions.moves.includes('produzido'), false);
  });
}

for (const motor of motores) {
  test(motor + ': só a sessão do João decide, reprovação volta à Pauta e ajuste volta ao Roteiro com motivo', options(motor), async t => {
    const http = await contentHttp(t, motor), { call, agent, session, other } = http;
    let card = await enviarParaRevisao(http);
    const path = '/cards/' + card.id;
    const act = (action, extra, headers, status) => call('POST', path + '/' + action,
      { expected_revision: card.revision, ...extra }, headers, status);
    for (const action of ['approve', 'reject', 'request-adjustment']) {
      for (const who of [agent('iris'), agent('athena'), agent('ana'), agent('joao'), other]) {
        assert.equal((await act(action, { comment: 'Conferido.' }, who, 403)).error, 'actor_forbidden');
      }
    }
    assert.equal((await call('GET', path)).actions.review, true);
    assert.equal((await call('GET', path, undefined, agent('athena'))).actions.review, false);
    for (const action of ['reject', 'request-adjustment']) {
      await act(action, { comment: '   ' }, session, 400);
    }
    card = await act('reject', { comment: 'Troque a referência.' }, session);
    assert.equal(card.stage, 'pauta');
    assert.equal(card.owner, 'athena');
    await act('approve', {}, session, 409);
    for (const stage of ['roteiro', 'aprovacao']) card = await act('move', { stage }, agent('athena'));
    card = await act('request-adjustment', { comment: 'Encurte a abertura.' }, session);
    assert.equal(card.stage, 'roteiro');
    assert.equal(card.owner, 'athena');
    card = await act('move', { stage: 'aprovacao' }, agent('athena'));
    card = await act('approve', { comment: 'Pode produzir.' }, { ...session, 'x-praxis-actor': 'iris' });
    assert.equal(card.stage, 'aprovacao');
    let detail = await call('GET', path);
    assert.equal(detail.approved, true);
    assert.equal(detail.actions.review, false);
    await act('approve', {}, session, 409);
    assert.deepEqual(detail.events.filter(e => ['aprovou', 'reprovou', 'pediu_ajuste'].includes(e.kind))
      .map(e => [e.kind, e.to_stage, e.comment, e.actor, e.created_at]), [
      ['aprovou', 'aprovacao', 'Pode produzir.', 'joao', hora],
      ['pediu_ajuste', 'roteiro', 'Encurte a abertura.', 'joao', hora],
      ['reprovou', 'pauta', 'Troque a referência.', 'joao', hora],
    ]);
    await call('PATCH', path, { expected_revision: card.revision, script_text: 'Um novo roteiro.' }, agent('athena'));
    detail = await call('GET', path);
    assert.equal(detail.approved, false);
    assert.equal(detail.actions.review, true);
  });
}

const material = 'https://example.org/arquivos/corrida.mp4';
async function aprovar(http) {
  const card = await enviarParaRevisao(http);
  return http.call('POST', '/cards/' + card.id + '/approve', { expected_revision: card.revision });
}

for (const motor of motores) {
  test(motor + ': só Athena registra Produzido, com aprovação vigente e link do material', options(motor), async t => {
    const http = await contentHttp(t, motor), { call, agent, session } = http;
    let card = await enviarParaRevisao(http);
    const path = '/cards/' + card.id;
    const produzir = (extra, actor, status) => call('POST', path + '/move',
      { stage: 'produzido', expected_revision: card.revision, ...extra }, actor, status);
    await produzir({ produced_url: material }, agent('athena'), 409);
    card = await call('POST', path + '/approve', { expected_revision: card.revision });
    for (const headers of [session, agent('iris'), agent('ana'), agent('alfred')]) {
      assert.equal((await produzir({ produced_url: material }, headers, 403)).error, 'actor_forbidden');
      assert.ok(!(await call('GET', path, undefined, headers)).actions.moves.includes('produzido'));
    }
    await produzir({}, agent('athena'), 409);
    await produzir({ produced_url: 'arquivo-local' }, agent('athena'), 400);
    assert.ok((await call('GET', path, undefined, agent('athena'))).actions.moves.includes('produzido'));
    card = await produzir({ produced_url: material }, agent('athena'));
    assert.deepEqual([card.stage, card.owner, card.produced_url], ['produzido', 'athena', material]);
    assert.equal((await produzir({}, agent('athena'))).revision, card.revision);
    const detail = await call('GET', path);
    assert.equal(detail.events[0].actor, 'athena');
    assert.equal(detail.events[0].to_stage, 'produzido');
  });
}

const publicacao = { published_url: 'https://example.org/p/corrida', published_at: '2026-12-05T17:00:00-03:00' };
async function produzir(http) {
  const card = await aprovar(http);
  return http.call('POST', '/cards/' + card.id + '/move',
    { stage: 'produzido', expected_revision: card.revision, produced_url: material }, http.agent('athena'));
}

for (const motor of motores) {
  test(motor + ': Publicado exige link e instante real no passado, sem publicar nem agendar', options(motor), async t => {
    const http = await contentHttp(t, motor), { call, agent, session, as, storage } = http;
    const card = await produzir(http), path = '/cards/' + card.id;
    const registrar = (fields, headers = session, status = 200) => call('POST', path + '/move',
      { stage: 'publicado', expected_revision: card.revision, ...fields }, headers, status);
    await registrar(publicacao, agent('ana'), 403);
    for (const fields of [{}, { published_at: publicacao.published_at }, { published_url: publicacao.published_url },
      { ...publicacao, published_at: '2026-12-06T10:00:01Z' }]) {
      await registrar(fields, session, 409);
    }
    for (const date of ['2026-02-30T10:00:00Z', 'amanhã', '2026-12-05']) {
      await registrar({ ...publicacao, published_at: date }, session, 400);
    }
    for (const headers of [session, agent('iris'), agent('athena')]) {
      assert.ok((await call('GET', path, undefined, headers)).actions.moves.includes('publicado'));
    }
    const saved = await registrar(publicacao, agent('iris'));
    assert.deepEqual([saved.stage, saved.owner, saved.published_url, saved.published_at],
      ['publicado', 'iris', publicacao.published_url, '2026-12-05T20:00:00.000Z']);
    for (const suffix of ['/publish', '/schedule']) await call('POST', path + suffix, {}, session, 404);
    await as('legacy', async () => {
      assert.equal((await storage.tasks.all()).length, 0);
      assert.equal((await storage.taskCalendarQueue.list()).length, 0);
    });
  });
}

for (const motor of motores) {
  test(motor + ': Medido exige resultado com alcance e data da medição, aceita zero e preserva o aprendizado', options(motor), async t => {
    const http = await contentHttp(t, motor), { call, agent, session } = http;
    let card = await produzir(http);
    const path = '/cards/' + card.id;
    const result = { alcance: 0, curtidas: 0, comentarios: 1, salvamentos: 2, seguidores_no_periodo: -1,
      measured_at: '2026-12-06T09:30:00.000Z' };
    const medir = (fields, headers = session, status = 200) => call('POST', path + '/result',
      { expected_revision: card.revision, ...fields }, headers, status);
    await medir({ result }, agent('iris'), 409);
    card = await call('POST', path + '/move', { ...publicacao, expected_revision: card.revision, stage: 'publicado' });
    await call('POST', path + '/move', { stage: 'medido', expected_revision: card.revision }, session, 409);
    for (const invalid of [{}, { alcance: 3 }, { measured_at: result.measured_at }]) {
      await medir({ result: invalid }, session, 409);
    }
    for (const invalid of [{ ...result, alcance: -1 }, { ...result, comentarios: '0' }, { ...result, cliques: 0 }]) {
      await medir({ result: invalid }, session, 400);
    }
    await medir({ result }, agent('ana'), 403);
    assert.equal((await call('GET', path, undefined, agent('ana'))).actions.result, false);
    const learning = 'Manter a abertura curta.';
    card = await medir({ result, learning }, agent('iris'));
    assert.deepEqual([card.stage, card.owner, card.result, card.learning], ['medido', 'iris', result, learning]);
    assert.equal((await medir({ result })).revision, card.revision);
    const corrected = await medir({ result: { ...result, alcance: 42 } }, agent('athena'));
    assert.equal(corrected.learning, learning);
    const detail = await call('GET', path);
    assert.equal(detail.result.alcance, 42);
    assert.equal(detail.events.filter(e => e.kind === 'resultado').length, 2);
    assert.equal(detail.events[0].actor, 'athena');
  });
}

for (const motor of motores) {
  test(motor + ': lembrar cria tarefa da Praxis na data e hora escolhidas, sem mexer na revisão do card', options(motor), async t => {
    const { call, agent, session, storage, as } = await contentHttp(t, motor);
    const card = await call('POST', '/cards', { ...idea, target_date: '2026-12-15' }, agent('iris'), 201);
    const path = '/cards/' + card.id;
    const input = { date: '2026-12-08', time: '14:20' };
    assert.equal((await call('GET', path)).actions.remind, true);
    for (const bad of [{ date: input.date }, { ...input, date: '2026-02-30' }, { ...input, time: '24:01' }]) {
      await call('POST', path + '/remind', bad, session, 400);
    }
    await call('POST', path + '/remind', input, agent('iris'), 403);
    const task = await call('POST', path + '/remind', input, session, 201);
    assert.deepEqual([task.title, task.date, task.time, task.status], ['Revisar “' + card.title + '”', input.date, input.time, 'pending']);
    assert.ok(task.description.includes('/conteudo?peca=' + card.id));
    await as('legacy', async () => {
      assert.equal((await storage.tasks.get(task.id)).time, input.time);
      assert.ok(await storage.taskCalendarQueue.get(task.id));
    });
    const duplicate = await call('POST', path + '/remind', input, session, 409);
    assert.equal(duplicate.existing.id, task.id);
    assert.equal(duplicate.error, 'task_exists');
    assert.equal((await call('GET', path)).revision, 0);
  });
}
