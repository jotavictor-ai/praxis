/**
 * Tabelas do Mission Control (negócios): uma definição vale para os dois motores e para o esquema
 * criado na subida (`lib/businessSchema.js`). Mesmo desenho da tabela genérica de finanças
 * (`financeTables.js`): `columns` na ordem da tabela, `notNull`, `order` (ORDER BY termo a termo,
 * `isNull` = `col IS NULL`), `filters` (igualdade) e `unique` (UNIQUE do SQLite = documento-sentinela
 * no Firestore). Empate final: ordem de inserção (rowid / `_row`).
 *
 * Dinheiro já nasce em CENTAVOS INTEIROS (`*_cents`, INTEGER): nada de `money` em reais aqui, então o
 * valor vai igual para os dois motores. A afinidade é conferida à risca antes de gravar (texto é
 * texto, INTEGER é inteiro seguro, REAL é número finito), para o SQLite não converter sozinho um
 * valor que o Firestore guardaria de outro jeito.
 *
 * Firestore: tabela T -> users/{uid}/<camelCase(T)>/{documentId(id)}.
 */
import { StorageError, recordId } from '../contract.js';
import { columnNames, uniqueColumns } from './financeTables.js';

const text = (name) => [name, 'TEXT'], int = (name) => [name, 'INTEGER'], real = (name) => [name, 'REAL'];

export const BUSINESS_TABLES = Object.freeze({
  bizClients: Object.freeze({
    table: 'biz_clients',
    columns: [text('id'), text('slug'), text('name'), text('kind'), text('status'), text('contact_name'), text('contact_channel'),
      text('asaas_name'), text('origin'), text('notes'), int('revision'), text('created_date'), text('updated_date')],
    money: [], notNull: ['id', 'slug', 'name', 'kind', 'status', 'revision', 'created_date', 'updated_date'],
    order: [{ col: 'name' }],
    filters: ['status'],
    unique: [{ column: 'slug' }],
  }),
  bizDeals: Object.freeze({
    table: 'biz_deals',
    columns: [text('id'), text('slug'), text('client_id'), text('title'), text('type'), text('category'), text('stage'),
      text('frente_slug'), text('scope_summary'), text('next_step'), text('next_step_due'), int('est_value_cents'),
      int('setup_total_cents'), int('monthly_cents'), text('contract_start'), int('contract_months'), text('terms_note'),
      text('contract_ref'), int('money_confirmed'), text('money_source'), real('hours_setup'), real('hours_support_month'),
      text('stack'), text('prod_url'), text('repo_path'), text('doc_url'), text('lost_reason'), text('started_on'),
      text('closed_on'), int('sort_order'), int('revision'), text('created_date'), text('updated_date')],
    money: [], notNull: ['id', 'slug', 'title', 'type', 'category', 'stage', 'money_confirmed', 'revision', 'created_date', 'updated_date'],
    // Posição manual primeiro (sem posição no fim), depois o mais recente.
    order: [{ col: 'sort_order', isNull: true }, { col: 'sort_order' }, { col: 'updated_date', desc: true }],
    filters: ['stage', 'client_id', 'type'],
    unique: [{ column: 'slug' }],
  }),
  bizEvents: Object.freeze({
    table: 'biz_events',
    columns: [text('id'), text('entity_type'), text('entity_id'), text('kind'), text('summary'), text('actor'),
      text('payload_json'), text('date'), text('created_at')],
    money: [], notNull: ['id', 'entity_type', 'entity_id', 'kind', 'summary', 'actor', 'date', 'created_at'],
    order: [{ col: 'date', desc: true }, { col: 'created_at', desc: true }],
    filters: ['entity_type', 'entity_id'],
  }),
});

const fail = (code, def, column) => new StorageError(code, `${code}: ${def.table}${column ? `.${column}` : ''}`);

function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new StorageError('invalid_record');
}

function checkValue(def, name, value) {
  if (value === null) {
    if (def.notNull.includes(name)) throw fail('invalid_business_value', def, name);
    return;
  }
  const affinity = def.columns.find(([column]) => column === name)[1];
  const ok = affinity === 'TEXT' ? typeof value === 'string'
    : affinity === 'INTEGER' ? Number.isSafeInteger(value)
      : typeof value === 'number' && Number.isFinite(value);
  if (!ok) throw fail('invalid_business_value', def, name);
}

/** Linha completa (todas as colunas, nada a mais), com a afinidade de cada coluna. */
export function businessRow(def, input) {
  plainObject(input);
  const names = columnNames(def);
  for (const key of Object.keys(input)) if (!names.includes(key)) throw fail('unknown_business_field', def, key);
  for (const name of names) {
    if (!Object.hasOwn(input, name)) throw fail('incomplete_business_row', def, name);
    checkValue(def, name, input[name]);
  }
  recordId(input.id);
  // O documento-sentinela do UNIQUE leva o valor no id: mesmo limite de tamanho nos dois motores.
  for (const { column } of uniqueColumns(def, input)) {
    if (Buffer.byteLength(input[column]) > 1400) throw fail('unique_value_too_long', def, column);
  }
  return Object.fromEntries(names.map((name) => [name, input[name]]));
}

/** Alteração parcial: só colunas conhecidas, pelo menos uma; `id` e colunas UNIQUE não mudam. */
export function businessPatch(def, input) {
  plainObject(input);
  const names = columnNames(def);
  const keys = Object.keys(input);
  if (!keys.length) throw new StorageError('empty_patch');
  for (const key of keys) {
    if (key === 'id') throw new StorageError('immutable_record_id');
    if ((def.unique ?? []).some((rule) => rule.column === key)) throw fail('immutable_unique_field', def, key);
    if (!names.includes(key)) throw fail('unknown_business_field', def, key);
    checkValue(def, key, input[key]);
  }
  return structuredClone(input);
}

/** Filtros da lista: só as colunas de `filters`, cada uma texto exato ou ausente (sem filtro). */
export function businessQuery(def, input = {}) {
  plainObject(input);
  for (const key of Object.keys(input)) if (!def.filters.includes(key)) throw new StorageError('invalid_business_query');
  return Object.fromEntries(def.filters.map((column) => {
    const value = input[column] ?? null;
    if (value !== null && typeof value !== 'string') throw new StorageError('invalid_business_query');
    return [column, value];
  }));
}
