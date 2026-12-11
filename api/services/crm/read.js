import { portfolioRead, localDay } from '../../lib/crmFreshness.js';
import { invalid, rejectUnknown } from '../business/rules.js';
import { fold, publicAccount, publicContact } from './fields.js';

const byName = new Intl.Collator('pt-BR', { sensitivity:'base' });
export const countDomains = {
  accounts:'crmAccounts', contacts:'crmContacts', purchases:'crmPurchases',
  goals:'crmGoals', events:'crmEvents', imports:'crmImports',
};
function actionStatus(a,today) {
  if (!a.next_action_due) return 'sem';
  if (a.next_action_due < today) return 'vencida';
  if (a.next_action_due === today) return 'hoje';
  const days = (Date.parse(a.next_action_due) - Date.parse(today)) / 86400000;
  return days <= 7 ? 'semana' : 'futura';
}
/** Última carga aplicada (maior applied_at em crm_imports); carga pela metade não conta. Sem carga: null. */
async function lastImport(tx) {
  const applied = (await tx.crmImports.list()).filter(r => r.applied_at);
  if (!applied.length) return null;
  const last = applied.reduce((a,b) => (b.applied_at > a.applied_at ? b : a));
  return {applied_at:last.applied_at,source:last.source ?? null,actor:last.actor};
}

