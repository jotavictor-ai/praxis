import { createHash } from 'node:crypto';
import { BusinessError, invalid, plainBody, requiredText } from '../business/rules.js';
import { accountFields, eventRow, newAccount, newContact, phoneNumber, stampId } from './fields.js';
import { countDomains } from './read.js';

const source = 'carteirazap';
const tables = { empresas:'accounts', contatos:'contacts', demanda_mensal:'purchases', faturado_mensal:'purchases', metas_setor:'goals' };
const batchSize = 60;
const emptyCounts = () => Object.fromEntries(Object.keys(countDomains).map(k => [k,{created:0,updated:0,unchanged:0,refused:0,reasons:{},conflicts:{}}]));
const plus = (group,key) => { group[key] = (group[key] ?? 0) + 1; };
const atKey = (...parts) => JSON.stringify(parts);
function month(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw invalid('invalid_period','Mês inválido.');
  return value;
}
function cents(value) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value)) throw invalid('invalid_cents','Valor em centavos inválido.');
  return value;
}
const refId = v => requiredText(v,'missing_source_ref','Falta o identificador da origem.');
const flag = v => {
  if (v == null) return 0;
  if (![true,false,0,1].includes(v)) throw invalid('invalid_flag','Indicador inválido.');
  return Number(v);
};
function inputRows(data) {
  if (!Object.keys(tables).some(k => Array.isArray(data[k]))) throw invalid('invalid_import','Envie a carteira exportada.');
  const tasks = [];
  for (const [section,table] of Object.entries(tables)) {
    if (data[section] === undefined) continue;
    if (!Array.isArray(data[section])) throw invalid('invalid_import','Cada seção da carteira deve ser uma lista.');
    for (const row of data[section]) tasks.push({section,table,row});
  }
  return tasks;
}

// Só avança a referência de um campo quando o valor da origem realmente entrou na ficha.
function mergeOrigin(old, incoming, counts) {
  const baseline = JSON.parse(old.import_values_json ?? '{}'), fields = {};
  for (const [key,next] of Object.entries(incoming)) {
    if (baseline[key] === next) continue;
    if (old[key] === (baseline[key] ?? null) || old[key] === next) {
      baseline[key] = next;
      fields[key] = next;
    } else plus(counts.conflicts,key);
  }
  if (Object.keys(fields).length) fields.import_values_json = JSON.stringify(baseline);
  return fields;
}

