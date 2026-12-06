import { StorageError } from '../contract.js';
import { isDateKey, shiftDay } from '../../lib/dayStreak.js';

// Projeções fechadas da revisão. Textos pessoais e fichas completas não entram na leitura.
const tables = {
  habits: ['habits', 'id, kind, tracking_mode'],
  tasks: ['tasks', 'date, status, category, completed_date, completed_at, day_outcome, day_outcome_date, previous_decision_dates'],
  xpEvents: ['xp_events', 'source_type, amount, created_date, reversed_date', 'created_date'],
  achievements: ['achievements', 'unlocked_date', 'unlocked_date'],
  goals: ['goals', 'created_date, deadline'],
  crmAccounts: ['crm_accounts', 'id, in_portfolio, next_action_due'],
  crmContacts: ['crm_contacts', 'created_date', 'created_date'],
  crmEvents: ['crm_events', 'kind, created_at', 'created_at'],
  crmCampaignItems: ['crm_campaign_items', 'campaign_id, status, sent_at', 'sent_at'],
  bizEvents: ['biz_events', 'kind, date', 'date'],
  bizReceivables: ['biz_receivables', 'status, amount_cents, received_on, due_on'],
  contentCards: ['content_cards', 'id, stage, created_at, updated_at, published_at'],
};

function bounds(name, from, to) {
  if (!Object.hasOwn(tables, name)) throw new StorageError('invalid_query');
  if (!tables[name][2]) return [name];
  if (!isDateKey(from) || !isDateKey(to)) throw new StorageError('invalid_query');
  // Margem para carimbos UTC ou com deslocamento. O serviço corta no dia civil exato.
  return [name, shiftDay(from, -1), shiftDay(to, 2)];
}

export const reviewFacts = {
  name: 'reviewFacts',
  spec: () => ({ rows: ['read', bounds] }),
  sqlite: db => ({
    rows(name, ...limits) {
      const [table, columns, date] = tables[name];
      const where = date ? ' WHERE ' + date + ' >= ? AND ' + date + ' < ?' : '';
      return db.prepare('SELECT ' + columns + ' FROM ' + table + where).all(...limits);
    },
  }),
  firestore: (user, transaction) => ({
    async rows(name, from, until) {
      const [, columns, date] = tables[name];
      let query = user.collection(name).select(...columns.split(', '));
      if (date) query = query.where(date, '>=', from).where(date, '<', until);
      const snap = await (transaction ? transaction.get(query) : query.get());
      return snap.docs.map(doc => doc.data());
    },
  }),
};
