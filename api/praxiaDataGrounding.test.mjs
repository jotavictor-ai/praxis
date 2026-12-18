/**
 * Fase B · unidade 5: PraxIA lê os dados reais da pessoa (hábitos com marcas na semana,
 * tarefas de hoje e atrasadas, foco e eventos da agenda de hoje simulados), diz claramente
 * quando a conta está vazia com primeiro passo (sem frases proibidas) e informa falha real
 * de leitura com mensagem honesta. Modelo SEMPRE falso (fetch injetado).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPendingActions, createPraxiaActions } from './lib/praxiaActions.js';
import { registerPraxiaChatRoutes } from './routes/praxiaChat.js';
import { answerLocal } from './lib/praxiaLocal.js';
import { LOCAL_INTENTS } from './lib/praxiaRouter.js';
import { buildPraxiaChatApp, CHAT_TODAY } from './test-support/praxiaChatApp.mjs';

const USAGE = { prompt_tokens: 400, completion_tokens: 90 };
const say = (content) => ({ choices: [{ message: { role: 'assistant', content } }], usage: USAGE });

/**
 * Frases proibidas quando a leitura funcionou (conta vazia ou com dados).
 * Nenhuma resposta local pode fingir erro ou dizer que não encontrou a lista.
 */
const FORBIDDEN_PHRASES = [
  /n[aã]o consegui encontrar/i,
  /n[aã]o encontrei (a|sua) lista/i,
  /lista n[aã]o encontrada/i,
  /erro ao buscar/i,
  /falha ao buscar/i,
  /n[aã]o foi poss[ií]vel (buscar|encontrar|carregar)/i,
  /n[aã]o consegui (acessar|localizar|ler)/i,
  /erro interno/i,
  /\bundefined\b|\bNaN\b|\bnull\b/,
];

function fakeModel(script) {
  const bodies = [];
  const fn = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const step = script(body, bodies.length);
    if (step instanceof Error) throw step;
    return { ok: true, status: 200, json: async () => step };
  };
  fn.bodies = bodies;
  return fn;
}

async function setup(t, { calendarEvents = [], calendarError = null, tasksOverride = null, habitsOverride = null } = {}) {
  let model = fakeModel(() => say('Tudo certo.'));
  const app = await buildPraxiaChatApp(t, {
    mount: (express, deps) => {
      const services = {
        ...deps.services,
        ...(tasksOverride ? { tasks: { ...deps.services.tasks, ...tasksOverride } } : {}),
        ...(habitsOverride ? { habits: { ...deps.services.habits, ...habitsOverride } } : {}),
      };
      const actions = createPraxiaActions({ ...deps, services, pending: createPendingActions({ now: deps.now }) });
      registerPraxiaChatRoutes(express, {
        ...deps,
        services,
        actions,
        geminiApiKey: 'chave-falsa-pc-b',
        requestModel: (...args) => model(...args),
        readCalendarToday: async () => {
          if (calendarError) throw calendarError;
          return calendarEvents;
        },
      });
    },
  });
  const cookies = { owner: app.cookieFor('u-owner'), bia: app.cookieFor('u-bia') };
  const chat = (who, body) => app.call('POST', '/api/praxia/chat', { cookie: cookies[who], body });
  const useModel = (script) => { model = fakeModel(script); return model; };
  return { app, chat, useModel };
}

async function seedOwner(app) {
  // CHAT_TODAY é 2026-12-15 (terça-feira); segunda-feira é 2026-12-14.
  await app.as('u-owner', async () => {
    await app.services.tasks.create({ title: 'Enviar proposta da clínica', date: CHAT_TODAY, time: '10:00' });
    await app.services.tasks.create({ title: 'Revisar estoque da loja', date: CHAT_TODAY });
    await app.services.tasks.create({ title: 'Pagar IPTU atrasado', date: '2026-12-10' });

    app.tenant.db.prepare(
      "INSERT INTO habits (id, title, frequency, status, kind, tracking_mode, created_date) VALUES (?, ?, 'daily', 'active', 'simple', 'check', '2026-12-01')",
    ).run('h-meditar', 'Meditar 10 min');
    app.tenant.db.prepare(
      "INSERT INTO habits (id, title, frequency, status, kind, tracking_mode, created_date) VALUES (?, ?, 'daily', 'active', 'simple', 'check', '2026-12-01')",
    ).run('h-ler', 'Ler 20 páginas');

    // Marcas na semana (segunda 14/12 e terça 15/12): Meditar 2/2, Ler 1/2 -> total 3 de 4 na semana.
    app.tenant.db.prepare(
      "INSERT INTO habit_logs (id, habit_id, date, completed, outcome) VALUES ('hl-1', 'h-meditar', '2026-12-14', 1, 'done')",
    ).run();
    app.tenant.db.prepare(
      "INSERT INTO habit_logs (id, habit_id, date, completed, outcome) VALUES ('hl-2', 'h-meditar', '2026-12-15', 1, 'done')",
    ).run();
    app.tenant.db.prepare(
      "INSERT INTO habit_logs (id, habit_id, date, completed, outcome) VALUES ('hl-3', 'h-ler', '2026-12-14', 1, 'done')",
    ).run();

    // Foco na semana: 2 sessões totalizando 45 minutos (2700 segundos).
    app.tenant.db.prepare(
      "INSERT INTO focus_sessions (id, date, duration_seconds) VALUES ('fs-1', '2026-12-14', 1500)",
    ).run();
    app.tenant.db.prepare(
      "INSERT INTO focus_sessions (id, date, duration_seconds) VALUES ('fs-2', '2026-12-15', 1200)",
    ).run();
  });
}

