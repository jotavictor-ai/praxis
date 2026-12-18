import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSINESS_TABS,
  resolveBusinessTab,
  STAGES,
  STAGE_LABELS,
  TYPE_LABELS,
  CATEGORY_LABELS,
  OPPORTUNITY_STAGES,
  PORTFOLIO_STAGES,
  ARCHIVE_STAGES,
  stageGroup,
  stageLabel,
  typeLabel,
  categoryLabel,
  clientStatusLabel,
  isFollowupOverdue,
  parseReaisToCents,
  centsToInput,
  formatCents,
  MONEY_MASK,
  parseWholeNumber,
  hasMoney,
  needsMoneyConfirmation,
  businessErrorMessage,
  businessErrorCode,
  isRevisionConflict,
  describeEvent,
  actorLabel,
  formatDueDate,
  opportunityColumns,
  countKnownDeals,
  isBusinessEmpty,
  groupArchive,
  clientsOutsidePortfolio,
  changedFields,
} from './business.js';

const apiError = (status, error, message, kind) => Object.assign(new Error(error), { status, kind, body: { error, message } });

test('abas: sete na ordem da tela (Resumo primeiro) e ?aba= desconhecido cai na visão geral', () => {
  assert.deepEqual(BUSINESS_TABS.map((t) => t.id), ['resumo', 'visao', 'portfolio', 'oportunidades', 'dinheiro', 'infra', 'quadro']);
  assert.deepEqual(BUSINESS_TABS.map((t) => t.label), ['Resumo', 'Visão geral', 'Portfólio', 'Oportunidades', 'Dinheiro', 'Infra', 'Quadro']);
  assert.equal(resolveBusinessTab('resumo'), 'resumo');
  assert.equal(resolveBusinessTab('portfolio'), 'portfolio');
  assert.equal(resolveBusinessTab('OPORTUNIDADES'), 'oportunidades');
  assert.equal(resolveBusinessTab(' infra '), 'infra');
  assert.equal(resolveBusinessTab('dinheiro'), 'dinheiro');
  assert.equal(resolveBusinessTab('quadro'), 'quadro');
  assert.equal(resolveBusinessTab(null), 'visao');
  assert.equal(resolveBusinessTab(''), 'visao');
  assert.equal(resolveBusinessTab('pipeline'), 'visao');
  assert.equal(resolveBusinessTab('visao'), 'visao');
});

test('rótulos de estágio, tipo e categoria em português, sem código da API', () => {
  assert.deepEqual(STAGES.map((s) => STAGE_LABELS[s]), [
    'Potencial', 'Prospecção', 'Negociação', 'Piloto', 'Implantação', 'Operação', 'Pausado', 'Encerrado', 'Perdido',
  ]);
  assert.deepEqual(Object.values(TYPE_LABELS), ['Projeto', 'Serviço recorrente', 'Produto próprio']);
  assert.deepEqual(Object.values(CATEGORY_LABELS), ['Agente de IA', 'Site', 'Software', 'Cartão digital', 'Conteúdo', 'Outro']);
  assert.equal(stageLabel('implantacao'), 'Implantação');
  assert.equal(stageLabel('xyz'), 'Sem estágio');
  assert.equal(typeLabel('servico_recorrente'), 'Serviço recorrente');
  assert.equal(categoryLabel('agente_ia'), 'Agente de IA');
  assert.equal(categoryLabel('???'), 'Outro');
  assert.equal(clientStatusLabel('prospect'), 'Em conversa');
  assert.equal(clientStatusLabel('ativo'), 'Ativo');
});

test('grupos de estágio: oportunidade, portfólio e arquivo cobrem todos sem sobra', () => {
  assert.deepEqual(OPPORTUNITY_STAGES, ['potencial', 'prospeccao', 'negociacao']);
  assert.deepEqual(PORTFOLIO_STAGES, ['piloto', 'implantacao', 'operacao', 'pausado']);
  assert.deepEqual(ARCHIVE_STAGES, ['encerrado', 'perdido']);
  assert.deepEqual([...OPPORTUNITY_STAGES, ...PORTFOLIO_STAGES, ...ARCHIVE_STAGES], [...STAGES]);
  assert.equal(stageGroup('negociacao'), 'oportunidade');
  assert.equal(stageGroup('pausado'), 'portfolio');
  assert.equal(stageGroup('perdido'), 'arquivo');
  assert.equal(stageGroup('outro'), null);
});

