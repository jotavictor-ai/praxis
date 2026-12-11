import test from 'node:test';
import assert from 'node:assert/strict';
import { adoptAccount, releaseAccount } from './accountScope.js';
import { MODULE_CATALOG } from './modules.js';
import {
  DEFAULT_ONBOARDING_CATEGORY,
  DEFAULT_SELECTED_MODULE_IDS,
  MAX_HABIT_TITLE_LENGTH,
  MAX_ONBOARDING_HABITS,
  MAX_ONBOARDING_TASKS,
  SUGGESTED_HABITS,
  addCustomOnboardingHabit,
  buildDefaultOnboardingModulesMap,
  buildOnboardingHabitPayload,
  buildOnboardingModulesMap,
  buildOnboardingTaskPayload,
  computeFirstStepsProgress,
  createPendingOnboardingItems,
  firstNameOf,
  isStandaloneDisplay,
  normalizeParsedVoiceItems,
  parseTasksWithTimeout,
  readFirstStepsMarks,
  splitFallbackTasks,
  toggleOnboardingHabit,
  writeFirstStepsMark,
} from './onboarding.js';

function fakeStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('mapa de módulos padrão (e ao pular) cobre o catálogo inteiro com regras de conta nova', () => {
  const map = buildDefaultOnboardingModulesMap();
  for (const mod of MODULE_CATALOG) {
    assert.equal(typeof map[mod.id], 'boolean', `módulo ${mod.id} precisa ser booleano`);
  }
  assert.deepEqual(DEFAULT_SELECTED_MODULE_IDS, ['foco']);

  // Sempre ligados
  for (const id of ['hoje', 'habitos-tarefas', 'foco', 'revisao', 'praxis-ia', 'historico', 'configuracoes']) {
    assert.equal(map[id], true, `${id} ligado por padrão`);
  }
  // Opcionais desligados por padrão
  for (const id of ['financas', 'metas', 'ideias', 'compras', 'negocios']) {
    assert.equal(map[id], false, `${id} desligado por padrão`);
  }
  // Sempre desligados para conta nova
  for (const id of ['crm', 'conteudo', 'jota-fit', 'frentes']) {
    assert.equal(map[id], false, `${id} sempre desligado para conta nova`);
  }
});

test('mapa de módulos a partir das escolhas liga só os selecionados e nunca liga módulos do titular', () => {
  const map = buildOnboardingModulesMap(['financas', 'negocios', 'crm', 'conteudo', 'jota-fit', 'frentes']);
  assert.equal(map.hoje, true);
  assert.equal(map['habitos-tarefas'], true);
  assert.equal(map.foco, false, 'Modo Foco pode ser desmarcado');
  assert.equal(map.financas, true);
  assert.equal(map.negocios, true);
  assert.equal(map.metas, false);
  assert.equal(map.ideias, false);
  assert.equal(map.compras, false);
  assert.equal(map.revisao, true);
  assert.equal(map['praxis-ia'], true);
  assert.equal(map.historico, true);
  assert.equal(map.configuracoes, true);

  for (const id of ['crm', 'conteudo', 'jota-fit', 'frentes']) {
    assert.equal(map[id], false, `${id} permanece desligado mesmo se passado`);
  }
});