const SIMULATED_CALENDAR = [
  { id: 'ev-1', title: 'Reunião com fornecedor', start: '2026-12-15T14:00:00-03:00', end: '2026-12-15T15:00:00-03:00', all_day: false, task_id: null },
  { id: 'ev-2', title: 'Dentista', start: '2026-12-15T17:30:00-03:00', end: '2026-12-15T18:15:00-03:00', all_day: false, task_id: null },
];

test('conta semeada: perguntas dos chips respondem com números e nomes certos sem chamar modelo', async (t) => {
  const { app, chat, useModel } = await setup(t, { calendarEvents: SIMULATED_CALENDAR });
  await seedOwner(app);
  const model = useModel(() => say('não devia chamar o modelo'));

  // 1. Hábitos na semana
  const habitsRes = await chat('owner', { message: 'Como estão meus hábitos esta semana?' });
  assert.equal(habitsRes.status, 200);
  assert.equal(habitsRes.json.route, 'local');
  assert.match(habitsRes.json.reply, /3 de 4/);
  assert.match(habitsRes.json.reply, /Meditar 10 min/);
  assert.match(habitsRes.json.reply, /Ler 20 páginas/);

  // 2. O que tenho hoje? (tarefas de hoje + atrasadas + hábitos + eventos da agenda simulados)
  const todayRes = await chat('owner', { message: 'O que tenho hoje?' });
  assert.equal(todayRes.status, 200);
  assert.equal(todayRes.json.route, 'local');
  assert.match(todayRes.json.reply, /2 tarefas/);
  assert.match(todayRes.json.reply, /Enviar proposta da clínica/);
  assert.match(todayRes.json.reply, /Revisar estoque da loja/);
  assert.match(todayRes.json.reply, /Pagar IPTU atrasado/);
  assert.match(todayRes.json.reply, /Ler 20 páginas/);
  assert.match(todayRes.json.reply, /Reunião com fornecedor/);
  assert.match(todayRes.json.reply, /14:00/);
  assert.match(todayRes.json.reply, /Dentista/);
  assert.match(todayRes.json.reply, /17:30/);

  // 3. Qual tarefa está atrasada?
  const lateRes = await chat('owner', { message: 'Qual tarefa está atrasada?' });
  assert.equal(lateRes.status, 200);
  assert.equal(lateRes.json.route, 'local');
  assert.match(lateRes.json.reply, /1 tarefa atrasada/);
  assert.match(lateRes.json.reply, /Pagar IPTU atrasado/);

  // 4. Como foi meu foco?
  const focusRes = await chat('owner', { message: 'Como foi meu foco?' });
  assert.equal(focusRes.status, 200);
  assert.equal(focusRes.json.route, 'local');
  assert.match(focusRes.json.reply, /45 minutos/);
  assert.match(focusRes.json.reply, /2 sessões/);

  // 5. Agenda de hoje
  const agendaRes = await chat('owner', { message: 'O que tenho na agenda hoje?' });
  assert.equal(agendaRes.status, 200);
  assert.equal(agendaRes.json.route, 'local');
  assert.match(agendaRes.json.reply, /2 compromissos/);
  assert.match(agendaRes.json.reply, /Reunião com fornecedor/);
  assert.match(agendaRes.json.reply, /Dentista/);

  assert.equal(model.bodies.length, 0, 'nenhuma pergunta local deve chamar o modelo');
});

test('com modelo falso: contexto enviado ao modelo contém hábitos da semana, tarefas e agenda de hoje', async (t) => {
  const { app, chat, useModel } = await setup(t, { calendarEvents: SIMULATED_CALENDAR });
  await seedOwner(app);
  const model = useModel(() => say('Baseado na sua rotina, comece pela proposta antes da reunião das 14:00.'));

  const res = await chat('owner', { message: 'Me ajuda a decidir o que fazer antes da tarde?' });
  assert.equal(res.status, 200);
  assert.equal(model.bodies.length, 1);

  const sentContext = JSON.stringify(model.bodies[0].messages);
  assert.ok(sentContext.includes('Enviar proposta da clínica'), 'contexto inclui tarefa de hoje');
  assert.ok(sentContext.includes('Pagar IPTU atrasado'), 'contexto inclui tarefa atrasada');
  assert.ok(sentContext.includes('Meditar 10 min'), 'contexto inclui hábito da semana');
  assert.ok(sentContext.includes('Ler 20 páginas'), 'contexto inclui hábito pendente');
  assert.ok(sentContext.includes('Reunião com fornecedor'), 'contexto inclui evento da agenda');
  assert.ok(sentContext.includes('Dentista'), 'contexto inclui segundo evento da agenda');
});