test('retorno vencido: só em estágio comercial, com data, antes de hoje (data injetada)', () => {
  const today = '2026-12-02';
  assert.equal(isFollowupOverdue({ stage: 'negociacao', next_step_due: '2026-12-01' }, today), true);
  assert.equal(isFollowupOverdue({ stage: 'potencial', next_step_due: '2025-01-01' }, today), true);
  assert.equal(isFollowupOverdue({ stage: 'negociacao', next_step_due: '2026-12-02' }, today), false, 'hoje não é vencido');
  assert.equal(isFollowupOverdue({ stage: 'negociacao', next_step_due: '2026-12-03' }, today), false);
  assert.equal(isFollowupOverdue({ stage: 'negociacao', next_step_due: null }, today), false);
  assert.equal(isFollowupOverdue({ stage: 'implantacao', next_step_due: '2026-11-01' }, today), false, 'fora do comercial não cobra');
  assert.equal(isFollowupOverdue({ stage: 'perdido', next_step_due: '2026-11-01' }, today), false);
  assert.equal(isFollowupOverdue({ stage: 'negociacao', next_step_due: '2026-11-01' }, ''), false);
  assert.equal(isFollowupOverdue(null, today), false);
});

test('reais digitados viram centavos inteiros; vazio é null; inválido é recusado, nunca zero', () => {
  assert.deepEqual(parseReaisToCents('1500'), { ok: true, cents: 150000 });
  assert.deepEqual(parseReaisToCents('1.500,00'), { ok: true, cents: 150000 });
  assert.deepEqual(parseReaisToCents('1500,5'), { ok: true, cents: 150050 });
  assert.deepEqual(parseReaisToCents('0'), { ok: true, cents: 0 });
  assert.deepEqual(parseReaisToCents(''), { ok: true, cents: null });
  assert.deepEqual(parseReaisToCents(' '), { ok: true, cents: null });
  assert.deepEqual(parseReaisToCents('abc'), { ok: false });
  assert.deepEqual(parseReaisToCents('-10'), { ok: false });
  assert.deepEqual(parseReaisToCents('12,345'), { ok: false });
  // extras: prefixo R$, milhar sem centavos, ponto como decimal é ambíguo e é recusado
  assert.deepEqual(parseReaisToCents('R$ 2.000'), { ok: true, cents: 200000 });
  assert.deepEqual(parseReaisToCents('1.234.567,89'), { ok: true, cents: 123456789 });
  assert.deepEqual(parseReaisToCents('0,07'), { ok: true, cents: 7 });
  assert.deepEqual(parseReaisToCents('12.50'), { ok: false });
  assert.deepEqual(parseReaisToCents('1,2,3'), { ok: false });
  assert.deepEqual(parseReaisToCents('99999999999999999999'), { ok: false });
  assert.deepEqual(parseReaisToCents(null), { ok: true, cents: null });
});

test('o resultado é sempre inteiro: sem erro de ponto flutuante', () => {
  for (const text of ['0,10', '0,20', '0,30', '19,99', '1.000,01', '4,35']) {
    const { cents } = parseReaisToCents(text);
    assert.ok(Number.isInteger(cents), text);
  }
  assert.equal(parseReaisToCents('4,35').cents, 435);
  assert.equal(parseReaisToCents('19,99').cents, 1999);
});

test('centavos viram texto: campo, valor e máscara de ocultar valores', () => {
  assert.equal(centsToInput(150000), '1.500,00');
  assert.equal(centsToInput(150050), '1.500,50');
  assert.equal(centsToInput(7), '0,07');
  assert.equal(centsToInput(0), '0,00');
  assert.equal(centsToInput(null), '');
  assert.equal(centsToInput(123456789), '1.234.567,89');
  assert.equal(formatCents(150000), 'R$ 1.500,00');
  assert.equal(formatCents(0), 'R$ 0,00', 'zero gravado é zero de verdade');
  assert.equal(formatCents(null), null, 'sem dado não vira R$ 0');
  assert.equal(formatCents(undefined), null);
  assert.equal(formatCents(150000, true), MONEY_MASK);
  assert.equal(formatCents(null, true), null);
  for (const cents of [0, 1, 99, 100, 150050, 123456789]) {
    assert.equal(parseReaisToCents(centsToInput(cents)).cents, cents, `ida e volta ${cents}`);
  }
});

test('meses: inteiro ou vazio', () => {
  assert.deepEqual(parseWholeNumber('12'), { ok: true, value: 12 });
  assert.deepEqual(parseWholeNumber(''), { ok: true, value: null });
  assert.deepEqual(parseWholeNumber('1,5'), { ok: false });
  assert.deepEqual(parseWholeNumber('-1'), { ok: false });
});