test('limite de 3 hábitos em toggle e hábito personalizado com corte em 60 caracteres', () => {
  assert.equal(MAX_ONBOARDING_HABITS, 3);
  assert.equal(MAX_HABIT_TITLE_LENGTH, 60);
  assert.equal(SUGGESTED_HABITS.length, 6);

  let selected = [];
  selected = toggleOnboardingHabit(selected, 'Beber 2 litros de água');
  selected = toggleOnboardingHabit(selected, 'Ler 10 minutos');
  selected = toggleOnboardingHabit(selected, 'Treinar');
  assert.equal(selected.length, 3);

  // Quarto hábito é bloqueado
  const blocked = toggleOnboardingHabit(selected, 'Revisar o dia');
  assert.deepEqual(blocked, selected);

  // Desmarcar abre vaga para customizado
  selected = toggleOnboardingHabit(selected, 'treinar');
  assert.equal(selected.length, 2);

  const longTitle = 'A'.repeat(80);
  const custom = addCustomOnboardingHabit(selected, `  ${longTitle}  `);
  assert.equal(custom.ok, true);
  assert.equal(custom.title.length, 60);
  assert.equal(custom.list.length, 3);

  // Duplicado e limite
  assert.equal(addCustomOnboardingHabit(selected, 'ler 10 minutos').reason, 'duplicate');
  assert.equal(addCustomOnboardingHabit(custom.list, 'Meditar').reason, 'limit');
  assert.equal(addCustomOnboardingHabit([], '   ').reason, 'empty');
});

test('pedido de hábito do onboarding cria check simples e diário', () => {
  const payload = buildOnboardingHabitPayload('  Ler 10 minutos  ');
  assert.deepEqual(payload, {
    title: 'Ler 10 minutos',
    kind: 'simple',
    tracking_mode: 'check',
    frequency: 'daily',
    category: DEFAULT_ONBOARDING_CATEGORY,
    source: 'manual',
  });
  assert.equal(buildOnboardingHabitPayload('   '), null);
});

test('separador de reserva quebra linha, vírgula, ponto e vírgula e " e ", limpa e limita a 10', () => {
  assert.equal(MAX_ONBOARDING_TASKS, 10);
  const items = splitFallbackTasks(
    '  Responder o orçamento, pagar a luz; ligar para o dentista às 15h e revisar contrato\n- enviar boleto\n\n  , ; ',
  );
  assert.deepEqual(
    items.map((item) => ({ title: item.title, time: item.time })),
    [
      { title: 'Responder o orçamento', time: null },
      { title: 'pagar a luz', time: null },
      { title: 'ligar para o dentista', time: '15:00' },
      { title: 'revisar contrato', time: null },
      { title: 'enviar boleto', time: null },
    ],
  );

  const many = Array.from({ length: 15 }, (_, i) => `Ação ${i + 1}`).join('\n');
  assert.equal(splitFallbackTasks(many).length, 10);
  assert.deepEqual(splitFallbackTasks('  \n , ; '), []);
});

