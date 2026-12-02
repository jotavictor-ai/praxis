/**
 * Tabelas do dinheiro do negócio (Mission Control, fase 3A): uma definição vale para os dois motores e
 * para o esquema criado na subida (`lib/businessMoneySchema.js`). Mesmo desenho das tabelas da fase 1
 * (`businessTables.js`): `columns` na ordem da tabela, `notNull`, `order`, `filters` e `unique`.
 *
 * Dinheiro em CENTAVOS INTEIROS (`amount_cents`, INTEGER). Sem dado é NULL, nunca zero.
 *
 * Rateio: o par custo e negócio aparece uma vez só. O id do rateio É o par (`allocationId`), então a
 * chave primária garante o único nos dois motores (no SQLite há também o UNIQUE(cost_id, deal_id)).
 *
 * Firestore: tabela T -> users/{uid}/<camelCase(T)>/{documentId(id)}.
 */
import { StorageError } from '../contract.js';
import { businessPatch } from './businessTables.js';

const text = (name) => [name, 'TEXT'], int = (name) => [name, 'INTEGER'];

export const BUSINESS_MONEY_TABLES = Object.freeze({
  bizReceivables: Object.freeze({
    table: 'biz_receivables',
    columns: [text('id'), text('deal_id'), text('kind'), text('description'), int('amount_cents'), text('due_on'), text('status'),
      text('received_on'), text('method'), text('external_ref'), text('source'), text('created_at'), text('updated_at')],
    money: [], notNull: ['id', 'deal_id', 'kind', 'amount_cents', 'due_on', 'status', 'source', 'created_at', 'updated_at'],
    order: [{ col: 'due_on' }, { col: 'created_at' }],
    filters: ['deal_id', 'status'],
    unique: [{ column: 'external_ref' }],
  }),
  bizCosts: Object.freeze({
    table: 'biz_costs',
    columns: [text('id'), text('key'), text('name'), int('amount_cents'), text('cadence'), text('incurred_on'), text('category'),
      text('paid_by'), int('active'), text('note'), text('source'), text('created_at'), text('updated_at')],
    money: [], notNull: ['id', 'key', 'name', 'cadence', 'category', 'active', 'source', 'created_at', 'updated_at'],
    order: [{ col: 'name' }, { col: 'key' }],
    filters: [],
    unique: [{ column: 'key' }],
  }),
  bizCostAllocations: Object.freeze({
    table: 'biz_cost_allocations',
    columns: [text('id'), text('cost_id'), text('deal_id'), int('share_bps'), text('created_at')],
    money: [], notNull: ['id', 'cost_id', 'deal_id', 'share_bps', 'created_at'],
    // Sem empate pela inserção: no SQLite o índice único (cost_id, deal_id) muda a ordem de varredura.
    order: [{ col: 'created_at' }, { col: 'share_bps', desc: true }, { col: 'id' }],
    filters: ['cost_id', 'deal_id'],
    // Único composto: garantido pelo id (= par). Fica aqui para o esquema e o manifesto.
    uniquePairs: [['cost_id', 'deal_id']],
  }),
});

const PAIR_SEPARATOR = ':';

/** Id do rateio = `<cost_id>:<deal_id>`; nenhuma das partes pode ter o separador. */
export function allocationId(costId, dealId) {
  if (typeof costId !== 'string' || typeof dealId !== 'string' || !costId || !dealId
      || costId.includes(PAIR_SEPARATOR) || dealId.includes(PAIR_SEPARATOR)) throw new StorageError('invalid_allocation_id');
  return `${costId}${PAIR_SEPARATOR}${dealId}`;
}

/** Linha de rateio: o id precisa ser o par (é ele que impede o par repetido no Firestore). */
export function checkAllocationRow(row) {
  if (row.id !== allocationId(row.cost_id, row.deal_id)) throw new StorageError('invalid_allocation_id');
  return row;
}

/** Rateio só muda a fração; o par (e o id) não mudam. */
export function allocationPatch(def, fields) {
  const patch = businessPatch(def, fields);
  for (const key of Object.keys(patch)) if (key !== 'share_bps') throw new StorageError('immutable_allocation_pair');
  return patch;
}

/**
 * Alteração da parcela, inclusive do `external_ref` (único). Quem troca o `external_ref` informa o valor
 * gravado antes (`previous`, texto ou null): o Firestore apaga o documento-sentinela antigo e cria o
 * novo no mesmo commit, sem ler depois de escrever.
 */
export function receivablePatch(def, fields, previous) {
  const unique = Object.hasOwn(fields ?? {}, 'external_ref');
  const { external_ref: ref, ...rest } = fields ?? {};
  if (unique) {
    if (previous === undefined) throw new StorageError('previous_unique_required');
    if (previous !== null && (typeof previous !== 'string' || previous === '')) throw new StorageError('invalid_business_value');
    if (ref !== null && (typeof ref !== 'string' || ref === '' || Buffer.byteLength(ref) > 1400)) throw new StorageError('invalid_business_value');
  }
  const patch = Object.keys(rest).length || !unique ? businessPatch(def, rest) : {};
  return [unique ? { ...patch, external_ref: ref } : patch, unique ? previous : undefined];
}
