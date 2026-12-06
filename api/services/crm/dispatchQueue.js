import { localDay } from '../../lib/crmFreshness.js';
import { isWindowOpen, paceMs, planNext } from '../../lib/crmDispatch.js';
import { waitingOrder } from './campaigns.js';
import { phoneNumber } from './fields.js';
import { eventRow } from './fields.js';

const LEASE_MS = 30000;
const MAX_ATTEMPTS = 3;
const timestamp = n => new Date(n).toISOString();
const live = i => ['pendente','enviando'].includes(i.status);
const maskPhone = phone => phone.slice(0,3)+'*'.repeat(Math.max(0,phone.length-5))+phone.slice(-2);
const safeCode = code => typeof code === 'string' && /^(?:http_[1-5]\d\d|canal_sem_resposta|simulacao_local|telefone_invalido)$/.test(code) ? code : 'outro';

async function finishCampaign(tx,c,items,id,at) {
  if (c.status !== 'cancelada' && !items.some(i => i.id !== id && live(i))) {
    await tx.crmCampaigns.patch(c.id,{status:'concluida',run_slot:null,finished_at:at,updated_date:at,revision:c.revision+1});
  }
}

async function recover(tx,item,at) {
  const c = await tx.crmCampaigns.get(item.campaign_id);
  const items = await tx.crmCampaignItems.list({campaign_id:c.id});
  const cancelled = c.status === 'cancelada';
  // O canal não oferece consulta de recibo. Uma tentativa real interrompida precisa de conferência.
  const retry = !cancelled && c.mode === 'simulado' && item.attempts < MAX_ATTEMPTS;
  const uncertain = c.mode === 'real';
  await tx.crmCampaignItems.patch(item.id,{status:uncertain ? 'incerto' : retry ? 'pendente' : cancelled ? 'pulado' : 'falhou',
    next_attempt_at:retry ? at : null,send_slot:null,open_account_id:retry ? item.account_id : null,
    result_code:uncertain ? 'resultado_incerto' : cancelled ? 'cancelada' : 'reserva_expirada'});
  if (uncertain) await tx.crmCampaigns.patch(c.id,{status:'incerta',run_slot:null,updated_date:at,revision:c.revision+1});
  else if (!retry) await finishCampaign(tx,c,items,item.id,at);
}

