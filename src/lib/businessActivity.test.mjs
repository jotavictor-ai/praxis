import test from 'node:test';
import assert from 'node:assert/strict';
import { actorLabel } from './business.js';
import {
  ACTIVITY_PAGE_SIZE,
  ACTIVITY_NO_ACTOR,
  ACTIVITY_PROBE_STALE_MS,
  activityEntity,
  activityProbeActors,
  activityFilterOptions,
  activitySummary,
  activityWhen,
  activityWindow,
  maskMoneyText,
  mergeActivityPages,
  nextActivityCursor,
} from './businessActivity.js';

const at = (iso) => Date.parse(iso);
const item = (id, actor = 'ana', createdAt = '2026-12-02T15:00:00.000Z', extra = {}) => ({ id, actor, created_at: createdAt, kind: 'nota', summary: `Nota ${id}`, ...extra });

test('autor: a Atividade usa o mesmo rótulo da linha do tempo ("Jota"); ausente nunca fica sem sujeito', () => {
  const label = (actor) => actorLabel(actor, ACTIVITY_NO_ACTOR);
  assert.equal(label('ana'), 'A.N.A.');
  assert.equal(label('alfred'), 'Alfred');
  assert.equal(label('midas'), 'Midas');
  assert.equal(label('argos'), 'Argos');
  assert.equal(label('seneca'), 'Sêneca');
  assert.equal(label('athena'), 'Athena');
  assert.equal(label('joao'), 'Jota');
  assert.equal(label(null), 'Alguém');
  assert.equal(label(''), 'Alguém');
  assert.equal(label('hermes'), 'hermes');
});

test('quando: hoje com a hora falada, ontem e data curta, no fuso de Fortaleza com relógio injetado', () => {
  // 02/12/2026 às 18h em Fortaleza (21h UTC).
  const now = at('2026-12-02T21:00:00.000Z');
  assert.equal(activityWhen('2026-12-02T17:00:00.000Z', now), 'hoje às 14h');
  assert.equal(activityWhen('2026-12-02T12:05:00.000Z', now), 'hoje às 9h05');
  assert.equal(activityWhen('2026-12-02T03:00:00.000Z', now), 'hoje às 0h');
  // 02h UTC do dia 2 ainda é 23h do dia 1 em Fortaleza: ontem, não hoje.
  assert.equal(activityWhen('2026-12-02T02:59:00.000Z', now), 'ontem');
  assert.equal(activityWhen('2026-12-01T10:00:00.000Z', now), 'ontem');
  assert.equal(activityWhen('2026-11-28T15:00:00.000Z', now), '28/11');
  assert.equal(activityWhen('2025-11-28T15:00:00.000Z', now), '28/11/25');
  // Relógio do aparelho atrasado: o instante "no futuro" do mesmo dia continua hoje.
  assert.equal(activityWhen('2026-12-02T22:30:00.000Z', now), 'hoje às 19h30');
  // Virada do dia em Fortaleza: 00h10 do dia 3 (03h10 UTC) vê as 23h50 do dia 2 como ontem.
  assert.equal(activityWhen('2026-12-03T02:50:00.000Z', at('2026-12-03T03:10:00.000Z')), 'ontem');
  assert.equal(activityWhen('nada', now), null);
  assert.equal(activityWhen(undefined, now), null);
  assert.equal(activityWhen('2026-12-02T17:00:00.000Z', NaN), null);
});

test('resumo: troca de estágio automática ganha os rótulos; nota e dinheiro seguem a linha do tempo', () => {
  assert.deepEqual(activitySummary({ kind: 'estagio', summary: 'De negociacao para implantacao' }), { label: 'Estágio', text: 'Negociação → Implantação' });
  assert.deepEqual(activitySummary({ kind: 'estagio', summary: 'Cliente topou o piloto' }), { label: 'Estágio', text: 'Cliente topou o piloto' });
  // Código que não é estágio não vira rótulo inventado.
  assert.deepEqual(activitySummary({ kind: 'estagio', summary: 'De ontem para hoje' }), { label: 'Estágio', text: 'De ontem para hoje' });
  assert.deepEqual(activitySummary({ kind: 'dinheiro', summary: 'Dinheiro alterado por alfred: mensalidade' }), { label: 'Dinheiro', text: 'Dinheiro alterado por Alfred: mensalidade' });
  assert.deepEqual(activitySummary({ kind: 'nota', summary: '  Pediu retorno  ' }), { label: 'Nota', text: 'Pediu retorno' });
  assert.deepEqual(activitySummary({ kind: 'nota', summary: '' }), { label: 'Nota', text: 'Sem resumo' });
});

