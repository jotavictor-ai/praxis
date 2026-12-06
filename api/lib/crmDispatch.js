import { localDay, portfolioRead } from './crmFreshness.js';
import { shiftDay } from './dayStreak.js';
import { fold, phoneNumber } from '../services/crm/fields.js';
import { invalid } from '../services/business/rules.js';

export { renderMessage } from './crmMessage.js';
export const DAILY_LIMIT = 200;
const byName = new Intl.Collator('pt-BR', {sensitivity:'base'});

export function normalizeAudience(input) {
  if (!Array.isArray(input) || !input.length) throw invalid('invalid_audience','Escolha pelo menos um filtro de público.');
  const filters = input.map(raw => {
    if (typeof raw !== 'string') throw invalid('invalid_audience','Confira o filtro de público.');
    const value = fold(raw).replace(/\s+/g,' ');
    if (['carteira','nao_positivou','esfriou'].includes(value)) return value;
    if (value.startsWith('etiqueta:')) {
      const tag = value.slice('etiqueta:'.length).trim();
      if (tag && [...tag].length <= 30) return 'etiqueta:'+tag;
    }
    throw invalid('invalid_audience','Confira o filtro de público.');
  });
  return [...new Set(filters)].sort();
}

export function resolveAudience({accounts,contacts,purchases,filters,openAccountIds = new Set(),now}) {
  const selected = normalizeAudience(filters);
  const {byAccount,positivity} = portfolioRead(accounts,purchases,localDay(now));
  const groups = Map.groupBy(contacts,c => c.account_id);
  const included = [], excluded = [];
  const sorted = [...accounts].sort((a,b) => byName.compare(a.name,b.name) || a.id.localeCompare(b.id));
  for (const account of sorted) {
    const info = byAccount.get(account.id);
    const tags = account.tags ?? JSON.parse(account.tags_json || '[]');
    const matches = selected.every(f => {
      if (f === 'carteira') return account.in_portfolio;
      if (f === 'nao_positivou') return account.in_portfolio && positivity.at(-1).purchased !== null && !(info.history.at(-1).amount_cents > 0);
      if (f === 'esfriou') return info.freshness.state === 'esfriou';
      return tags.includes(f.slice('etiqueta:'.length));
    });
    if (!matches) continue;
    const entry = {account_id:account.id,account_name:account.name};
    const peers = groups.get(account.id) ?? [];
    const available = peers.filter(c => !c.blocked);
    const contact = available.filter(c => phoneNumber(c.phone))
      .sort((a,b) => Number(b.is_primary || 0)-Number(a.is_primary || 0) || a.id.localeCompare(b.id))[0];
    let reason;
    if (openAccountIds.has(account.id)) reason = 'ja_na_fila';
    else if (!peers.length) reason = 'sem_contato';
    else if (!available.length) reason = 'bloqueado';
    else if (!contact) reason = 'telefone_invalido';
    if (reason) excluded.push({...entry,reason});
    else included.push({...entry,contact_id:contact.id,contact_name:contact.name ?? null,phone:phoneNumber(contact.phone)});
  }
  return {included,excluded,missing_billing:selected.includes('nao_positivou') && positivity.at(-1).purchased === null};
}

export const paceMs = (random = Math.random) => 1000 + Math.round(1000 * random());
const opens = day => Date.parse(day+'T08:00:00-03:00');
const sunday = day => new Date(day+'T12:00:00Z').getUTCDay() === 0;
function nextWindow(time) {
  let day = localDay(time);
  if (time >= opens(day) + 10 * 3600000) day = shiftDay(day,1);
  if (sunday(day)) day = shiftDay(day,1);
  return Math.max(time,opens(day));
}
export const isWindowOpen = now => nextWindow(+new Date(now)) === +new Date(now);

export function planNext({now,lastSentAt,sentToday = 0,notBefore,hasPending = true,random = Math.random}) {
  if (!hasPending) return {action:'esperar',at:null,reason:'nada_na_fila'};
  const time = +new Date(now);
  const paceAt = lastSentAt ? +new Date(lastSentAt) + paceMs(random) : time;
  let due = Math.max(time,paceAt,notBefore ? +new Date(notBefore) : time);
  let reason = due > time ? 'ritmo' : null;
  if (sentToday >= DAILY_LIMIT) {
    due = Math.max(due,nextWindow(opens(shiftDay(localDay(time),1))));
    reason = 'teto_do_dia';
  }
  const at = nextWindow(due);
  if ((at > due || !isWindowOpen(time)) && reason !== 'teto_do_dia') reason = 'janela_fechada';
  return {action:at > time ? 'esperar' : 'enviar',at:new Date(at).toISOString(),reason:reason ?? 'ritmo'};
}

// A prévia usa o meio do intervalo. A fila sorteia o intervalo real uma vez por tentativa.
function calculateEstimate({now,count,sentToday = 0,notBefore,backlog = 0}) {
  let cursor = now, previous, day = localDay(now), used = sentToday;
  let first_at = null, finish_at = null, continues_at = null, reason = null;
  const slots = [];
  for (let i = 0; count && i < backlog + count; i++) {
    const plan = planNext({now:cursor,lastSentAt:previous,sentToday:used,notBefore,random:() => 0.5});
    cursor = new Date(plan.at);
    const nextDay = localDay(cursor);
    if (day !== nextDay) {
      if (!continues_at) { continues_at = plan.at; reason = plan.reason; }
      day = nextDay;
      used = 0;
    }
    previous = cursor;
    used++;
    if (i >= backlog) { first_at ??= plan.at; finish_at = plan.at; slots.push(plan.at); }
  }
  return {estimate:{first_at,finish_at,continues_at,reason},slots};
}
export const estimateDispatch = input => calculateEstimate(input).estimate;
export const estimateDispatchSchedule = input => calculateEstimate(input).slots;

export function wantsToStop(text) {
  return /(?<![\p{L}\p{N}_])(?:parar|sair|pare|nao\s+quero|descadastrar)(?![\p{L}\p{N}_])/u.test(fold(text));
}