test('conta vazia: diz claramente que não há hábitos, tarefas, foco ou agenda e sugere primeiro passo', async (t) => {
  const { chat } = await setup(t, { calendarEvents: [] });

  const habitsEmpty = await chat('bia', { message: 'Como estão meus hábitos esta semana?' });
  assert.equal(habitsEmpty.status, 200);
  assert.match(habitsEmpty.json.reply, /ainda não/i);
  assert.match(habitsEmpty.json.reply, /hábito/i);
  assert.match(habitsEmpty.json.reply, /crie|comece|aba Hábitos/i);

  const todayEmpty = await chat('bia', { message: 'O que tenho hoje?' });
  assert.equal(todayEmpty.status, 200);
  assert.match(todayEmpty.json.reply, /ainda não/i);
  assert.match(todayEmpty.json.reply, /tarefa|hábito|agenda/i);
  assert.match(todayEmpty.json.reply, /anotar|crie|comece/i);

  const lateEmpty = await chat('bia', { message: 'Qual tarefa está atrasada?' });
  assert.equal(lateEmpty.status, 200);
  assert.match(lateEmpty.json.reply, /Nenhuma tarefa atrasada/i);
  assert.match(lateEmpty.json.reply, /ainda não/i);
  assert.match(lateEmpty.json.reply, /anotar|criando|comece/i);

  const focusEmpty = await chat('bia', { message: 'Como foi meu foco?' });
  assert.equal(focusEmpty.status, 200);
  assert.match(focusEmpty.json.reply, /Ainda não tenho dado de foco/i);
  assert.match(focusEmpty.json.reply, /Modo Foco|inicie/i);

  const agendaEmpty = await chat('bia', { message: 'O que tenho na agenda hoje?' });
  assert.equal(agendaEmpty.status, 200);
  assert.match(agendaEmpty.json.reply, /ainda não/i);
  assert.match(agendaEmpty.json.reply, /agenda/i);
  assert.match(agendaEmpty.json.reply, /conecte|crie|horário/i);
});

test('nenhuma resposta local (conta vazia ou semeada) contém frases proibidas ou travessão', async (t) => {
  const { app } = await setup(t, { calendarEvents: SIMULATED_CALENDAR });
  await seedOwner(app);

  const ctxEmpty = { services: app.services, insights: app.insights, today: CHAT_TODAY, readCalendarToday: async () => [] };
  const ctxSeeded = { services: app.services, insights: app.insights, today: CHAT_TODAY, readCalendarToday: async () => SIMULATED_CALENDAR };

  for (const intent of LOCAL_INTENTS) {
    const emptyAns = await app.as('u-bia', () => answerLocal(intent, ctxEmpty));
    const seededAns = await app.as('u-owner', () => answerLocal(intent, ctxSeeded));
    for (const [label, reply] of [[`${intent} (vazia)`, emptyAns.reply], [`${intent} (semeada)`, seededAns.reply]]) {
      assert.ok(typeof reply === 'string' && reply.length > 0, `${label}: resposta não vazia`);
      assert.equal(/[\u2014\u2013]/.test(reply), false, `${label}: sem travessão (${reply})`);
      for (const re of FORBIDDEN_PHRASES) {
        assert.equal(re.test(reply), false, `${label}: frase proibida ${re} encontrada em "${reply}"`);
      }
    }
  }
});

test('falha real de leitura devolve mensagem honesta específica ("Não consegui ler suas tarefas agora. Tente de novo.")', async (t) => {
  // Falha ao ler tarefas
  const brokenTasks = await setup(t, {
    tasksOverride: { list: async () => { throw new Error('SQLITE_CORRUPT simulado'); } },
  });
  const lateErr = await brokenTasks.chat('owner', { message: 'Qual tarefa está atrasada?' });
  assert.equal(lateErr.status, 500);
  assert.equal(lateErr.json.code, 'local_failed');
  assert.equal(lateErr.json.error, 'Não consegui ler suas tarefas agora. Tente de novo.');

  const todayErr = await brokenTasks.chat('owner', { message: 'O que tenho hoje?' });
  assert.equal(todayErr.status, 500);
  assert.equal(todayErr.json.error, 'Não consegui ler suas tarefas agora. Tente de novo.');

  // Falha ao ler agenda
  const brokenCalendar = await setup(t, {
    calendarError: new Error('calendar timeout simulado'),
  });
  const calErr = await brokenCalendar.chat('owner', { message: 'O que tenho na agenda hoje?' });
  assert.equal(calErr.status, 500);
  assert.equal(calErr.json.code, 'local_failed');
  assert.equal(calErr.json.error, 'Não consegui ler sua agenda agora. Tente de novo.');
});