test('valores ocultos: reais escritos no resumo livre viram a máscara', () => {
  assert.equal(maskMoneyText('Pagou R$ 1.500,00 e falta R$300', true), 'Pagou R$ ••••• e falta R$ •••••');
  assert.equal(maskMoneyText('Pagou R$ 1.500,00', false), 'Pagou R$ 1.500,00');
  assert.equal(maskMoneyText('Sem valor nenhum', true), 'Sem valor nenhum');
  assert.equal(maskMoneyText(null, true), '');
  assert.deepEqual(activitySummary({ kind: 'dinheiro', summary: 'Recebeu R$ 900,50 da entrada' }, true), { label: 'Dinheiro', text: 'Recebeu R$ ••••• da entrada' });
  assert.deepEqual(activitySummary({ kind: 'dinheiro', summary: 'Recebeu R$ 900,50 da entrada' }), { label: 'Dinheiro', text: 'Recebeu R$ 900,50 da entrada' });
});

test('filtro: "Todos" e só os autores da lista carregada, na ordem da tela', () => {
  const items = [item('1', 'midas'), item('2', 'joao'), item('3', 'ana'), item('4', 'midas'), item('5', 'alfred')];
  assert.deepEqual(activityFilterOptions(items), [
    { actor: null, label: 'Todos' },
    { actor: 'ana', label: 'A.N.A.' },
    { actor: 'alfred', label: 'Alfred' },
    { actor: 'midas', label: 'Midas' },
    { actor: 'joao', label: 'Jota' },
  ]);
  // Um autor só: filtro não tem o que separar.
  assert.deepEqual(activityFilterOptions([item('1', 'ana'), item('2', 'ana')]), []);
  assert.deepEqual(activityFilterOptions([]), []);
  // Autor escolhido fica no filtro mesmo fora da lista; desconhecido vai no fim.
  assert.deepEqual(activityFilterOptions([item('1', 'ana')], 'athena').map((o) => o.actor), [null, 'ana', 'athena']);
  assert.deepEqual(activityFilterOptions([item('1', 'zeus'), item('2', 'ana')]).map((o) => o.label), ['Todos', 'A.N.A.', 'zeus']);
});

test('sondagem: autor com pelo menos uma gravação entra; vazio, falha ou ainda sem resposta não', () => {
  assert.deepEqual(activityProbeActors([
    { actor: 'ana', data: [item('1', 'ana')] },
    { actor: 'alfred', data: [] },
    { actor: 'midas', data: undefined },
    { actor: 'argos', data: [item('2', 'argos')], isError: true },
    { actor: 'joao', data: [item('3', 'joao')] },
    null,
    { data: [item('4', 'seneca')] },
  ]), ['ana', 'joao']);
  assert.deepEqual(activityProbeActors(undefined), []);
  assert.ok(ACTIVITY_PROBE_STALE_MS >= 2 * 60_000 && ACTIVITY_PROBE_STALE_MS <= 10 * 60_000, 'cache de alguns minutos');
});

test('chips com a sondagem: autor que só tem gravação além da página carregada ganha chip; sem gravação, não', () => {
  const loaded = [item('1', 'ana'), item('2', 'midas')];
  // Athena só aparece na segunda página: a sondagem traz o chip dela, na ordem fixa.
  assert.deepEqual(activityFilterOptions(loaded, null, ['athena', 'ana']).map((o) => o.label), ['Todos', 'A.N.A.', 'Midas', 'Athena']);
  // Um autor só na lista carregada, mas a sondagem achou outro: o filtro aparece.
  assert.deepEqual(activityFilterOptions([item('1', 'ana')], null, ['ana', 'joao']).map((o) => o.label), ['Todos', 'A.N.A.', 'Jota']);
  // Sondagem que falhou (lista vazia): vale só a lista carregada, como antes.
  assert.deepEqual(activityFilterOptions(loaded, null, []), activityFilterOptions(loaded));
  // Sondagem vazia não inventa chip: um autor só continua sem filtro.
  assert.deepEqual(activityFilterOptions([item('1', 'ana')], null, ['ana']), []);
});