test('selo "a confirmar" só quando há valor e não foi confirmado', () => {
  assert.equal(hasMoney({ est_value_cents: null, monthly_cents: null }), false);
  assert.equal(hasMoney({ monthly_cents: 0 }), true);
  assert.equal(needsMoneyConfirmation({ monthly_cents: 50000, money_confirmed: 0 }), true);
  assert.equal(needsMoneyConfirmation({ monthly_cents: 50000, money_confirmed: 1 }), false);
  assert.equal(needsMoneyConfirmation({ money_confirmed: 0 }), false);
});

test('códigos de erro viram frase de tela sem nome de campo', () => {
  const conflict = apiError(409, 'REVISION_CHANGED', 'O registro mudou desde a sua leitura: recarregue antes de gravar');
  assert.equal(businessErrorCode(conflict), 'REVISION_CHANGED');
  assert.equal(isRevisionConflict(conflict), true);
  assert.match(businessErrorMessage(conflict), /^Este registro mudou em outro lugar/);
  assert.equal(businessErrorMessage(apiError(400, 'lost_reason_required', 'Negócio perdido precisa do motivo (lost_reason)')), 'Diga o motivo antes de marcar como Perdido.');
  assert.equal(businessErrorMessage(apiError(400, 'client_not_found', 'client_id precisa ser…')), 'Escolha um cliente da lista.');
  assert.equal(businessErrorMessage(apiError(400, 'frente_not_found', 'Frente não encontrada: x')), 'Essa frente não existe mais. Escolha outra ou deixe sem frente.');
  assert.equal(businessErrorMessage(apiError(400, 'same_stage', 'O negócio já está em negociacao')), 'O negócio já está nesse estágio.');
  assert.equal(businessErrorMessage(apiError(400, 'empty_patch', 'Nada para alterar')), 'Nada mudou para salvar.');
  assert.equal(businessErrorMessage(apiError(400, 'stage_not_patchable', 'O estágio muda pela rota POST /deals/:id/stage')), 'O estágio muda pelo seletor de estágio.');
  assert.equal(businessErrorMessage(apiError(409, 'SLUG_TAKEN', 'Já existe um registro com o slug x')), 'Já existe um registro com esse nome. Use um nome um pouco diferente.');
  // 500 da API cita o nome interno do projeto: a tela usa a frase própria
  const internal = apiError(500, 'internal_error', 'Erro interno no Mission Control: nada foi gravado', 'server');
  assert.equal(businessErrorMessage(internal), 'O servidor falhou e nada foi gravado. Tente de novo.');
  // código desconhecido: a mensagem da API só passa se não tiver termo técnico
  assert.equal(businessErrorMessage(apiError(400, 'novo_codigo', 'Frase limpa para a pessoa')), 'Frase limpa para a pessoa');
  assert.equal(businessErrorMessage(apiError(400, 'novo_codigo', 'next_step_due precisa ser data')), 'Não deu para salvar. Tente de novo.');
  // sem resposta do servidor: a causa decide
  assert.match(businessErrorMessage({ kind: 'offline' }), /^Sem conexão/);
  assert.match(businessErrorMessage({ kind: 'network' }), /^A conexão caiu/);
  assert.equal(businessErrorMessage({}, 'Outra frase.'), 'Outra frase.');
});

test('linha do tempo: troca de estágio sai com rótulos e o autor pelo nome', () => {
  const auto = describeEvent({ kind: 'estagio', summary: 'De negociacao para implantacao', payload_json: '{"from":"negociacao","to":"implantacao"}' });
  assert.deepEqual(auto, { label: 'Estágio', text: 'Negociação → Implantação', detail: null });
  const withNote = describeEvent({ kind: 'estagio', summary: 'Fechou na reunião', payload_json: '{"from":"negociacao","to":"implantacao"}' });
  assert.deepEqual(withNote, { label: 'Estágio', text: 'Fechou na reunião', detail: 'Negociação → Implantação' });
  assert.deepEqual(describeEvent({ kind: 'nota', summary: 'Ligar na sexta' }), { label: 'Nota', text: 'Ligar na sexta', detail: null });
  assert.equal(describeEvent({ kind: 'dinheiro', summary: 'Dinheiro alterado por joao: mensalidade' }).text, 'Dinheiro alterado por Jota: mensalidade');
  assert.equal(describeEvent({ kind: 'estagio', summary: 'x', payload_json: 'quebrado' }).text, 'x');
});

