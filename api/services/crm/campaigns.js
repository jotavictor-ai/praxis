import { createHmac, randomBytes } from 'node:crypto';
import { DAILY_LIMIT, estimateDispatch, estimateDispatchSchedule, isWindowOpen, normalizeAudience, planNext, resolveAudience } from '../../lib/crmDispatch.js';
import { localDay } from '../../lib/crmFreshness.js';
import { messageError, renderMessage } from '../../lib/crmMessage.js';
import { BusinessError, invalid, plainBody, rejectUnknown, requiredText } from '../business/rules.js';
import { eventRow, stampId } from './fields.js';
import { createChannel } from './dispatchChannel.js';

const conflict = (code,message) => new BusinessError(409,code,message);
const previewAgain = () => conflict('preview_required','O público ou a campanha mudou. Confira a prévia novamente.');
export const waitingOrder = (a,b) => a.updated_date.localeCompare(b.updated_date) || a.id.localeCompare(b.id);
const publicDraft = ({audience_json,run_slot:_slot,preview_nonce:_nonce,...row}) => ({...row,audience:JSON.parse(audience_json)});
const pending = i => ['pendente','enviando','incerto'].includes(i.status);

function draftFields(body) {
  rejectUnknown(plainBody(body),['name','template','audience','mode']);
  const name = requiredText(body.name,'name_required','Dê um nome à campanha.');
  const error = messageError(body.template);
  if (error) throw invalid('invalid_template',error);
  return {name,audience_json:JSON.stringify(normalizeAudience(body.audience)),template:body.template,mode:body.mode ?? 'simulado'};
}

async function campaign(tx,id) {
  const c = await tx.crmCampaigns.get(id);
  if (!c) throw new BusinessError(404,'not_found','Campanha não encontrada.');
  return c;
}

function assertDraft(c,revision) {
  if (c.status !== 'rascunho') throw conflict('not_draft','Essa campanha já saiu do rascunho.');
  if (c.revision !== revision) throw previewAgain();
}
async function audiencePreview(tx,now,filters,template,stored) {
  const [accounts,contacts,purchases,items,campaigns,day] = await Promise.all([
    tx.crmAccounts.list(),tx.crmContacts.list(),tx.crmPurchases.list(),tx.crmCampaignItems.list(),
    tx.crmCampaigns.list(),tx.crmSendDays.get(localDay(now)),
  ]);
  const open = items.filter(pending);
  const resolved = resolveAudience({accounts,contacts,purchases,filters,openAccountIds:new Set(open.map(i => i.account_id)),now});
  const included = resolved.included.map(entry => {
    try { return {...entry,rendered_text:renderMessage(template,entry.contact_name,entry.account_name)}; }
    catch (err) { throw invalid('invalid_template',err.message); }
  });
  const active = new Set(campaigns.filter(c => ['rodando','na_fila'].includes(c.status)).map(c => c.id));
  const backlog = open.filter(i => active.has(i.campaign_id)).length;
  const estimate = estimateDispatch({now,count:included.length,sentToday:day?.sent_count,notBefore:day?.next_send_at,backlog});
  // Recibo sem escrita: liga a revisão também aos contatos, telefones e textos realmente vistos.
  const token = stored && createHmac('sha256',stored.preview_nonce).update(JSON.stringify([
    stored.id,stored.revision,stored.mode,filters,template,included,resolved.excluded,
  ])).digest('hex');
  return {...resolved,included,count:included.length,excluded_count:resolved.excluded.length,estimate,
    preview_token:token ?? null,revision:stored?.revision ?? null,now:now.toISOString(),active:active.size,backlog};
}