test('separador de reserva extrai hora válida, limpa o título e ignora números que não são hora', () => {
  const placeholder = splitFallbackTasks(
    'responder o orçamento, pagar a luz, ligar para o dentista às 15h',
  );
  assert.deepEqual(placeholder, [
    { title: 'responder o orçamento', date: null, time: null, priority: 'medium' },
    { title: 'pagar a luz', date: null, time: null, priority: 'medium' },
    { title: 'ligar para o dentista', date: null, time: '15:00', priority: 'medium' },
  ]);

  const validCases = [
    ['ligar para o dentista às 15h', 'ligar para o dentista', '15:00'],
    ['ligar para o dentista as 15h', 'ligar para o dentista', '15:00'],
    ['ligar para o dentista às 15h30', 'ligar para o dentista', '15:30'],
    ['ligar para o dentista às 15:30', 'ligar para o dentista', '15:30'],
    ['ligar para o dentista 15h', 'ligar para o dentista', '15:00'],
    ['ligar para o dentista 15h30', 'ligar para o dentista', '15:30'],
    ['ligar para o dentista 15:30', 'ligar para o dentista', '15:30'],
    ['ligar para o dentista 9h', 'ligar para o dentista', '09:00'],
    ['ligar para o dentista às 9h', 'ligar para o dentista', '09:00'],
    ['fechar caixa às 0h', 'fechar caixa', '00:00'],
    ['backup 00:00', 'backup', '00:00'],
    ['revisar planilha às 23h59', 'revisar planilha', '23:59'],
    ['enviar relatório 23:59', 'enviar relatório', '23:59'],
    ['às 15h ligar para o dentista', 'ligar para o dentista', '15:00'],
    ['ligar às 15h para o dentista', 'ligar para o dentista', '15:00'],
    ['pagar as contas Às 15H', 'pagar as contas', '15:00'],
    ['acordar às 5h', 'acordar', '05:00'],
    ['reunião 6h', 'reunião', '06:00'],
  ];

  for (const [input, expectedTitle, expectedTime] of validCases) {
    const [item] = splitFallbackTasks(input);
    assert.equal(item.title, expectedTitle, `título extraído para "${input}"`);
    assert.equal(item.time, expectedTime, `hora extraída para "${input}"`);
    assert.equal(/(?:^|\s)[àa]s$/i.test(item.title), false, `sem "às/as" sobrando em "${input}"`);
    assert.equal(/\s{2,}/.test(item.title), false, `sem espaço duplo em "${input}"`);
  }

  const nonTimeCases = [
    'comprar 2 litros de leite',
    'ler 10 páginas',
    'pagar 150 reais',
    'ler as 10 páginas',
    'estudar por 2h',
    'estudar 2h',
    'treinar 1h',
    'ler 1h30',
    'reunião às 24h',
    'reunião às 25h',
    'reunião às 24:00',
    'reunião às 15h60',
    'reunião às 15:60',
  ];

  for (const input of nonTimeCases) {
    const [item] = splitFallbackTasks(input);
    assert.equal(item.title, input, `título intacto para "${input}"`);
    assert.equal(item.time, null, `sem hora para "${input}"`);
  }
});

test('montagem do pedido de tarefa usa data de hoje em America/Fortaleza e ignora category do parseVoice', () => {
  // 2026-12-12T01:30:00Z ainda é 2026-12-11 às 22:30 em America/Fortaleza (UTC-3).
  const lateUtc = new Date('2026-12-12T01:30:00Z');
  const fromVoice = normalizeParsedVoiceItems([
    { type: 'task', title: '  Responder orçamento  ', date: null, time: '15:00', category: 'farmacia', priority: 'high' },
    { type: 'task', title: 'Pagar luz', date: '2026-12-15', time: '9:30', category: 'gofluxo', priority: 'low' },
    { type: 'task', title: '   ', date: null, time: null, category: 'jotav_fit', priority: 'medium' },
  ]);
  assert.equal(fromVoice.length, 2);
  assert.equal(fromVoice[0].category, undefined);

  const payload1 = buildOnboardingTaskPayload(
    { ...fromVoice[0], category: 'farmacia' },
    { now: lateUtc },
  );
  assert.deepEqual(payload1, {
    title: 'Responder orçamento',
    date: '2026-12-11',
    time: '15:00',
    priority: 'high',
    category: 'pessoal',
    status: 'pending',
    source: 'manual',
    recurrence: 'none',
  });

  const payload2 = buildOnboardingTaskPayload(
    { ...fromVoice[1], category: 'jotav_fit' },
    { now: lateUtc },
  );
  assert.equal(payload2.date, '2026-12-15');
  assert.equal(payload2.time, '09:30');
  assert.equal(payload2.category, 'pessoal');

  const payloadNoTime = buildOnboardingTaskPayload({ title: 'Ligar amanhã', time: '' }, { today: '2026-12-11' });
  assert.equal(payloadNoTime.date, '2026-12-11');
  assert.equal('time' in payloadNoTime, false);
  assert.equal(buildOnboardingTaskPayload({ title: '   ' }, { now: lateUtc }), null);
});

test('firstNameOf extrai o primeiro nome com fallback limpo', () => {
  assert.equal(firstNameOf({ display_name: 'Maria Souza', username: 'maria' }), 'Maria');
  assert.equal(firstNameOf({ display_name: '  ', username: 'joao.silva' }), 'joao.silva');
  assert.equal(firstNameOf(null), '');
});