export function crmReads(storage, now) {
  async function snapshot(tx) {
    const [accounts, purchases] = await Promise.all([tx.crmAccounts.list(),tx.crmPurchases.list()]);
    const today = localDay(now());
    const rows = accounts.map(a => ({...publicAccount(a),action_status:actionStatus(a,today)}));
    return {rows,purchases,today,...portfolioRead(rows,purchases,today)};
  }
  return {
    counts: () => storage.transaction(async tx => Object.fromEntries(await Promise.all(Object.entries(countDomains).map(async ([k,d]) =>
      [k,(await tx[d].list()).filter(r => k !== 'imports' || r.applied_at).length])))),
    accounts: query => storage.transaction(async tx => {
      rejectUnknown(query,['q','state','action','tag','kind','portfolio','limit','offset']);
      for (const [key, options] of Object.entries({state:['em_dia','esfriou','poucas_compras','sem_historico','aguardando_dado'],action:['vencida','hoje','semana','sem'],kind:['cliente','lead'],portfolio:['1','0']})) {
        if (query[key] !== undefined && !options.includes(query[key])) throw invalid('invalid_filter','Filtro inválido.');
      }
      if (Object.values(query).some(v => typeof v !== 'string')) throw invalid('invalid_filter','Informe um valor por filtro.');
      if (query.offset !== undefined && query.limit === undefined) throw invalid('invalid_page','Informe limit para paginar.');
      if (query.limit !== undefined && !/^(?:[1-9]|[1-9]\d|100)$/.test(query.limit)) throw invalid('invalid_page','Use limit de 1 a 100.');
      if (query.offset !== undefined && (!/^(?:0|[1-9]\d*)$/.test(query.offset) || !Number.isSafeInteger(Number(query.offset)))) throw invalid('invalid_page','Use offset não negativo.');
      const {rows,byAccount} = await snapshot(tx);
      const contacts = await tx.crmContacts.list();
      const primary = new Map();
      for (const c of contacts) if (c.is_primary) primary.set(c.account_id,publicContact(c));
      const term = fold(query.q), digits = term.replace(/[.\/\s-]/g,'');
      const result = rows.map(row => ({...row,freshness:byAccount.get(row.id).freshness,primary_contact:primary.get(row.id) ?? null}))
        .filter(a => (!query.state || query.state === a.freshness.state) && (!query.kind || a.kind === query.kind)
          && (query.portfolio === undefined || a.in_portfolio === Number(query.portfolio))
          && (!query.action || a.action_status === query.action || (query.action === 'semana' && a.action_status === 'hoje'))
          && (!query.tag || a.tags.includes(fold(query.tag)))
          && (!term || [a.name,a.city].some(value => fold(value).includes(term)) || (/^\d+$/.test(digits) && a.cnpj?.includes(digits))))
        .sort((a,b) => Number(b.action_status === 'vencida') - Number(a.action_status === 'vencida')
          || byName.compare(a.name,b.name) || a.id.localeCompare(b.id));
      if (query.limit === undefined) return result;
      const offset = Number(query.offset ?? 0), limit = Number(query.limit);
      return {accounts:result.slice(offset,offset+limit),total:result.length,next_offset:offset+limit < result.length ? offset+limit : null};
    }),
    get: id => storage.transaction(async tx => {
      const {rows,byAccount,purchases,today} = await snapshot(tx);
      const account = rows.find(row => row.id === id);
      if (!account) return null;
      const [contacts,timeline,biz,items,responses,campaigns] = await Promise.all([
        tx.crmContacts.list({account_id:id}),tx.crmEvents.list({account_id:id}),
        account.biz_client_id ? tx.bizClients.get(account.biz_client_id) : null,
        tx.crmCampaignItems.list({account_id:id}),tx.crmInbound.list({account_id:id}),tx.crmCampaigns.list(),
      ]);
      const {freshness,history} = byAccount.get(id);
      return {...account,today,freshness,history,
        dispatches:items.filter(i => i.sent_at || i.status === 'incerto')
          .map(i => ({...i,sent_at:i.sent_at || campaigns.find(c => c.id === i.campaign_id)?.updated_date}))
          .sort((a,b) => b.sent_at.localeCompare(a.sent_at)).slice(0,20)
          .map(({id,campaign_id,status,sent_at,rendered_text}) => ({id,campaign_id,status,sent_at,rendered_text})),
        responses:responses.sort((a,b) => b.received_at.localeCompare(a.received_at)).slice(0,20)
          .map(({id,received_at,text,outcome,campaign_item_id}) => ({id,received_at,text,outcome,campaign_item_id})),
        contacts:contacts.map(publicContact).sort((a,b) => b.is_primary-a.is_primary || byName.compare(a.name ?? '',b.name ?? '')),
        purchases:purchases.filter(p => p.account_id === id && p.period >= history[0].period && p.period <= history.at(-1).period)
          .sort((a,b) => b.period.localeCompare(a.period) || a.source.localeCompare(b.source)),
        timeline:timeline.sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)),
        biz_client:biz ? {id:biz.id,name:biz.name} : null};
    }),
    radar: () => storage.transaction(async tx => {
      const {radar,missing_months,today} = await snapshot(tx);
      return {accounts:radar,missing_months,today};
    }),
    goals: (raw = '6') => storage.transaction(async tx => {
      if (!/^(?:[1-9]|1[0-3])$/.test(raw) || typeof raw !== 'string') throw invalid('invalid_months','Escolha de 1 a 13 meses.');
      const {positivity,today} = await snapshot(tx);
      const goals = new Map((await tx.crmGoals.list()).map(g => [g.period,g]));
      const months = positivity.slice(-Number(raw)).map(p => {
        const goal = goals.get(p.period);
        const target = goal?.target_cents ?? null, stretch = goal?.stretch_cents ?? null, achieved = goal?.achieved_cents ?? null;
        const percent = base => base > 0 && achieved !== null ? 100 * achieved / base : null;
        return {period:p.period,target_cents:target,stretch_cents:stretch,achieved_cents:achieved,
          percent_100:percent(target),percent_110:percent(stretch),remaining_cents:target === null || achieved === null ? null : Math.max(0,target-achieved),
          source_note:goal?.source_note ?? null,positivity:p};
      });
      return {today,months};
    }),
    summary: () => storage.transaction(async tx => {
      const {rows,radar,missing_months,positivity,today} = await snapshot(tx);
      return {today,portfolio_count:positivity.at(-1).total,positivity:positivity.at(-1),missing_months,
        cooled_count:missing_months.length ? null : radar.length,
        at_stake_cents:missing_months.length ? null : radar.reduce((sum,a) => sum+a.freshness.at_stake_cents,0),
        overdue_count:rows.filter(a => a.action_status === 'vencida').length,
        last_import:await lastImport(tx)};
    }),
  };
}
