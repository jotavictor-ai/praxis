/**
 * Tabelas da infra do Mission Control: uma definição vale para os dois motores e para o esquema criado
 * na subida (`lib/infraSchema.js`). Mesmo desenho da tabela genérica de finanças e dos negócios
 * (`columns`, `notNull`, `order`, `filters`); a validação da linha é a dos negócios
 * (`businessTables.js`: afinidade à risca).
 *
 * Unicidade composta pelo id determinístico (vale igual nos dois motores):
 * - monitor: id = key. Duas gravações da mesma key caem no mesmo documento/linha, e a segunda é
 *   `already_exists` nos dois motores, sem documento-sentinela no Firestore (uma escrita a menos).
 * - vínculo: id = `<monitor_id>><deal_id>`; leitura: id = `<monitor_id>@<checked_at>`. A key do monitor
 *   não tem `>` nem `@` e checked_at é ISO canônico (`toISOString`), então o id é único por par e o
 *   UNIQUE composto do SQLite nunca diverge do Firestore. O domínio recusa linha com id fora da regra.
 *
 * Firestore: tabela T -> users/{uid}/<camelCase(T)>/{documentId(id)}.
 */
import { StorageError } from '../contract.js';

const text = (name) => [name, 'TEXT'], int = (name) => [name, 'INTEGER'];

export const INFRA_TABLES = Object.freeze({
  opsMonitors: Object.freeze({
    table: 'ops_monitors',
    columns: [text('id'), text('key'), text('kind'), text('name'), text('host_label'), text('parent_key'),
      int('expected_every_minutes'), int('active'), int('sort_order'), text('created_at'), text('updated_at')],
    money: [], notNull: ['id', 'key', 'kind', 'name', 'expected_every_minutes', 'active', 'created_at', 'updated_at'],
    // Posição manual primeiro (sem posição no fim), depois nome; a key desempata (ordem total).
    order: [{ col: 'sort_order', isNull: true }, { col: 'sort_order' }, { col: 'name' }, { col: 'key' }],
    filters: ['kind'],
  }),
  opsMonitorLinks: Object.freeze({
    table: 'ops_monitor_links',
    columns: [text('id'), text('monitor_id'), text('deal_id'), text('created_at')],
    money: [], notNull: ['id', 'monitor_id', 'deal_id', 'created_at'],
    // Ordem total: o índice composto do SQLite não decide o empate por ele.
    order: [{ col: 'created_at' }, { col: 'monitor_id' }, { col: 'deal_id' }],
    filters: ['monitor_id', 'deal_id'],
  }),
  opsReadings: Object.freeze({
    table: 'ops_readings',
    columns: [text('id'), text('monitor_id'), text('status'), text('summary'), text('metrics_json'), text('checked_at'),
      text('received_at'), text('source')],
    money: [], notNull: ['id', 'monitor_id', 'status', 'summary', 'checked_at', 'received_at', 'source'],
    // Mais recente primeiro (ISO canônico: ordem de texto = ordem de tempo); monitor desempata.
    order: [{ col: 'checked_at', desc: true }, { col: 'monitor_id' }],
    filters: ['monitor_id'],
  }),
});

/** ISO canônico de `Date.prototype.toISOString` (ano de 4 dígitos, milissegundos, UTC). */
export const CANONICAL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const opsMonitorId = (key) => key;
export const opsLinkId = (monitorId, dealId) => `${monitorId}>${dealId}`;
export const opsReadingId = (monitorId, checkedAt) => `${monitorId}@${checkedAt}`;

/** Confere o id determinístico da linha já validada (ver o topo do arquivo). */
export function checkOpsIdentity(name, row) {
  if (name === 'opsReadings' && !CANONICAL_ISO.test(row.checked_at)) {
    throw new StorageError('invalid_checked_at', 'invalid_checked_at: ops_readings.checked_at precisa ser ISO canônico');
  }
  const expected = name === 'opsMonitors' ? opsMonitorId(row.key)
    : name === 'opsMonitorLinks' ? opsLinkId(row.monitor_id, row.deal_id)
      : opsReadingId(row.monitor_id, row.checked_at);
  if (row.id !== expected) throw new StorageError('invalid_ops_identity', `invalid_ops_identity: ${INFRA_TABLES[name].table}.id`);
  return row;
}
