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
  [['cnpj'],['biz_client_id'],['source','source_ref']], ['cnpj','biz_client_id','source','source_ref','phone']),
  crmContacts: table('crm_contacts', [text('account_id'),text('name'),text('phone'),text('role'),int('is_primary'),int('blocked'),
    ...['source','source_ref','import_values_json','created_date','updated_date'].map(text)],
  ['account_id','phone','is_primary','blocked','source','created_date','updated_date'], [['account_id','phone']], ['account_id','phone']),
  crmPurchases: table('crm_purchases', [text('account_id'),text('period'),int('amount_cents'),text('source'),text('created_date')],
  ['account_id','period','source','created_date'], [['account_id','period','source']], ['account_id','period']),
  crmGoals: table('crm_goals', [text('period'),int('target_cents'),int('stretch_cents'),int('achieved_cents'),text('source_note'),text('updated_date')],
  ['period','updated_date'], [['period']], ['period']),
  crmEvents: table('crm_events', ['account_id','kind','summary','actor','payload_json','created_at'].map(text),
  ['account_id','kind','summary','actor','created_at'], [], ['account_id']),
  crmImports: table('crm_imports', ['source','file_hash','counts_json','applied_at','actor','cursor'].map(name => name === 'cursor' ? int(name) : text(name)),
  ['source','file_hash','counts_json','actor','cursor'], [['file_hash']], []),
};

export const DISPATCH_TABLES = {
  crmCampaigns: table('crm_campaigns', [
    ...['name','audience_json','template','status','mode','created_by','created_date','updated_date','started_at','finished_at','run_slot','preview_nonce'].map(text),
    int('revision'),
  ], ['name','audience_json','template','status','mode','created_by','created_date','updated_date','preview_nonce','revision'], [['run_slot']], ['status']),
  crmCampaignItems: table('crm_campaign_items', [
    ...['campaign_id','account_id','account_name','contact_id','phone','rendered_text','status'].map(text), int('attempts'),
    ...['next_attempt_at','sent_at','result_code','external_id','open_account_id','send_slot'].map(text),
  ], ['campaign_id','account_id','account_name','contact_id','phone','rendered_text','status','attempts'],
  [['campaign_id','account_id'],['open_account_id'],['send_slot']], ['campaign_id','account_id','phone','status']),
  crmSendDays: table('crm_send_days', [text('local_date'),int('sent_count'),text('next_send_at')],
    ['local_date','sent_count'], [['local_date']], []),
  crmInbound: table('crm_inbound', ['external_id','phone','text','received_at','account_id','campaign_item_id','outcome'].map(text),
    ['external_id','phone','text','received_at','outcome'], [['external_id']], ['account_id','phone']),
};

export function initCrmSchema(db) {
  for (const def of Object.values({...CRM_TABLES,...DISPATCH_TABLES})) {
    const columns = def.columns.map(([col, type]) =>
      [col, type, col === 'id' ? 'PRIMARY KEY' : '', def.notNull.includes(col) ? 'NOT NULL' : ''].filter(Boolean).join(' '));
    const keys = def.keys.map(cols => 'UNIQUE (' + cols.join(', ') + ')');
    db.exec('CREATE TABLE IF NOT EXISTS ' + def.table + ' (' + [...columns, ...keys].join(', ') + ')');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_items_status ON crm_campaign_items(status, next_attempt_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_items_campaign_status ON crm_campaign_items(campaign_id, status, next_attempt_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_campaigns_updated ON crm_campaigns(updated_date DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_campaigns_status_updated ON crm_campaigns(status, updated_date, id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_items_account ON crm_campaign_items(account_id, sent_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_inbound_account ON crm_inbound(account_id, received_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_crm_events_account ON crm_events(account_id, created_at)');
}
