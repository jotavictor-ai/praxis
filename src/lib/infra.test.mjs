import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INFRA_STATES,
  STATE_LABELS,
  KIND_LABELS,
  stateLabel,
  kindLabel,
  countItems,
  ageText,
  readLabel,
  freshness,
  readingStamp,
  joinPt,
  impactSegments,
  impactText,
  dependentsText,
  indexMonitors,
  parentName,
  whereText,
  sortGroupMonitors,
  worstState,
  linkableDeals,
  sameDealSet,
  infraErrorMessage,
} from './infra.js';

// Relógio injetado: 02/12/2026, 15:00 em Fortaleza (18:00 UTC).
const NOW = Date.parse('2026-12-02T18:00:00.000Z');
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();

test('rótulos de estado e tipo em português, nunca o código da API', () => {
  assert.deepEqual(INFRA_STATES, ['ok', 'atencao', 'falha', 'sem_leitura']);
  assert.deepEqual(
    INFRA_STATES.map(stateLabel),
    ['Tudo certo', 'Atenção', 'Falha', 'Sem leitura'],
  );
  assert.equal(stateLabel('qualquer'), 'Sem leitura', 'estado desconhecido nunca vira verde');
  assert.equal(stateLabel(undefined), 'Sem leitura');
  assert.deepEqual(
    ['servidor', 'agente', 'site', 'banco', 'automacao', 'backup'].map(kindLabel),
    ['Servidores', 'Agentes', 'Sites', 'Bancos de dados', 'Automações', 'Backups'],
  );
  assert.equal(kindLabel('outro'), 'Outros');
  for (const label of [...Object.values(STATE_LABELS), ...Object.values(KIND_LABELS)]) {
    assert.doesNotMatch(label, /_/, `${label} sem código cru`);
  }
});

test('faixa de contagem na ordem da tela, destaque só acima de zero', () => {
  const items = countItems({ ok: 3, atencao: 0, falha: 1, sem_leitura: 2 });
  assert.deepEqual(items.map((i) => i.label), ['Tudo certo', 'Atenção', 'Falha', 'Sem leitura']);
  assert.deepEqual(items.map((i) => i.value), [3, 0, 1, 2]);
  assert.deepEqual(items.map((i) => i.highlight), [true, false, true, true]);
  // contagem ausente ou estranha conta zero, sem destaque
  assert.deepEqual(countItems(undefined).map((i) => [i.value, i.highlight]), [[0, false], [0, false], [0, false], [0, false]]);
  assert.equal(countItems({ ok: -1 })[0].value, 0);
  assert.equal(countItems({ ok: '2' })[0].value, 0);
});

test('idade da leitura em linguagem comum, com relógio injetado', () => {
  assert.equal(ageText(ago(0), NOW), 'agora');
  assert.equal(ageText(new Date(NOW - 59_000).toISOString(), NOW), 'agora');
  assert.equal(ageText(ago(1), NOW), 'há 1 min');
  assert.equal(ageText(ago(12), NOW), 'há 12 min');
  assert.equal(ageText(ago(59), NOW), 'há 59 min');
  assert.equal(ageText(ago(60), NOW), 'há 1 h');
  assert.equal(ageText(ago(3 * 60 + 59), NOW), 'há 3 h');
  assert.equal(ageText(ago(23 * 60 + 59), NOW), 'há 23 h');
  assert.equal(ageText(ago(24 * 60), NOW), 'há 1 dia');
  assert.equal(ageText(ago(2 * 24 * 60 + 5), NOW), 'há 2 dias');
  // relógio do aparelho atrás do Argos: não inventa "há -3 min"
  assert.equal(ageText(new Date(NOW + 3 * 60_000).toISOString(), NOW), 'agora');
  assert.equal(ageText(null, NOW), null);
  assert.equal(ageText('ontem', NOW), null);
  assert.equal(readLabel(ago(12), NOW), 'lido há 12 min');
  assert.equal(readLabel(ago(0), NOW), 'lido agora');
  assert.equal(readLabel(null, NOW), null);
  // o mesmo checked_at envelhece com o relógio, sem nova consulta
  const at = ago(0);
  assert.equal(readLabel(at, NOW + 60_000), 'lido há 1 min');
  assert.equal(readLabel(at, NOW + 2 * 3600_000), 'lido há 2 h');
});