async function completePreview(tx,at,c) {
  const filters = JSON.parse(c.audience_json);
  const preview = await audiencePreview(tx,at,filters,c.template,c);
  const duplicatePhones = Map.groupBy(preview.included,entry => entry.phone);
  const duplicates = [...duplicatePhones].filter(([,entries]) => entries.length > 1)
    .map(([phone,entries]) => ({phone,account_ids:entries.map(entry => entry.account_id)}));
  const invalidAccounts = new Set(preview.excluded.filter(entry => entry.reason === 'telefone_invalido').map(entry => entry.account_id));
  const invalid_numbers = (await tx.crmContacts.list()).filter(contact => invalidAccounts.has(contact.account_id))
    .map(contact => ({account_id:contact.account_id,contact_id:contact.id,phone:contact.phone}));
  const counts_by_situation = {incluido:preview.count};
  for (const entry of preview.excluded) counts_by_situation[entry.reason] = (counts_by_situation[entry.reason] ?? 0)+1;
  const day = await tx.crmSendDays.get(localDay(at));
  const slots = estimateDispatchSchedule({now:at,count:preview.included.length,sentToday:day?.sent_count,
    notBefore:day?.next_send_at,backlog:preview.backlog});
  const messages = preview.included.map((entry,index) => ({...entry,scheduled_at:slots[index]}));
  const {backlog:_backlog,...visible} = preview;
  const result = {...visible,messages,counts_by_situation,duplicates,invalid_numbers,
    daily_limit:DAILY_LIMIT,sent_today:day?.sent_count ?? 0};
  const approved = [c.id,c.revision,c.mode,filters,c.template,preview.included,preview.excluded,
    preview.missing_billing,duplicates,invalid_numbers,counts_by_situation,DAILY_LIMIT,day?.sent_count ?? 0,
    day?.next_send_at ?? null,preview.backlog];
  return {...result,preview_hash:createHmac('sha256',c.preview_nonce).update(JSON.stringify(approved)).digest('hex')};
}

export function countsFor(items) {
  const counts = {pendente:0,enviando:0,simulado:0,enviado:0,incerto:0,falhou:0,pulado:0};
  for (const item of items) counts[item.status]++;
  return counts;
}
function channelInfo(at,day,channel) {
  return {now:at.toISOString(),server_mode:channel.mode,sent_today:day?.sent_count ?? 0,daily_limit:DAILY_LIMIT,window_open:isWindowOpen(at)};
}
function summarizeItems(items) {
  const pendingItems = items.filter(i => i.status === 'pendente').sort((a,b) => (a.next_attempt_at ?? '').localeCompare(b.next_attempt_at ?? ''));
  return { counts: countsFor(items), total: items.length, next_attempt_at: pendingItems[0]?.next_attempt_at ?? null };
}
function describe(c,summary,day,at,campaigns,channel) {
  const {counts,total,next_attempt_at} = summary;
  const active = ['rodando','na_fila'].includes(c.status);
  const due = [day?.next_send_at,next_attempt_at].filter(Boolean).sort().at(-1);
  const plan = planNext({now:at,hasPending:active && counts.pendente > 0,sentToday:day?.sent_count,notBefore:due});
  const ahead = c.status === 'na_fila' && campaigns.some(r => r.status === 'rodando' || (r.status === 'na_fila' && waitingOrder(r,c) < 0));
  return {...publicDraft(c),...channelInfo(at,day,channel),counts,total,
    next_send_at:ahead ? null : plan.at,wait_reason:ahead ? 'outra_campanha' : plan.action === 'esperar' ? plan.reason : null};
}