test('páginas: junta na ordem de chegada sem repetir item, mesmo com página repetida ou sobreposta', () => {
  const p1 = [item('a'), item('b'), item('c')];
  const p2 = [item('c'), item('d')];
  assert.deepEqual(mergeActivityPages([p1, p2]).map((x) => x.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(mergeActivityPages([p1, p1]).map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(mergeActivityPages([p1, null, [null, { summary: 'sem id' }], p2]).map((x) => x.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(mergeActivityPages(undefined), []);
});

test('cursor: página cheia (ou maior, com o grupo do mesmo instante) segue; menor ou vazia encerra', () => {
  const full = Array.from({ length: ACTIVITY_PAGE_SIZE }, (_, i) => item(String(i), 'ana', `2026-12-02T15:00:${String(59 - i).padStart(2, '0')}.000Z`));
  assert.equal(nextActivityCursor(full), '2026-12-02T15:00:50.000Z');
  const withGroup = [...full, item('x', 'midas', '2026-12-02T15:00:50.000Z')];
  assert.equal(nextActivityCursor(withGroup), '2026-12-02T15:00:50.000Z');
  assert.equal(nextActivityCursor(full.slice(0, 9)), undefined);
  assert.equal(nextActivityCursor([]), undefined);
  assert.equal(nextActivityCursor(null), undefined);
  assert.equal(nextActivityCursor([{ id: '1' }], 1), undefined);
});

test('janela: mostra de 10 em 10, usa o que já chegou antes de pedir a página seguinte', () => {
  const items = Array.from({ length: 25 }, (_, i) => item(String(i)));
  // Primeira página veio com 25 (lote no mesmo instante): mostra 10, ainda há o que mostrar sem pedir nada.
  let view = activityWindow(items, 10, true);
  assert.equal(view.rows.length, 10);
  assert.equal(view.canShowMore, true);
  assert.equal(view.needsFetch, false);
  view = activityWindow(items, 20, true);
  assert.equal(view.rows.length, 20);
  assert.equal(view.needsFetch, true);
  // Acabou o que chegou e a API não tem mais: "Ver mais" some.
  view = activityWindow(items, 30, false);
  assert.equal(view.rows.length, 25);
  assert.equal(view.canShowMore, false);
  assert.equal(view.needsFetch, false);
  view = activityWindow(items.slice(0, 7), 10, false);
  assert.deepEqual([view.rows.length, view.canShowMore], [7, false]);
  view = activityWindow(items.slice(0, 10), 10, true);
  assert.deepEqual([view.canShowMore, view.needsFetch], [true, true]);
  assert.deepEqual(activityWindow(null, 10, false), { rows: [], canShowMore: false, needsFetch: false });
});

test('registro da linha: negócio ou cliente tocável; apagado sem toque', () => {
  assert.deepEqual(activityEntity({ entity: { type: 'deal', id: 'd1', title: 'Cardápio', client: { name: 'Padaria' } } }), { kind: 'deal', id: 'd1', title: 'Cardápio', clientName: 'Padaria' });
  assert.deepEqual(activityEntity({ entity: { type: 'deal', id: 'd2', title: 'Praxis', client: null } }), { kind: 'deal', id: 'd2', title: 'Praxis', clientName: null });
  assert.deepEqual(activityEntity({ entity: { type: 'client', id: 'c1', title: 'Padaria', client: { name: 'Padaria' } } }), { kind: 'client', id: 'c1', title: 'Padaria', clientName: null });
  assert.deepEqual(activityEntity({ entity: null }), { kind: null, id: null, title: 'Registro removido', clientName: null });
  assert.deepEqual(activityEntity({ entity: { type: 'deal', id: 'd3', title: '  ' } }).title, 'Negócio');
});
