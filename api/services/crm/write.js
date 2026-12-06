import { BusinessError, invalid, isDate, plainBody, rejectUnknown, requiredText } from '../business/rules.js';
import { accountFields, contactFields, eventRow, newAccount, newContact, publicAccount, publicContact } from './fields.js';

const missing = () => new BusinessError(404,'not_found','Esse registro não foi encontrado.');
function checkRevision(row, revision, required = false) {
  if (!required && revision === undefined) return;
  if (!Number.isSafeInteger(revision) || revision < 0) throw invalid('revision_required','Informe a revisão da conta.');
  if (row.revision !== revision) throw new BusinessError(409,'REVISION_CHANGED','A conta mudou. Abra a ficha novamente.',{current_revision:row.revision});
}

export function crmWrites(storage, now) {
  const timestamp = () => now().toISOString();
  // A alteração da ficha e o evento sempre pertencem à mesma transação e revisão.
  async function change(tx, row, fields, kind, summary, actor, payload, at) {
    const updated = await tx.crmAccounts.patch(row.id,{...fields,revision:row.revision+1,updated_date:at});
    await tx.crmEvents.create(eventRow(row.id,kind,summary,actor,at,payload));
    return publicAccount(updated);
  }
  function edit(id, body, actor, make, required = false) {
    const {revision,...input} = plainBody(body);
    return storage.transaction(async tx => {
      const row = await tx.crmAccounts.get(id);
      if (!row) throw missing();
      checkRevision(row,revision,required);
      const plan = await make(row,input,tx);
      if (!plan) return publicAccount(row);
      return change(tx,row,plan.fields,plan.kind,plan.summary,actor,plan.payload,timestamp());
    });
  }
  function contact(id, body, actor, method) {
    const {revision,...input} = plainBody(body);
    const fields = contactFields(input);
    return storage.transaction(async tx => {
      const old = method === 'create' ? null : await tx.crmContacts.get(id);
      if (method !== 'create' && !old) throw missing();
      const accountId = old?.account_id ?? id;
      const row = await tx.crmAccounts.get(accountId);
      if (!row) throw missing();
      checkRevision(row,revision);
      const peers = fields.is_primary ? await tx.crmContacts.list({account_id:accountId}) : [];
      const at = timestamp();
      let result = null;
      if (method === 'create') {
        if (!fields.phone) throw invalid('invalid_phone','Informe um telefone com DDD.');
        result = await tx.crmContacts.create(newContact(accountId,fields,at));
      } else if (method === 'patch') {
        result = await tx.crmContacts.patch(id,{...fields,updated_date:at});
      } else await tx.crmContacts.remove(id);
      for (const c of peers) if (c.is_primary && c.id !== result?.id) await tx.crmContacts.patch(c.id,{is_primary:0,updated_date:at});
      const label = {create:'Contato adicionado.',patch:'Contato atualizado.',remove:'Contato removido.'}[method];
      await change(tx,row,{},'atualizado',label,actor,{contact_id:result?.id ?? id},at);
      return result ? publicContact(result) : {removed:true};
    });
  }
  return {
    create: (body,actor) => storage.transaction(async tx => {
      const fields = accountFields(body);
      if (!fields.name) throw invalid('name_required','Informe o nome da conta.');
      const at = timestamp(), row = newAccount(fields,at);
      await tx.crmAccounts.create(row);
      await tx.crmEvents.create(eventRow(row.id,'atualizado','Conta criada.',actor,at));
      return publicAccount(row);
    }),
    patch: (id,body,actor) => edit(id,body,actor,(row,input) => {
      const fields = accountFields(input);
      const keys = Object.keys(fields).filter(k => row[k] !== fields[k]);
      if (!keys.length) return null;
      const tags = keys.includes('tags_json');
      return {fields,kind:tags ? 'etiqueta' : 'atualizado',summary:tags ? 'Etiquetas atualizadas.' : 'Cadastro atualizado.',payload:{fields:keys}};
    },true),
    action: (id,body,actor) => edit(id,body,actor,(row,input) => {
      rejectUnknown(input,['title','due']);
      const title = requiredText(input.title,'title_required','Dê um título à próxima ação.');
      if (!isDate(input.due)) throw invalid('invalid_date','Escolha uma data válida para a ação.');
      return {fields:{next_action_title:title,next_action_due:input.due},kind:'proxima_acao',
        summary:row.next_action_title ? 'Próxima ação substituída.' : 'Próxima ação marcada.',
        payload:{previous:row.next_action_title ? {title:row.next_action_title,due:row.next_action_due} : null,next:{title,due:input.due}}};
    }),
    done: (id,body,actor) => edit(id,body,actor,(row,input) => {
      rejectUnknown(input,[]);
      if (!row.next_action_title) return null;
      return {fields:{next_action_title:null,next_action_due:null},kind:'acao_feita',summary:row.next_action_title,
        payload:{due:row.next_action_due}};
    }),
    note: (id,body,actor) => edit(id,body,actor,(_row,input) => {
      rejectUnknown(input,['text']);
      return {fields:{},kind:'nota',summary:requiredText(input.text,'note_required','Escreva a nota.')};
    }),
    link: (id,body,actor) => edit(id,body,actor,async (row,input,tx) => {
      rejectUnknown(input,['biz_client_id']);
      const clientId = input.biz_client_id;
      if (clientId !== null && (typeof clientId !== 'string' || !clientId || !await tx.bizClients.get(clientId))) {
        throw invalid('invalid_biz_client','Escolha um cliente existente em Negócios.');
      }
      if (clientId === row.biz_client_id) return null;
      return {fields:{biz_client_id:clientId},kind:'vinculo_negocio',summary:clientId ? 'Cliente vinculado em Negócios.' : 'Vínculo com Negócios removido.',
        payload:{previous:row.biz_client_id,biz_client_id:clientId}};
    }),
    contact,
  };
}