function makePlan(stored, tasks, counts, at, actor = 'ana') {
  const ops = [];
  const accounts = new Map(stored.accounts.filter(r => r.source === source).map(r => [r.source_ref,r]));
  const cnpjs = new Map(stored.accounts.filter(r => r.cnpj).map(r => [r.cnpj,r.id]));
  const contactRef = new Map(stored.contacts.filter(r => r.source_ref).map(r => [atKey(r.account_id,r.source_ref),r]));
  const phones = new Map(stored.contacts.map(r => [atKey(r.account_id,r.phone),r]));
  const buys = new Map(stored.purchases.map(r => [atKey(r.account_id,r.period,r.source),r]));
  const goals = new Map(stored.goals.map(r => [r.period,r]));
  function save(table,old,fields,create) {
    const changed = old && Object.entries(fields).some(([k,v]) => old[k] !== v);
    const row = old ? {...old,...fields} : create();
    if (!old || changed) ops.push({table,id:row.id,fields:old ? fields : row,method:old ? 'patch' : 'create'});
    counts[table][old ? changed ? 'updated' : 'unchanged' : 'created']++;
    return row;
  }
  function company(r) {
    const ref = refId(r.id), old = accounts.get(ref);
    const phone = r.phone ? phoneNumber(r.phone) : null;
    if (r.phone && !phone) plus(counts.accounts.reasons,'invalid_phone');
    const caution = typeof r.cautela === 'boolean' ? (r.cautela ? 'Requer cautela.' : null) : r.cautela;
    const incoming = accountFields({
      name:r.trade_name || r.legal_name,legal_name:r.legal_name ?? null,cnpj:r.normalized_cnpj || r.cnpj || null,
      city:r.city ?? null,state:r.state ?? null,district:r.district ?? null,email:r.email ?? null,
      in_portfolio:flag(r.na_carteira),kind:'cliente',portfolio:'rca',buyer_name:r.comprador ?? null,
      support_name:r.apoio_nome ?? null,support_status:r.apoio_status ?? null,opella_status:r.situacao_opella ?? null,
      caution_note:caution ?? null,...(r.phone && !phone ? {} : {phone}),
    });
    const fields = old ? mergeOrigin(old,incoming,counts.accounts) : incoming;
    if (fields.cnpj && cnpjs.has(fields.cnpj) && cnpjs.get(fields.cnpj) !== old?.id) throw invalid('cnpj_taken','CNPJ em uso.');
    if (old && Object.keys(fields).length) Object.assign(fields,{revision:old.revision+1,updated_date:at});
    const row = save('accounts',old,fields,() => newAccount(incoming,at,{
      source,source_ref:ref,import_values_json:JSON.stringify(incoming),created_date:r.created_at || at,
    }));
    accounts.set(ref,row);
    if (old?.cnpj && old.cnpj !== row.cnpj) cnpjs.delete(old.cnpj);
    if (row.cnpj) cnpjs.set(row.cnpj,row.id);
    if (!old || Object.keys(fields).length) {
      const event = eventRow(row.id,'importado',old ? 'Cadastro atualizado pela carga.' : 'Conta importada da carteira.',actor,at);
      save('events',null,event,() => event);
    }
  }
  function contact(r,id) {
    const phone = phoneNumber(r.phone_number);
    if (!phone) throw invalid('invalid_phone','Telefone inválido.');
    const ref = refId(r.contact_id);
    const key = atKey(id,phone);
    const old = contactRef.get(atKey(id,ref)) ?? phones.get(key);
    const incoming = {phone,name:r.nome == null ? null : requiredText(r.nome,'invalid_name','Nome inválido.'),is_primary:flag(r.principal),blocked:flag(r.bloqueado)};
    if (old && old.source !== source) {
      plus(counts.contacts.conflicts,'contato_manual'); counts.contacts.unchanged++; return;
    }
    const fields = old ? mergeOrigin(old,incoming,counts.contacts) : incoming;
    if (fields.phone && phones.has(atKey(id,fields.phone)) && phones.get(atKey(id,fields.phone)).id !== old?.id) throw invalid('phone_taken','Telefone em uso.');
    if (old && Object.keys(fields).length) fields.updated_date = at;
    const row = save('contacts',old,fields,() => newContact(id,{...incoming,source,source_ref:ref,import_values_json:JSON.stringify(incoming)},at));
    if (old && old.phone !== row.phone) phones.delete(atKey(id,old.phone));
    phones.set(atKey(id,row.phone),row); contactRef.set(atKey(id,ref),row);
  }
  function purchase(r,id,section) {
    const period = month(r.periodo), demand = section === 'demanda_mensal';
    const origin = demand ? 'demanda' : 'faturado', key = atKey(id,period,origin);
    const fields = {amount_cents:cents(demand ? r.valor_centavos : r.faturado_centavos)};
    buys.set(key,save('purchases',buys.get(key),fields,() => ({id:stampId(),account_id:id,period,source:origin,...fields,created_date:at})));
  }
  function goal(r) {
    const period = month(r.periodo), old = goals.get(period);
    const fields = {target_cents:cents(r.meta_100_centavos),stretch_cents:cents(r.meta_110_centavos),achieved_cents:cents(r.realizado_centavos),source_note:r.fonte == null ? null : requiredText(r.fonte,'invalid_source','Fonte inválida.')};
    if (old && Object.entries(fields).some(([k,v]) => old[k] !== v)) fields.updated_date = at;
    goals.set(period,save('goals',old,fields,() => ({id:stampId(),period,...fields,updated_date:at})));
  }
  for (const {section,table,row} of tasks) {
    try {
      const r = plainBody(row);
      if (table === 'accounts') company(r);
      else if (table === 'goals') goal(r);
      else {
        const account = accounts.get(r.company_id);
        if (!account) throw invalid('account_missing','Conta de origem ausente.');
        if (table === 'contacts') contact(r,account.id);
        else purchase(r,account.id,section);
      }
    } catch (err) {
      if (!(err instanceof BusinessError)) throw err;
      counts[table].refused++; plus(counts[table].reasons,err.code);
    }
  }
  return ops;
}