test('marcas locais de primeiros passos ficam isoladas por conta e calculam progresso dos 4 itens', () => {
  const local = fakeStorage();
  const session = fakeStorage();
  const storages = { local, session };

  adoptAccount('conta-1', storages);
  assert.deepEqual(readFirstStepsMarks(local), { praxia: false, installed: false });
  writeFirstStepsMark('praxia', true, local);
  writeFirstStepsMark('installed', true, local);
  assert.deepEqual(readFirstStepsMarks(local), { praxia: true, installed: true });

  // Troca de conta limpa dados pessoais e não vaza para outra conta
  adoptAccount('conta-2', storages);
  assert.deepEqual(readFirstStepsMarks(local), { praxia: false, installed: false });
  releaseAccount(storages);
  writeFirstStepsMark('praxia', true, local);
  assert.deepEqual(readFirstStepsMarks(local), { praxia: false, installed: false });

  const progress = computeFirstStepsProgress({
    today: '2026-12-11',
    habitLogs: [{ habit_id: 'h1', date: '2026-12-11', completed: 1, outcome: 'done' }],
    tasks: [{ id: 't1', status: 'completed' }],
    localMarks: { praxia: true, installed: false },
    isStandalone: true,
  });
  assert.deepEqual(progress, {
    habit: true,
    task: true,
    praxia: true,
    install: true,
    doneCount: 4,
    allDone: true,
  });

  const skippedOnly = computeFirstStepsProgress({
    today: '2026-12-11',
    habitLogs: [{ habit_id: 'h1', date: '2026-12-11', completed: 0, outcome: 'skipped' }],
    tasks: [{ id: 't1', status: 'pending' }],
    localMarks: { praxia: false, installed: false },
    isStandalone: false,
  });
  assert.equal(skippedOnly.habit, false);
  assert.equal(skippedOnly.task, false);
  assert.equal(skippedOnly.doneCount, 0);
  assert.equal(skippedOnly.allDone, false);
});