test('frescor: em dia, velha (neutra, com o que dizia) e sem leitura nenhuma', () => {
  assert.deepEqual(freshness({ state: 'ok', reported_status: 'ok', checked_at: ago(12), stale: false }, NOW), {
    kind: 'fresh',
    text: 'lido há 12 min',
  });
  assert.deepEqual(freshness({ state: 'falha', reported_status: 'falha', checked_at: ago(3), stale: false }, NOW), {
    kind: 'fresh',
    text: 'lido há 3 min',
  });
  const stale = freshness({ state: 'sem_leitura', reported_status: 'ok', checked_at: ago(180), stale: true }, NOW);
  assert.deepEqual(stale, { kind: 'stale', text: 'Última leitura há 3 h dizia: tudo certo' });
  assert.equal(
    freshness({ state: 'sem_leitura', reported_status: 'atencao', checked_at: ago(26 * 60), stale: true }, NOW).text,
    'Última leitura há 1 dia dizia: atenção',
  );
  assert.equal(
    freshness({ state: 'sem_leitura', reported_status: 'falha', checked_at: ago(90), stale: true }, NOW).text,
    'Última leitura há 1 h dizia: falha',
  );
  assert.deepEqual(freshness({ state: 'sem_leitura', reported_status: null, checked_at: null, stale: false }, NOW), {
    kind: 'never',
    text: 'Nenhuma leitura ainda',
  });
});

test('carimbo do histórico no fuso de Fortaleza', () => {
  assert.equal(readingStamp('2026-12-02T18:05:00.000Z'), '02/12, 15:05');
  assert.equal(readingStamp('2026-12-03T02:30:00.000Z'), '02/12, 23:30');
  assert.equal(readingStamp(null), '');
  assert.equal(readingStamp('nada'), '');
});

test('juntar em português corrido', () => {
  assert.equal(joinPt([]), '');
  assert.equal(joinPt(['Rise']), 'Rise');
  assert.equal(joinPt(['Rise', 'Cedelito']), 'Rise e Cedelito');
  assert.equal(joinPt(['A', 'B', 'C']), 'A, B e C');
  assert.equal(joinPt(['A', null, '', 'B']), 'A e B');
});

const deal = (id, title) => ({ id, slug: id, title });
const client = (id, name) => ({ id, slug: id, name });

test('frase de impacto: nenhum, um, dois e vários negócios e clientes, sem repetir', () => {
  assert.deepEqual(impactSegments(undefined), []);
  assert.equal(impactText({ monitors: [], deals: [], clients: [] }), null);

  // um negócio com um cliente
  const one = { deals: [deal('d1', 'Rise')], clients: [client('c1', 'Rede Vidal')] };
  assert.equal(impactText(one), 'Afeta: Rise · Rede Vidal');
  assert.deepEqual(impactSegments(one), [
    { type: 'text', text: 'Afeta: ' },
    { type: 'deal', deal: { id: 'd1', title: 'Rise' } },
    { type: 'text', text: ' · Rede Vidal' },
  ]);

  // produto próprio: negócio sem cliente
  assert.equal(impactText({ deals: [deal('d9', 'Praxis')], clients: [] }), 'Afeta: Praxis');

  // dois negócios do mesmo cliente
  assert.equal(
    impactText({ deals: [deal('d1', 'Rise'), deal('d2', 'Site CDL')], clients: [client('c1', 'Rede Vidal')] }),
    'Afeta: Rise e Site CDL · Rede Vidal',
  );

  // vários negócios e clientes, com corte
  const many = {
    deals: ['A', 'B', 'C', 'D', 'E'].map((t, i) => deal(`d${i}`, t)),
    clients: ['X', 'Y'].map((n, i) => client(`c${i}`, n)),
  };
  assert.equal(impactText(many), 'Afeta: A, B, C e mais 2 · X e Y');
  const segments = impactSegments(many);
  assert.equal(segments.filter((s) => s.type === 'deal').length, 3, 'só os mostrados são tocáveis');
  assert.equal(
    impactText({ deals: [deal('d1', 'A')], clients: ['K', 'L', 'M', 'N'].map((n, i) => client(`c${i}`, n)) }),
    'Afeta: A · K, L, M e mais 1',
  );
  assert.equal(impactText({ deals: ['A', 'B', 'C'].map((t, i) => deal(`d${i}`, t)), clients: [] }), 'Afeta: A, B e C');

  // sem repetir: mesmo negócio duas vezes, cliente com o nome de um negócio já citado
  assert.equal(
    impactText({
      deals: [deal('d1', 'Rise'), deal('d1', 'Rise'), deal('d2', 'rise ')],
      clients: [client('c1', 'Rise'), client('c2', 'Rede Vidal'), client('c2', 'Rede Vidal')],
    }),
    'Afeta: Rise · Rede Vidal',
  );
  // só cliente (não deveria vir assim da API, mas não quebra)
  assert.equal(impactText({ deals: [], clients: [client('c1', 'Rede Vidal')] }), 'Afeta: Rede Vidal');
});