async function plan(tx,tasks,counts,at,actor = 'ana') {
  const needed = new Set(['accounts',...tasks.map(t => t.table)]);
  const stored = Object.fromEntries(await Promise.all(['accounts','contacts','purchases','goals'].map(async k =>
    [k,needed.has(k) ? await tx[countDomains[k]].list() : []])));
  return makePlan(stored,tasks,counts,at,actor);
}
function repeated(receipt,dry_run) {
  const counts = JSON.parse(receipt.counts_json);
  for (const group of Object.values(counts)) {
    group.unchanged += group.created + group.updated;
    group.created = 0; group.updated = 0;
  }
  return {dry_run,repeated:true,counts,receipt:dry_run ? null : receipt};
}

function addCounts(total, batch) {
  for (const [table, group] of Object.entries(batch)) {
    for (const key of ['created', 'updated', 'unchanged', 'refused']) total[table][key] += group[key];
    for (const key of ['reasons', 'conflicts']) {
      const target = total[table][key];
      for (const [reason, count] of Object.entries(group[key])) target[reason] = (target[reason] ?? 0) + count;
    }
  }
  return total;
}

export function crmImporter(storage, now) {
  return async (input, mode, rawHash, actor = 'ana') => {
    const importActor = typeof actor === 'string' && actor.trim() ? actor.trim() : 'ana';
    const {dry_run:bodyMode,...data} = plainBody(input);
    if (bodyMode !== undefined && mode !== undefined && bodyMode !== mode) {
      throw invalid('invalid_mode','O modo do corpo precisa coincidir com o da URL.');
    }
    const dry_run = bodyMode ?? mode ?? true;
    if (typeof dry_run !== 'boolean') throw invalid('invalid_mode','Informe dry_run como verdadeiro ou falso.');
    const tasks = inputRows(data);
    const hash = rawHash && bodyMode === undefined ? rawHash : createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const appliedHere = emptyCounts();
    let processedBatch = false;
    // O cursor, os contadores e as linhas do bloco avançam juntos. Depois de uma queda,
    // o mesmo arquivo retoma do primeiro bloco pendente, inclusive em outro processo.
    while (true) {
      const result = await storage.transaction(async tx => {
        const receipts = await tx.crmImports.list();
        const saved = await tx.crmImports.get(hash);
        if (saved?.applied_at) return repeated(saved,dry_run);
        if (!dry_run && receipts.some(r => !r.applied_at && r.file_hash !== hash)) {
          throw new BusinessError(409,'import_in_progress','Conclua a carga anterior com o mesmo arquivo.');
        }
        const at = now().toISOString(), from = saved?.cursor ?? 0;
        const end = dry_run ? tasks.length : Math.min(tasks.length,from+batchSize);
        const counts = emptyCounts();
        const ops = await plan(tx,tasks.slice(from,end),counts,at,importActor);
        counts.imports.created = Number(end === tasks.length);
        if (dry_run) return {dry_run,counts,receipt:null,repeated:false};
        for (const op of ops) {
          const repo = tx[countDomains[op.table]];
          if (op.method === 'create') await repo.create(op.fields);
          else await repo.patch(op.id,op.fields);
        }
        const cumulative = addCounts(saved ? JSON.parse(saved.counts_json) : emptyCounts(), counts);
        const fields = {cursor:end,counts_json:JSON.stringify(cumulative),applied_at:end === tasks.length ? at : null};
        const receipt = saved ? await tx.crmImports.patch(saved.id,fields)
          : await tx.crmImports.create({id:hash,file_hash:hash,source,actor:importActor,...fields});
        return {dry_run, counts, receipt, repeated:false};
      });
      if (dry_run || (result.repeated && !processedBatch)) return result;
      if (!result.repeated) {
        addCounts(appliedHere, result.counts);
        processedBatch = true;
      }
      if (result.receipt.applied_at) return {...result, counts:appliedHere, repeated:false};
    }
  };
}