test('parseTasksWithTimeout usa resposta da praxIA quando vem no prazo e cai no separador de reserva em erro ou timeout', async () => {
  const fast = await parseTasksWithTimeout(
    'Responder orçamento e pagar a luz',
    async () => ({
      items: [
        { type: 'task', title: 'Responder orçamento', date: null, time: '15:00', category: 'farmacia', priority: 'high' },
      ],
    }),
    { timeoutMs: 50 },
  );
  assert.equal(fast.usedFallback, false);
  assert.deepEqual(fast.items, [
    { title: 'Responder orçamento', date: null, time: '15:00', priority: 'high' },
  ]);

  const timedOut = await parseTasksWithTimeout(
    'Pagar a luz, ligar para o dentista e revisar contrato',
    () => new Promise(() => {}),
    { timeoutMs: 15 },
  );
  assert.equal(timedOut.usedFallback, true);
  assert.deepEqual(
    timedOut.items.map((item) => item.title),
    ['Pagar a luz', 'ligar para o dentista', 'revisar contrato'],
  );

  const failed = await parseTasksWithTimeout(
    'Comprar pão\nPagar boleto',
    async () => { throw new Error('503'); },
    { timeoutMs: 50 },
  );
  assert.equal(failed.usedFallback, true);
  assert.deepEqual(failed.items.map((item) => item.title), ['Comprar pão', 'Pagar boleto']);

  const emptyFromApi = await parseTasksWithTimeout(
    'Enviar proposta; ligar cliente',
    async () => ({ items: [] }),
    { timeoutMs: 50 },
  );
  assert.equal(emptyFromApi.usedFallback, true);
  assert.deepEqual(emptyFromApi.items.map((item) => item.title), ['Enviar proposta', 'ligar cliente']);

  const heuristicMergedLines = await parseTasksWithTimeout(
    'Responder orçamento\nPagar a luz\nLigar para o dentista',
    async () => ({
      parser: 'heuristic',
      items: [{ type: 'task', title: 'Responder orçamento Pagar a luz Ligar para o dentista', date: null, time: null }],
    }),
    { timeoutMs: 50 },
  );
  assert.equal(heuristicMergedLines.usedFallback, false);
  assert.deepEqual(
    heuristicMergedLines.items.map((item) => item.title),
    ['Responder orçamento', 'Pagar a luz', 'Ligar para o dentista'],
  );

  const heuristicMergedCommasWithTime = await parseTasksWithTimeout(
    'responder o orçamento, pagar a luz, ligar para o dentista às 15h',
    async () => ({
      parser: 'heuristic',
      items: [{
        type: 'task',
        title: 'Responder o orçamento, pagar a luz, ligar para o dentista',
        date: null,
        time: '15:00',
      }],
    }),
    { timeoutMs: 50 },
  );
  assert.equal(heuristicMergedCommasWithTime.usedFallback, false);
  assert.deepEqual(heuristicMergedCommasWithTime.items, [
    { title: 'responder o orçamento', date: null, time: null, priority: 'medium' },
    { title: 'pagar a luz', date: null, time: null, priority: 'medium' },
    { title: 'ligar para o dentista', date: null, time: '15:00', priority: 'medium' },
  ]);

  const multiFromServer = await parseTasksWithTimeout(
    'responder o orçamento, pagar a luz, ligar para o dentista às 15h',
    async () => ({
      parser: 'llm',
      items: [
        { type: 'task', title: 'Responder o orçamento', date: '2026-12-11', time: null, priority: 'high' },
        { type: 'task', title: 'Ligar para o dentista', date: '2026-12-11', time: '15:00', priority: 'medium' },
      ],
    }),
    { timeoutMs: 50 },
  );
  assert.equal(multiFromServer.usedFallback, false);
  assert.deepEqual(multiFromServer.items, [
    { title: 'Responder o orçamento', date: '2026-12-11', time: null, priority: 'high' },
    { title: 'Ligar para o dentista', date: '2026-12-11', time: '15:00', priority: 'medium' },
  ]);
});

test('createPendingOnboardingItems não perde itens já criados em erro parcial e evita duplicar ao tentar de novo', async () => {
  const sent = [];
  let failOnce = true;
  const createFn = async (item) => {
    sent.push(item.key);
    if (item.key === 'b' && failOnce) {
      failOnce = false;
      throw Object.assign(new Error('Falha temporária'), { status: 500 });
    }
    if (item.key === 'c') {
      throw Object.assign(new Error('Duplicado'), { status: 409 });
    }
    return { id: item.key };
  };

  const items = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  const firstAttempt = await createPendingOnboardingItems(items, new Set(), createFn, (item) => item.key);
  assert.equal(firstAttempt.ok, false);
  assert.deepEqual([...firstAttempt.createdKeys], ['a']);
  assert.deepEqual(sent, ['a', 'b']);

  const retryAttempt = await createPendingOnboardingItems(items, firstAttempt.createdKeys, createFn, (item) => item.key);
  assert.equal(retryAttempt.ok, true);
  assert.deepEqual([...retryAttempt.createdKeys], ['a', 'b', 'c']);
  assert.deepEqual(sent, ['a', 'b', 'b', 'c']);
});

test('isStandaloneDisplay detecta PWA instalada via display-mode ou navigator.standalone', () => {
  assert.equal(isStandaloneDisplay(null), false);
  assert.equal(
    isStandaloneDisplay({ navigator: { standalone: true }, matchMedia: () => ({ matches: false }) }),
    true,
  );
  assert.equal(
    isStandaloneDisplay({ navigator: {}, matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }) }),
    true,
  );
  assert.equal(
    isStandaloneDisplay({ navigator: { standalone: false }, matchMedia: () => ({ matches: false }) }),
    false,
  );
});