test('dependentes do monitor: um, dois, vários e nenhum', () => {
  assert.equal(dependentsText([]), null);
  assert.equal(dependentsText(undefined), null);
  assert.equal(dependentsText([{ key: 'agente:rise', name: 'Agente Rise' }]), 'Roda aqui: Agente Rise');
  assert.equal(
    dependentsText([{ key: 'agente:rise', name: 'Agente Rise' }, { key: 'site:cdl', name: 'Site CDL' }]),
    'Rodam aqui: Agente Rise e Site CDL',
  );
  assert.equal(
    dependentsText(['A', 'B', 'C', 'D'].map((name) => ({ key: `agente:${name.toLowerCase()}`, name }))),
    'Rodam aqui: A, B, C e mais 1',
  );
});

test('nome do monitor pai a partir de parent_key', () => {
  const overview = {
    groups: [
      { kind: 'servidor', monitors: [{ key: 'servidor:hermes', name: 'VPS Hermes' }] },
      { kind: 'agente', monitors: [{ key: 'agente:rise', name: 'Agente Rise', parent_key: 'servidor:hermes' }] },
    ],
  };
  const byKey = indexMonitors(overview);
  assert.equal(byKey.size, 2);
  assert.equal(parentName('servidor:hermes', byKey), 'VPS Hermes');
  assert.equal(parentName('servidor:vps-marcio', byKey), 'vps marcio', 'pai fora da lista: nome lido da chave');
  assert.equal(parentName(null, byKey), null);
  assert.equal(parentName('', byKey), null);
  assert.equal(indexMonitors(undefined).size, 0);
});

test('onde roda: pai e host, sem repetir o mesmo nome', () => {
  assert.equal(whereText({ host_label: 'VPS Hermes' }, 'VPS Hermes'), 'roda em VPS Hermes');
  assert.equal(whereText({ host_label: 'porta 18556' }, 'VPS Hermes'), 'roda em VPS Hermes · porta 18556');
  assert.equal(whereText({ host_label: 'Hostinger' }, null), 'Hostinger');
  assert.equal(whereText({ host_label: null }, null), null);
  assert.equal(whereText({ host_label: '  ' }, null), null);
});

test('ordem dentro do grupo: falha, atenção, sem leitura, tudo certo; empate na ordem da API', () => {
  const api = [
    { key: 'a', state: 'ok' },
    { key: 'b', state: 'sem_leitura' },
    { key: 'c', state: 'falha' },
    { key: 'd', state: 'ok' },
    { key: 'e', state: 'atencao' },
    { key: 'f', state: 'falha' },
  ];
  assert.deepEqual(sortGroupMonitors(api).map((m) => m.key), ['c', 'f', 'e', 'b', 'a', 'd']);
  assert.deepEqual(api.map((m) => m.key), ['a', 'b', 'c', 'd', 'e', 'f'], 'não mexe na lista original');
  assert.deepEqual(sortGroupMonitors(undefined), []);
  assert.equal(worstState(api), 'falha');
  assert.equal(worstState([{ state: 'ok' }, { state: 'sem_leitura' }]), 'sem_leitura');
  assert.equal(worstState([]), null);
});

test('seletor de negócios: vivos mais os já ligados, por cliente e título', () => {
  const deals = [
    { id: 'd1', title: 'Site CDL', client_id: 'c2', stage: 'operacao' },
    { id: 'd2', title: 'Rise', client_id: 'c1', stage: 'operacao' },
    { id: 'd3', title: 'Praxis', client_id: null, stage: 'operacao' },
    { id: 'd4', title: 'Antigo', client_id: 'c1', stage: 'encerrado' },
    { id: 'd5', title: 'Perdido', client_id: 'c1', stage: 'perdido' },
    { id: 'd6', title: 'Cedelito', client_id: 'c1', stage: 'negociacao' },
  ];
  const clients = [client('c1', 'Rede Vidal'), client('c2', 'CDL Balsas')];
  const options = linkableDeals(deals, clients, ['d4']);
  assert.deepEqual(options.map((o) => o.label), [
    'Site CDL · CDL Balsas',
    'Antigo · Rede Vidal',
    'Cedelito · Rede Vidal',
    'Rise · Rede Vidal',
    'Praxis',
  ]);
  assert.equal(options.some((o) => o.id === 'd5'), false, 'arquivado e não ligado fica fora');
  assert.equal(sameDealSet(['a', 'b'], ['b', 'a']), true);
  assert.equal(sameDealSet(['a'], ['a', 'b']), false);
  assert.equal(sameDealSet([], undefined), true);
});

test('erro da infra vira frase de tela', () => {
  assert.match(infraErrorMessage({ body: { error: 'deal_not_found' } }), /não existe mais/);
  assert.match(infraErrorMessage({ kind: 'offline' }), /Sem conexão/);
  assert.equal(infraErrorMessage({ body: { error: 'x' } }), 'Não deu para salvar. Tente de novo.');
});