export function createDispatchRunner({storage,now = () => new Date(),random = Math.random,channel,
  logAttempt = row => console.info(JSON.stringify(row))}) {
  async function reserve(tx) {
    const at = now(), stamp = at.toISOString();
    const [sending] = await tx.crmCampaignItems.list({status:'enviando'});
    if (sending) {
      if (sending.next_attempt_at > stamp) return {at:sending.next_attempt_at};
      await recover(tx,sending,stamp);
      return {at:stamp};
    }
    let [c] = await tx.crmCampaigns.list({status:'rodando'});
    if (!c) {
      [c] = (await tx.crmCampaigns.list({status:'na_fila'})).sort(waitingOrder);
      if (!c) return {};
      if (!isWindowOpen(at)) return planNext({now:at});
    }
    const items = await tx.crmCampaignItems.list({campaign_id:c.id});
    const item = items.filter(i => i.status === 'pendente').sort((a,b) =>
      (a.next_attempt_at ?? '').localeCompare(b.next_attempt_at ?? '') || a.account_name.localeCompare(b.account_name,'pt-BR',{sensitivity:'base'})
      || a.account_id.localeCompare(b.account_id) || a.id.localeCompare(b.id))[0];
    if (!item) {
      await finishCampaign(tx,c,items,null,stamp);
      return {at:stamp};
    }
    const day = await tx.crmSendDays.get(localDay(at));
    const due = [day?.next_send_at,item.next_attempt_at].filter(Boolean).sort().at(-1);
    const plan = planNext({now:at,sentToday:day?.sent_count,notBefore:due});
    const contact = plan.action === 'enviar' ? await tx.crmContacts.get(item.contact_id) : null;
    if (c.mode === 'real' && channel.mode !== 'real') {
      await tx.crmCampaigns.patch(c.id,{status:'pausada',run_slot:null,updated_date:stamp,revision:c.revision+1});
      return {at:stamp};
    }
    if (c.status === 'na_fila') {
      c = await tx.crmCampaigns.patch(c.id,{status:'rodando',started_at:c.started_at ?? stamp,run_slot:'canal',updated_date:stamp,revision:c.revision+1});
    }
    if (plan.action === 'esperar') return plan;
    if (!contact || contact.blocked || contact.account_id !== item.account_id || phoneNumber(contact.phone) !== item.phone) {
      await tx.crmCampaignItems.patch(item.id,{status:'pulado',next_attempt_at:null,open_account_id:null,
        result_code:contact?.blocked ? 'bloqueado' : 'contato_alterado'});
      await finishCampaign(tx,c,items,item.id,stamp);
      return {at:stamp};
    }
    const claimed = await tx.crmCampaignItems.patch(item.id,{status:'enviando',attempts:item.attempts+1,send_slot:'canal',
      next_attempt_at:timestamp(+at+LEASE_MS)});
    return {item:claimed,mode:c.mode,day:localDay(at)};
  }

  async function releaseBeforeSend(claim) {
    // O commit pode atravessar o fechamento da janela. Nenhum adaptador foi chamado ainda.
    await storage.transaction(async tx => {
      const c = await tx.crmCampaigns.get(claim.item.campaign_id);
      const item = await tx.crmCampaignItems.get(claim.item.id);
      if (item.status !== 'enviando' || item.attempts !== claim.item.attempts) return;
      const cancelled = c.status === 'cancelada';
      await tx.crmCampaignItems.patch(item.id,{status:cancelled ? 'pulado' : 'pendente',attempts:item.attempts-1,
        send_slot:null,open_account_id:cancelled ? null : item.account_id, next_attempt_at:cancelled ? null : now().toISOString(),
        result_code:cancelled ? 'cancelada' : null});
    });
  }

  function record(claim,answer) {
    return storage.transaction(async tx => {
      const [c,items,day] = await Promise.all([tx.crmCampaigns.get(claim.item.campaign_id),
        tx.crmCampaignItems.list({campaign_id:claim.item.campaign_id}),tx.crmSendDays.get(claim.day)]);
      const i = items.find(row => row.id === claim.item.id);
      if (i.status !== 'enviando' || i.attempts !== claim.item.attempts) return null;
      const at = now(), stamp = at.toISOString(), delivered = ['enviado','simulado'].includes(answer.status);
      const uncertain = c.mode === 'real' && ['repetir','incerto'].includes(answer.status);
      const retry = c.mode === 'simulado' && answer.status === 'repetir' && i.attempts < MAX_ATTEMPTS && c.status !== 'cancelada';
      const status = uncertain ? 'incerto' : retry ? 'pendente' : answer.status === 'repetir' ? 'falhou' : answer.status;
      const fields = {sent_count:(day?.sent_count ?? 0)+Number(delivered),next_send_at:timestamp(+at+paceMs(random))};
      if (day) await tx.crmSendDays.patch(day.id,fields);
      else await tx.crmSendDays.create({id:claim.day,local_date:claim.day,...fields});
      await tx.crmCampaignItems.patch(i.id,{status,send_slot:null,open_account_id:retry ? i.account_id : null,
        sent_at:delivered ? stamp : null,result_code:uncertain ? 'resultado_incerto' : answer.code,external_id:answer.external_id ?? null,
        next_attempt_at:retry ? timestamp(+at+30000*i.attempts) : null});
      const attempt = {event:'crm_dispatch_attempt',at:stamp,campaign_id:c.id,item_id:i.id,mode:c.mode,
        phone_masked:maskPhone(i.phone),attempt:i.attempts,status:answer.status,item_status:status,
        code:safeCode(answer.code)};
      await tx.crmEvents.create(eventRow(i.account_id,'disparo_tentativa',`Tentativa de disparo: ${status}.`,
        'sistema',stamp,attempt));
      if (uncertain) await tx.crmCampaigns.patch(c.id,{status:'incerta',run_slot:null,updated_date:stamp,revision:c.revision+1});
      else if (!retry) await finishCampaign(tx,c,items,i.id,stamp);
      return attempt;
    });
  }

  return async function run(signal) {
    if (signal?.aborted) return null;
    const claim = await storage.transaction(reserve);
    if (!claim.item) return claim.at ?? null;
    const instant = now();
    // Uma pausa longa do processo pode ter deixado a reserva expirar nas mãos de outro relógio.
    if (instant.toISOString() >= claim.item.next_attempt_at) return instant.toISOString();
    if (signal?.aborted || !isWindowOpen(instant) || localDay(instant) !== claim.day) {
      await releaseBeforeSend(claim);
      return planNext({now:instant}).at;
    }
    const answer = await channel.send(claim.mode,claim.item,signal);
    const attempt = await record(claim,answer);
    if (attempt) {
      try { logAttempt(attempt); } catch { /* o log externo não muda o resultado já gravado */ }
    }
    return now().toISOString();
  };
}

export function createDispatchClock({forEachOwnerAsync,run,now,maxSleep = 60000}) {
  let timer, busy, controller, wakeRequested, lastRun = null;
  function schedule(ms) {
    clearTimeout(timer);
    if (controller && !controller.signal.aborted) timer = setTimeout(tick,ms).unref();
  }
  function tick() {
    if (busy || !controller || controller.signal.aborted) return;
    lastRun = now().toISOString();
    let delay = maxSleep;
    busy = forEachOwnerAsync('disparos',async () => {
      const at = await run(controller.signal);
      if (at) delay = Math.min(delay,Math.max(0,Date.parse(at)-Number(now())));
    }).catch(() => {}).finally(() => {
      busy = null;
      schedule(wakeRequested ? 0 : delay);
      wakeRequested = false;
    });
  }
  return {
    lastRunAt() { return lastRun; },
    start() { if (!controller) { controller = new AbortController(); schedule(0); } },
    wake() { if (busy) wakeRequested = true; else schedule(0); },
    async stop() { clearTimeout(timer); controller?.abort(); await busy; controller = null; },
  };
}