export function createCampaignService({storage,now = () => new Date(),channel = createChannel()}) {
  async function create(body,actor) {
    const fields = draftFields(body);
    channel.check(fields.mode);
    const at = now().toISOString();
    const row = await storage.crmCampaigns.create({id:stampId(),...fields,status:'rascunho',preview_nonce:randomBytes(32).toString('hex'),created_by:actor,
      created_date:at,updated_date:at,started_at:null,finished_at:null,run_slot:null,revision:0});
    return publicDraft(row);
  }
  function edit(id,body) {
    const {revision,...input} = plainBody(body);
    return storage.transaction(async tx => {
      const c = await campaign(tx,id);
      assertDraft(c,revision);
      const fields = draftFields({...publicDraftInput(c),...input});
      channel.check(fields.mode);
      return publicDraft(await tx.crmCampaigns.patch(id,{...fields,updated_date:now().toISOString(),revision:revision+1}));
    });
  }
  function preview(body) {
    const {id,revision,audience,template} = plainBody(body);
    rejectUnknown(body,id ? ['id','revision'] : ['audience','template']);
    return storage.transaction(async tx => {
      const c = id ? await campaign(tx,id) : null;
      if (c) assertDraft(c,revision);
      const text = c ? c.template : template === undefined ? '{loja}' : template;
      const error = messageError(text);
      if (error) throw invalid('invalid_template',error);
      const {active:_active,backlog:_backlog,...result} = await audiencePreview(tx,now(),c ? JSON.parse(c.audience_json) : audience,text,c);
      return result;
    });
  }
  function previewFull(id) {
    return storage.transaction(async tx => {
      const c = await campaign(tx,id);
      assertDraft(c,c.revision);
      const {active:_active,...result} = await completePreview(tx,now(),c);
      return result;
    });
  }
  function enqueue(id,body) {
    rejectUnknown(plainBody(body),['revision','preview_token','preview_hash']);
    return storage.transaction(async tx => {
      const c = await campaign(tx,id);
      assertDraft(c,body.revision);
      channel.check(c.mode);
      const at = now();
      const result = c.mode === 'real' ? await completePreview(tx,at,c)
        : await audiencePreview(tx,at,JSON.parse(c.audience_json),c.template,c);
      if (c.mode === 'real' ? result.preview_hash !== body.preview_hash : result.preview_token !== body.preview_token) throw previewAgain();
      if (!result.count) throw conflict('empty_audience','Nenhuma conta disponível para esta campanha.');
      const run = isWindowOpen(at) && !result.active;
      for (const item of result.included) {
        const queued = await tx.crmCampaignItems.create({id:stampId(),campaign_id:id,account_id:item.account_id,account_name:item.account_name,
          contact_id:item.contact_id,phone:item.phone,rendered_text:item.rendered_text,status:'pendente',attempts:0,
          next_attempt_at:at.toISOString(),sent_at:null,result_code:null,external_id:null,open_account_id:item.account_id,send_slot:null});
        await tx.crmEvents.create(eventRow(item.account_id,'disparo_enfileirado','Item entrou na fila de disparos.',
          'sistema',at.toISOString(),{campaign_id:id,item_id:queued.id}));
      }
      return publicDraft(await tx.crmCampaigns.patch(id,{status:run ? 'rodando' : 'na_fila',run_slot:run ? 'canal' : null,
        started_at:run ? at.toISOString() : null,updated_date:at.toISOString(),revision:c.revision+1}));
    });
  }
  function control(id,action) {
    return storage.transaction(async tx => {
      const c = await campaign(tx,id);
      const allowed = {pause:['rodando','na_fila'],resume:['pausada'],cancel:['rascunho','rodando','na_fila','pausada']};
      if (!allowed[action]?.includes(c.status)) throw conflict('invalid_transition','Essa ação não está disponível no estado atual.');
      const at = now(), stamp = at.toISOString();
      let status = action === 'cancel' ? 'cancelada' : 'pausada';
      if (action === 'resume') {
        channel.check(c.mode);
        const peers = await tx.crmCampaigns.list();
        status = isWindowOpen(at) && !peers.some(r => ['rodando','na_fila'].includes(r.status)) ? 'rodando' : 'na_fila';
      }
      if (action === 'cancel') {
        const items = await tx.crmCampaignItems.list({campaign_id:id,status:'pendente'});
        for (const i of items) await tx.crmCampaignItems.patch(i.id,{status:'pulado',result_code:'cancelada',next_attempt_at:null,open_account_id:null});
      }
      return publicDraft(await tx.crmCampaigns.patch(id,{status,run_slot:status === 'rodando' ? 'canal' : null,
        started_at:c.started_at ?? (status === 'rodando' ? stamp : null),finished_at:action === 'cancel' ? stamp : null,
        updated_date:stamp,revision:c.revision+1}));
    });
  }
  async function reconcile(id,itemId,body,actor) {
    rejectUnknown(plainBody(body),['revision','resolution','note']);
    if (!['sent','not_sent'].includes(body.resolution)) throw invalid('invalid_resolution','Confirme se o envio aconteceu ou não.');
    const note = requiredText(body.note,'reconciliation_required','Registre como conferiu o resultado no canal.');
    if (note.length > 500) throw invalid('reconciliation_too_long','A conferência deve ter até 500 caracteres.');
    await storage.transaction(async tx => {
      const c = await campaign(tx,id);
      const item = await tx.crmCampaignItems.get(itemId);
      if (c.revision !== body.revision || c.status !== 'incerta' || item?.campaign_id !== id || item.status !== 'incerto') {
        throw conflict('reconciliation_changed','Abra a campanha e confira o estado atual antes de reconciliar.');
      }
      const items = await tx.crmCampaignItems.list({campaign_id:id});
      const hasPending = items.some(row => row.id !== item.id && pending(row));
      if (body.resolution === 'not_sent') channel.check(c.mode);
      const at = now().toISOString();
      if (body.resolution === 'sent') {
        const dayId = localDay(new Date(c.updated_date));
        const day = await tx.crmSendDays.get(dayId);
        if (day) await tx.crmSendDays.patch(day.id,{sent_count:day.sent_count+1});
        else await tx.crmSendDays.create({id:dayId,local_date:dayId,sent_count:1,next_send_at:null});
      }
      await tx.crmCampaignItems.patch(item.id,body.resolution === 'sent'
        ? {status:'enviado',sent_at:at,result_code:'confirmado_enviado',open_account_id:null,next_attempt_at:null}
        : {status:'pendente',result_code:'confirmado_nao_enviado',open_account_id:item.account_id,next_attempt_at:at});
      const status = body.resolution === 'not_sent' ? 'na_fila' : hasPending ? 'pausada' : 'concluida';
      await tx.crmCampaigns.patch(id,{status,run_slot:null,finished_at:status === 'concluida' ? at : null,updated_date:at,revision:c.revision+1});
      await tx.crmEvents.create(eventRow(item.account_id,'disparo_reconciliado',
        `${body.resolution === 'sent' ? 'Envio incerto confirmado como enviado' : 'Envio incerto confirmado como não enviado'}. Conferência: ${note}`,
        actor,at,{campaign_id:id,item_id:item.id,resolution:body.resolution}));
    });
    return read(id);
  }
  async function read(id, query = {}) {
    return storage.transaction(async tx => {
      const at = now();
      if (!id) {
        rejectUnknown(query,['limit','offset']);
        if (query.offset !== undefined && query.limit === undefined) throw invalid('invalid_page','Informe limit para paginar.');
        if (query.limit !== undefined && (!/^(?:[1-9]|[1-9]\d|100)$/.test(query.limit) || typeof query.limit !== 'string')) throw invalid('invalid_page','Use limit de 1 a 100.');
        if (query.offset !== undefined && (!/^(?:0|[1-9]\d*)$/.test(query.offset) || typeof query.offset !== 'string' || !Number.isSafeInteger(Number(query.offset)))) throw invalid('invalid_page','Use offset não negativo.');
      }
      const day = await tx.crmSendDays.get(localDay(at));
      if (!id) {
        const page = query.limit ? await tx.crmCampaigns.page(Number(query.limit), Number(query.offset ?? 0)) : null;
        const rows = page?.rows ?? await tx.crmCampaigns.list();
        const active = page ? [...await tx.crmCampaigns.list({status:'rodando'}),...await tx.crmCampaigns.list({status:'na_fila'})] : rows;
        const summaries = new Map((await tx.crmCampaignItems.summaries(page ? rows.map(c => c.id) : undefined)).map(row => [row.campaign_id,row]));
        const empty = {counts:countsFor([]),total:0,next_attempt_at:null};
        if (!page) rows.sort((a,b) => waitingOrder(b,a));
        return {...channelInfo(at,day,channel),campaigns:rows.map(c => describe(c,summaries.get(c.id) ?? empty,day,at,active,channel)),
          ...(page ? {total:page.total,next_offset:Number(query.offset ?? 0)+rows.length < page.total ? Number(query.offset ?? 0)+rows.length : null} : {})};
      }
      const c = await tx.crmCampaigns.get(id);
      if (!c) return null;
      const [items,running,queued] = await Promise.all([tx.crmCampaignItems.list({campaign_id:id}),tx.crmCampaigns.list({status:'rodando'}),tx.crmCampaigns.list({status:'na_fila'})]);
      return {...describe(c,summarizeItems(items),day,at,[...running,...queued],channel),items:items.map(({send_slot:_send,open_account_id:_open,...item}) => item)};
    });
  }
  return {create,edit,preview,previewFull,enqueue,control,reconcile,list:query => read(null,query),get:read};
}
function publicDraftInput(c) {
  return {name:c.name,audience:JSON.parse(c.audience_json),template:c.template,mode:c.mode};
}