test('autor: o dono (sessão, joao) é "Jota" em toda a área; agentes pelo nome; ausente usa o reserva', () => {
  assert.equal(actorLabel('joao'), 'Jota');
  assert.deepEqual(['ana', 'alfred', 'midas', 'argos', 'seneca', 'athena'].map((actor) => actorLabel(actor)),
    ['A.N.A.', 'Alfred', 'Midas', 'Argos', 'Sêneca', 'Athena']);
  assert.equal(actorLabel('hermes'), 'hermes');
  assert.equal(actorLabel(null), '');
  assert.equal(actorLabel('', 'Alguém'), 'Alguém');
  assert.equal(actorLabel(undefined, 'Alguém'), 'Alguém');
  assert.equal(actorLabel('joao', 'Alguém'), 'Jota');
});

test('data de retorno curta, com ano só quando muda', () => {
  assert.equal(formatDueDate('2026-12-05', '2026-12-02'), '05/12');
  assert.equal(formatDueDate('2027-01-05', '2026-12-02'), '05/01/27');
  assert.equal(formatDueDate(null), '');
});

const overview = {
  portfolio: {
    clients: [{ client: { id: 'c1', name: 'Rede Vidal' }, deals: [{ id: 'd1', title: 'Rise', stage: 'piloto' }] }],
    own: [{ id: 'd2', title: 'Praxis', stage: 'operacao' }],
  },
  opportunities: {
    potencial: [{ id: 'o1', title: 'B', next_step_due: null }],
    prospeccao: [],
    negociacao: [
      { id: 'o2', title: 'Z', next_step_due: '2026-12-20', followup_overdue: false },
      { id: 'o3', title: 'A', next_step_due: '2026-11-20', followup_overdue: true },
    ],
  },
  counts: { archived: 2 },
};

test('oportunidades em três colunas, retorno vencido primeiro', () => {
  const columns = opportunityColumns(overview);
  assert.deepEqual(columns.map((c) => c.label), ['Potencial', 'Prospecção', 'Negociação']);
  assert.deepEqual(columns[2].items.map((i) => i.id), ['o3', 'o2']);
  assert.deepEqual(opportunityColumns(null).map((c) => c.items.length), [0, 0, 0]);
});

test('vazio da página só com leitura concluída, sem cliente e sem negócio', () => {
  assert.equal(countKnownDeals(overview), 1 + 1 + 3 + 2);
  const empty = { portfolio: { clients: [], own: [] }, opportunities: { potencial: [], prospeccao: [], negociacao: [] }, counts: { archived: 0 } };
  assert.equal(isBusinessEmpty(empty, []), true);
  assert.equal(isBusinessEmpty(empty, [{ id: 'c1' }]), false);
  assert.equal(isBusinessEmpty({ ...empty, counts: { archived: 1 } }, []), false);
  assert.equal(isBusinessEmpty(undefined, []), false, 'ainda lendo não é vazio');
  assert.equal(isBusinessEmpty(empty, undefined), false);
});

test('arquivo agrupado por cliente e produtos próprios à parte', () => {
  const deals = [
    { id: '1', title: 'Site', stage: 'perdido', type: 'projeto', client_id: 'c2' },
    { id: '2', title: 'App', stage: 'encerrado', type: 'projeto', client_id: 'c1' },
    { id: '3', title: 'Velho', stage: 'encerrado', type: 'produto_proprio', client_id: null },
    { id: '4', title: 'Ativo', stage: 'operacao', type: 'projeto', client_id: 'c1' },
  ];
  const clients = [{ id: 'c1', name: 'Bravo' }, { id: 'c2', name: 'Alfa' }];
  const archive = groupArchive(deals, clients);
  assert.deepEqual(archive.clients.map((g) => g.client.name), ['Alfa', 'Bravo']);
  assert.deepEqual(archive.clients[1].deals.map((d) => d.id), ['2']);
  assert.deepEqual(archive.own.map((d) => d.id), ['3']);
});

test('clientes fora do portfólio continuam alcançáveis', () => {
  const list = clientsOutsidePortfolio([{ id: 'c1', name: 'Rede Vidal' }, { id: 'c9', name: 'CDL' }], overview);
  assert.deepEqual(list.map((c) => c.id), ['c9']);
});

test('edição manda só o que mudou desde que o formulário abriu', () => {
  const snapshot = { title: 'A', scope_summary: null, est_value_cents: 100 };
  assert.deepEqual(changedFields(snapshot, { title: 'A', scope_summary: '', est_value_cents: 100 }), { scope_summary: '' });
  assert.deepEqual(changedFields(snapshot, { title: 'B', scope_summary: null, est_value_cents: null }), { title: 'B', est_value_cents: null });
  assert.deepEqual(changedFields(snapshot, { title: 'A' }), {});
});
