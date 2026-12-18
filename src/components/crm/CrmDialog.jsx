import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { failureMessage } from '@/lib/apiFailure';
import { localDay } from '@/lib/apiShared/crmFreshness';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Read, SmallButton } from './CrmBits';

const titles = {novo:'Novo lead',cadastro:'Editar cadastro',acao:'Marcar retorno',etiquetas:'Editar etiquetas',contato:'Adicionar contato',nota:'Adicionar nota',vinculo:'Vincular cliente'};
const labels = {novo:'Criar conta',cadastro:'Salvar cadastro',acao:'Salvar retorno',etiquetas:'Salvar etiquetas',contato:'Salvar contato',nota:'Salvar nota',vinculo:'Salvar vínculo'};
const selectClass = 'block h-11 w-full rounded-lg border border-input bg-background px-3 text-sm';
function Field({title,name,defaultValue,...props}) {
  return <label className="block space-y-1 text-sm"><span>{title}</span><Input name={name} defaultValue={defaultValue ?? ''} className="min-h-11" {...props}/></label>;
}
function Check({name,title,value}) {
  return <label className="flex min-h-11 items-center gap-2 text-sm"><input className="size-4 accent-primary" name={name} type="checkbox" defaultChecked={Boolean(value)}/>{title}</label>;
}
function Registration({a}) {
  return <><Field title="Nome da conta" name="name" defaultValue={a?.name} required autoFocus/>
    <div className="grid gap-3 sm:grid-cols-2"><Field title="Cidade" name="city" defaultValue={a?.city}/><Field title="UF" name="state" defaultValue={a?.state} maxLength={2}/></div>
    <Field title="CNPJ" name="cnpj" defaultValue={a?.cnpj} inputMode="numeric"/>
    <div className="grid gap-3 sm:grid-cols-2"><Field title="Telefone da conta" name="phone" type="tel" defaultValue={a?.phone}/>
      <Field title="E-mail" name="email" type="email" defaultValue={a?.email}/></div>
    <div className="space-y-1 text-sm"><label htmlFor="crm-tipo">Tipo de conta</label><select id="crm-tipo" name="kind" className={selectClass} defaultValue={a?.kind ?? 'lead'}><option value="lead">Lead</option><option value="cliente">Cliente</option></select></div>
    <Check name="in_portfolio" title="Faz parte da carteira atual" value={a?.in_portfolio}/></>;
}
function LinkField({account}) {
  const query = useQuery({queryKey:['business','clients'],queryFn:() => praxisApi.business.clients.list()});
  return <Read query={query} what="os clientes de Negócios">{query.data && <div className="space-y-1 text-sm"><label htmlFor="crm-cliente-negocio">Cliente em Negócios</label>
    <select id="crm-cliente-negocio" name="biz_client_id" className={selectClass} defaultValue={account.biz_client_id ?? ''}><option value="">Sem vínculo</option>
      {query.data.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}</Read>;
}

export default function CrmDialog({dialog,onClose,onCreated}) {
  const {type,account:a,contact:c} = dialog, qc = useQueryClient();
  const [error,setError] = useState(''), flight = useRef(false);
  const mutation = useMutation({
    mutationFn:async ({values:v,remove}) => {
      const api = praxisApi.crm, version = {revision:a?.revision};
      if (type === 'novo' || type === 'cadastro') {
        const fields = {name:v.name,city:v.city || null,state:v.state || null,cnpj:v.cnpj || null,phone:v.phone || null,email:v.email || null,kind:v.kind,in_portfolio:Boolean(v.in_portfolio)};
        return a ? api.patch(a.id,{...fields,...version}) : api.create(fields);
      }
      if (type === 'acao') return api.action(a.id,{title:v.title,due:v.due,...version});
      if (type === 'etiquetas') return api.patch(a.id,{tags:v.tags.split(',').map(s => s.trim()).filter(Boolean),...version});
      if (type === 'nota') return api.note(a.id,{text:v.note,...version});
      if (type === 'vinculo') {
        if (!Object.hasOwn(v,'biz_client_id')) throw Error('Aguarde a leitura dos clientes.');
        return api.link(a.id,{biz_client_id:v.biz_client_id || null,...version});
      }
      const contactData = {name:v.name || null,phone:v.phone,role:v.role || null,blocked:Boolean(v.blocked),is_primary:Boolean(v.is_primary),...version};
      if (remove) return api.deleteContact(c.id,version);
      return c ? api.editContact(c.id,contactData) : api.addContact(a.id,contactData);
    },
    onSuccess:async result => { await qc.invalidateQueries({queryKey:['crm']}); onClose(); if (type === 'novo') onCreated(result.id); },
    onError:err => { setError(failureMessage(err, 'Não foi possível salvar. Confira os campos e tente novamente.')); if (err.status === 409) qc.invalidateQueries({queryKey:['crm']}); },
    onSettled:() => { flight.current = false; },
  });
  const run = variables => { if (!flight.current) { flight.current = true; setError(''); mutation.mutate(variables); } };
  const title = c ? 'Editar contato' : type === 'acao' && a?.next_action_title ? 'Alterar retorno' : titles[type];
  const [confirmRemove,setConfirmRemove] = useState(false);
  return <Dialog open onOpenChange={v => { if (!v && !flight.current) onClose(); }}>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border-border bg-card p-5 [&>button]:min-h-11 [&>button]:min-w-11">
      <DialogHeader className="pr-8 text-left"><DialogTitle>{title}</DialogTitle><DialogDescription>{a?.name ?? 'Cadastre uma conta para acompanhar seus próximos contatos.'}</DialogDescription></DialogHeader>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); run({values:Object.fromEntries(new FormData(e.currentTarget))}); }}>
        {(type === 'novo' || type === 'cadastro') && <Registration a={a}/>}
        {type === 'acao' && <><Field title="Próxima ação" name="title" defaultValue={a.next_action_title} required autoFocus/>
          <Field title="Data de retorno" name="due" type="date" defaultValue={a.next_action_due ?? localDay(new Date())} required/></>}
        {type === 'etiquetas' && <Field title="Etiquetas separadas por vírgula" name="tags" defaultValue={a.tags.join(', ')} aria-describedby="crm-tags-ajuda"/>}
        {type === 'etiquetas' && <p id="crm-tags-ajuda" className="text-xs text-muted-foreground">Até 12 etiquetas, com até 30 caracteres cada.</p>}
        {type === 'nota' && <label className="block space-y-1 text-sm"><span>Nota</span><Textarea name="note" required autoFocus/></label>}
        {type === 'contato' && <><Field title="Nome" name="name" defaultValue={c?.name}/><Field title="Telefone com DDD" name="phone" type="tel" defaultValue={c?.phone} required/>
          <Field title="Papel na conta" name="role" defaultValue={c?.role}/><Check title="Contato principal" name="is_primary" value={c?.is_primary}/>
          <Check title="Contato bloqueado" name="blocked" value={c?.blocked}/></>}
        {type === 'vinculo' && <LinkField account={a}/>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <SmallButton disabled={mutation.isPending} onClick={onClose}>Cancelar</SmallButton>
          <Button type="submit" disabled={mutation.isPending} className="min-h-11 rounded-full">{labels[type]}</Button></div>
        {c && <button type="button" disabled={mutation.isPending} className="min-h-11 text-sm text-muted-foreground underline" onClick={() =>
          confirmRemove ? run({values:{},remove:true}) : setConfirmRemove(true)}>{confirmRemove ? 'Confirmar exclusão do contato' : 'Excluir contato'}</button>}
      </form>
    </DialogContent></Dialog>;
}
