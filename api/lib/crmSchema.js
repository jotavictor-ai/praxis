// A mesma definição descreve as linhas, os índices naturais e os filtros nos dois motores.
const text = name => [name, 'TEXT'];
const int = name => [name, 'INTEGER'];
function table(name, columns, required, keys, filters) {
  return { table: name, columns: [text('id'), ...columns], notNull: ['id', ...required],
    keys, filters, money: [], order: [{ col: 'id' }] };
}

export const CRM_TABLES = {
  crmAccounts: table('crm_accounts', [
    ...['name','legal_name','cnpj','city','state','district','phone','email','kind'].map(text), int('in_portfolio'),
    ...['portfolio','buyer_name','support_name','support_status','opella_status','caution_note','next_action_title',
      'next_action_due','tags_json','notes','biz_client_id','source','source_ref','import_values_json'].map(text),
    int('revision'), text('created_date'), text('updated_date'),
  ], ['name','kind','in_portfolio','tags_json','source','revision','created_date','updated_date'],
  [['cnpj'],['biz_client_id'],['source','source_ref']], ['cnpj','biz_client_id','source','source_ref']),
  crmContacts: table('crm_contacts', [text('account_id'),text('name'),text('phone'),text('role'),int('is_primary'),int('blocked'),
    ...['source','source_ref','import_values_json','created_date','updated_date'].map(text)],
  ['account_id','phone','is_primary','blocked','source','created_date','updated_date'], [['account_id','phone']], ['account_id']),
  crmPurchases: table('crm_purchases', [text('account_id'),text('period'),int('amount_cents'),text('source'),text('created_date')],
  ['account_id','period','source','created_date'], [['account_id','period','source']], ['account_id','period']),
  crmGoals: table('crm_goals', [text('period'),int('target_cents'),int('stretch_cents'),int('achieved_cents'),text('source_note'),text('updated_date')],
  ['period','updated_date'], [['period']], ['period']),
  crmEvents: table('crm_events', ['account_id','kind','summary','actor','payload_json','created_at'].map(text),
  ['account_id','kind','summary','actor','created_at'], [], ['account_id']),
  crmImports: table('crm_imports', ['source','file_hash','counts_json','applied_at','actor','cursor'].map(name => name === 'cursor' ? int(name) : text(name)),
  ['source','file_hash','counts_json','actor','cursor'], [['file_hash']], []),
};

export function initCrmSchema(db) {
  for (const def of Object.values(CRM_TABLES)) {
    const columns = def.columns.map(([col, type]) =>
      [col, type, col === 'id' ? 'PRIMARY KEY' : '', def.notNull.includes(col) ? 'NOT NULL' : ''].filter(Boolean).join(' '));
    const keys = def.keys.map(cols => 'UNIQUE (' + cols.join(', ') + ')');
    db.exec('CREATE TABLE IF NOT EXISTS ' + def.table + ' (' + [...columns, ...keys].join(', ') + ')');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_events_account ON crm_events(account_id, created_at)');
}
