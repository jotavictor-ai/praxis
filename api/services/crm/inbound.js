import { createHash } from 'node:crypto';
import { localDay } from '../../lib/crmFreshness.js';
import { wantsToStop } from '../../lib/crmDispatch.js';
import { taskRow } from '../../storage/contract.js';
import { nextSort } from '../routine/affinity.js';
import { invalid, isDate, plainBody, rejectUnknown, requiredText } from '../business/rules.js';
import { eventRow, newContact, phoneNumber, stampId } from './fields.js';

const actor = 'whatsapp-control';
export function crmInbound(storage,now) {
  return async function receive(body) {
    rejectUnknown(plainBody(body),['external_id','phone','text','received_at']);
    const external_id = requiredText(body.external_id,'missing_id','Informe o identificador da mensagem.');
    const id = createHash('sha256').update(external_id).digest('hex');
    const phone = phoneNumber(body.phone);
    if (!phone) throw invalid('invalid_phone','Informe um telefone válido com DDD.');
    const text = requiredText(body.text,'missing_text','Informe o texto da resposta.');
    if (typeof body.received_at !== 'string' || !isDate(body.received_at.slice(0,10))
      || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(body.received_at)
      || !Number.isFinite(Date.parse(body.received_at))) throw invalid('invalid_time','Informe a data e o fuso da resposta.');
    const received_at = new Date(body.received_at).toISOString();
    return storage.transaction(async tx => {
      const existing = await tx.crmInbound.get(id);
      if (existing) return {id,outcome:'duplicado',account_id:existing.account_id,campaign_item_id:existing.campaign_item_id};
      const [contacts,accountsByPhone,items] = await Promise.all([
        tx.crmContacts.list({phone}),tx.crmAccounts.list({phone}),tx.crmCampaignItems.list({phone}),
      ]);
      const sorted = contacts.sort((a,b) => b.is_primary-a.is_primary || a.id.localeCompare(b.id));
      const ids = new Set([...sorted.map(c => c.account_id),...accountsByPhone.map(a => a.id)]);
      const last = items.filter(i => ids.has(i.account_id) && i.sent_at && i.sent_at <= received_at)
        .sort((a,b) => b.sent_at.localeCompare(a.sent_at) || b.id.localeCompare(a.id))[0];
      const account_id = last?.account_id ?? [...ids][0] ?? null;
      const account = account_id && await tx.crmAccounts.get(account_id);
      const instant = now(), at = instant.toISOString(), today = localDay(instant);
      const outcome = !account ? 'sem_conta' : wantsToStop(text) ? 'parar' : 'tarefa';
      const receipt = {id,external_id,phone,text,received_at,account_id,campaign_item_id:last?.id ?? null,outcome};
      const payload = {inbound_id:id,campaign_item_id:receipt.campaign_item_id};
      if (outcome === 'tarefa') {
        const [top,slot] = await Promise.all([tx.tasks.maxSort(),tx.tasks.nextRow()]);
        const task = taskRow({id:stampId(),title:'Responder '+account.name+': '+[...text.replace(/\s+/g,' ')].slice(0,80).join(''),
          description:'Conta do CRM: /crm?conta='+encodeURIComponent(account_id)+'\n\n'+text,
          date:today,category:'trabalho',source:'crm',sort_order:nextSort(top)},instant);
        await tx.tasks.createAt(task,slot);
        if (!account.next_action_title) await tx.crmAccounts.patch(account_id,{next_action_title:'Responder',next_action_due:today,
          revision:account.revision+1,updated_date:at});
        await tx.crmEvents.create(eventRow(account_id,'resposta','Resposta recebida. Tarefa criada para hoje.',actor,at,{...payload,task_id:task.id}));
      } else if (outcome === 'parar') {
        // Um telefone pode pertencer a várias contas. O pedido vale para aquele destino em todas elas.
        const accounts = await Promise.all([...ids].map(i => tx.crmAccounts.get(i)));
        for (const c of contacts) if (!c.blocked) await tx.crmContacts.patch(c.id,{blocked:1,updated_date:at});
        for (const a of accounts.filter(Boolean)) {
          if (!contacts.some(c => c.account_id === a.id)) await tx.crmContacts.create(newContact(a.id,{phone,blocked:1},at));
          await tx.crmAccounts.patch(a.id,{revision:a.revision+1,updated_date:at});
          await tx.crmEvents.create(eventRow(a.id,'parar','O contato pediu para parar. Telefone bloqueado.',actor,at,payload));
        }
      }
      await tx.crmInbound.create(receipt);
      return {id,outcome,account_id,campaign_item_id:receipt.campaign_item_id};
    });
  };
}
