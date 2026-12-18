import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { stamp } from '@/lib/crmCampaignView';
import { Link } from 'react-router-dom';
import { ExternalLink, Pencil, Plus, UserPlus } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { failureMessage } from '@/lib/apiFailure';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { ActionsDue, FreshTag, Read, SmallButton, cnpjText, dayName, money, monthName, phoneText, place } from './CrmBits';

function Section({title,action,children}) {
  return <section className="space-y-2 border-t border-border pt-4"><div className="flex flex-wrap items-center justify-between gap-2">
    <h3 className="text-base font-semibold">{title}</h3>{action}</div>{children}</section>;
}
function History({account}) {
  const [period,setPeriod] = useState(account.freshness.last_purchase ?? account.history.at(-1).period);
  const h = account.history.find(m => m.period === period);
  const current = period === account.history.at(-1).period;
  const max = Math.max(1,...account.history.map(m => m.amount_cents ?? 0));
  return <Section title="Histórico de compras">
    <div aria-hidden className="flex h-16 items-end gap-1">{account.history.map(m =>
      <div key={m.period} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-1">
        <div title={monthName(m.period)+' · '+money(m.amount_cents)} className={m.amount_cents == null ? 'h-3 rounded-sm border border-dashed border-muted-foreground/60' : m.amount_cents > 0 ? 'min-h-1 rounded-sm bg-primary/80' : 'h-1 bg-muted-foreground/60'}
          style={m.amount_cents > 0 ? {height:(m.amount_cents/max*74)+'%'} : undefined}/>
        <span className="text-center text-[10px] text-muted-foreground">{m.period.slice(5)}</span>
      </div>)}</div>
    <p className="text-xs text-muted-foreground">Cheia indica compra. A linha indica mês sem compra. O contorno indica mês sem dado.</p>
    <div className="flex flex-wrap items-center gap-2 text-sm"><label htmlFor="crm-mes-compra">Ver mês</label>
      <select id="crm-mes-compra" value={period} onChange={e => setPeriod(e.target.value)} className="h-11 rounded-lg border border-border bg-card px-3">{account.history.map(m =>
        <option key={m.period} value={m.period}>{monthName(m.period)}</option>)}</select></div>
    <p className="text-sm">{h.source ? (h.source === 'demanda' ? 'Demanda' : 'Faturado')+' · '+(h.amount_cents === null ? 'Sem dado de valor' : money(h.amount_cents))
      : 'Sem dado de '+(current ? 'faturado' : 'demanda')+' para esta conta neste mês.'}</p>
    {account.purchases.filter(p => p.period === period && p.source !== h.source).map(p =>
      <p key={p.id} className="text-xs text-muted-foreground">{p.source === 'faturado' ? 'Faturado informado' : 'Demanda informada'} · {money(p.amount_cents)}</p>)}
  </Section>;
}
function Timeline({rows}) {
  return <ol className="divide-y divide-border">{rows.map(e => {
    const action = e.kind === 'proxima_acao' && JSON.parse(e.payload_json ?? 'null');
    return <li key={e.id} className="space-y-1 py-2"><p className="whitespace-pre-wrap break-words text-sm">{e.summary}</p>
      {action?.next && <p className="text-sm">{action.next.title} · {dayName(action.next.due)}</p>}
      {action?.previous && <p className="text-xs text-muted-foreground">Antes, {action.previous.title} · {dayName(action.previous.due)}</p>}
      <p className="text-xs text-muted-foreground">{new Date(e.created_at).toLocaleString('pt-BR',{timeZone:'America/Fortaleza',dateStyle:'short',timeStyle:'short'})} · {e.actor === 'joao' ? 'Jota' : e.actor === 'ana' ? 'A.N.A.' : e.actor}</p></li>;
  })}</ol>;
}

export default function CrmSheet({id,close,edit,readOnly = false}) {
  const q = useQuery({queryKey:['crm','account',id],queryFn:() => praxisApi.crm.account(id),enabled:Boolean(id)});
  const a = q.data, qc = useQueryClient();
  const done = useMutation({mutationFn:() => praxisApi.crm.done(id,{revision:a.revision}),onSuccess:() => qc.invalidateQueries({queryKey:['crm']})});
  const dispatches = a?.dispatches ?? [], responses = a?.responses ?? [];
  const open = (type,contact) => edit?.({type,account:a,contact});
  const canEdit = !readOnly && Boolean(edit);
  const support = a ? [['Apoio',a.support_name],['Status do apoio',a.support_status],['Comprador',a.buyer_name],['Situação Opella',a.opella_status],['Cautela',a.caution_note]] : [];
  return <Sheet open={Boolean(id)} onOpenChange={v => { if (!v) close(); }}>
    <SheetContent side="right" className="w-full max-w-none overflow-y-auto bg-background px-4 pb-8 sm:w-[min(640px,94vw)] sm:max-w-[640px] sm:px-6 [&>button]:min-h-11 [&>button]:min-w-11">
      <SheetHeader className="pr-10 text-left"><SheetTitle className="break-words text-left text-2xl">{a?.name ?? 'Ficha da conta'}</SheetTitle>
        <SheetDescription className="text-left">{a ? [place(a),cnpjText(a.cnpj)].filter(Boolean).join(' · ') : 'Dados da conta'}</SheetDescription></SheetHeader>
      <Read query={q} what="a ficha">{a && <div className="mt-3 space-y-5 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2"><FreshTag state={a.freshness.state}/><span className="text-sm text-muted-foreground">{a.kind === 'lead' ? 'Lead' : 'Cliente'}{a.in_portfolio ? ' · Na carteira' : ''}</span>
          {canEdit && <SmallButton className="ml-auto" onClick={() => open('cadastro')}><Pencil aria-hidden/>Editar cadastro</SmallButton>}</div>
        <section className="space-y-2 rounded-xl border border-primary/25 bg-primary/[0.04] p-4"><h3 className="font-semibold">Próxima ação</h3>
          <ActionsDue account={a}/>{canEdit && <div className="flex flex-wrap gap-2"><SmallButton onClick={() => open('acao')}>{a.next_action_title ? 'Alterar ação' : 'Marcar retorno'}</SmallButton>
          {a.next_action_title && <SmallButton disabled={done.isPending} onClick={() => done.mutate()}>Feito</SmallButton>}</div>}{done.isError && <p role="alert" className="text-sm">{failureMessage(done.error, 'Não foi possível concluir a ação.')}</p>}</section>
        <Section title="Contatos" action={canEdit && a.contacts.length > 0 ? <SmallButton onClick={() => open('contato')}><Plus aria-hidden/>Adicionar contato</SmallButton> : null}>
          {a.contacts.length ? a.contacts.map(c => <div key={c.id} className="border-b border-border py-2 last:border-0">
            <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{c.name || 'Contato sem nome'}</strong>
              {c.is_primary === 1 && <span className="text-xs text-primary">Principal</span>}{c.blocked === 1 && <span className="text-xs text-muted-foreground">Bloqueado</span>}</div>
            {c.role && <p className="text-sm text-muted-foreground">{c.role}</p>}
            <div className="flex flex-wrap items-center gap-x-4 text-sm"><a className="inline-flex min-h-11 items-center text-primary" href={'tel:'+c.phone}>{phoneText(c.phone)}</a>
              {!c.blocked && <a className="inline-flex min-h-11 items-center gap-1 text-primary" href={'https://wa.me/'+c.phone.slice(1)} target="_blank" rel="noreferrer">WhatsApp <ExternalLink className="size-3"/></a>}
              {canEdit && <SmallButton onClick={() => open('contato',c)}>Editar contato</SmallButton>}</div></div>)
            : <PraxisEmptyState compact data-testid="crm-contatos-vazio" icon={UserPlus}
                title="Nenhum contato cadastrado"
                description="Adicione um contato para ter o telefone à mão nesta ficha."
                actionLabel={canEdit ? 'Adicionar contato' : undefined} onAction={canEdit ? () => open('contato') : undefined} />}</Section>
        <Section title="Disparos e respostas">
          {dispatches.length + responses.length > 0 ? <ol className="divide-y divide-border">
            {[...dispatches.map(i => ({id:i.id,at:i.sent_at,label:i.status === 'incerto' ? 'Resultado incerto' : i.status === 'simulado' ? 'Disparo simulado' : 'Disparo enviado',text:i.rendered_text})),
              ...responses.map(i => ({id:i.id,at:i.received_at,label:i.outcome === 'parar' ? 'Pedido para parar' : 'Resposta recebida',text:i.text}))]
              .sort((x,y) => y.at.localeCompare(x.at)).map(i => <li key={i.id} className="space-y-1 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2"><strong className="text-sm">{i.label}</strong>
                  <time dateTime={i.at} className="text-xs text-muted-foreground">{stamp(i.at)}</time></div>
                <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{i.text}</p></li>)}
          </ol> : <p className="text-sm text-muted-foreground">Esta conta ainda não tem disparos ou respostas.</p>}
        </Section>
        <History key={a.id} account={a}/>
        <Section title="Etiquetas" action={canEdit ? <SmallButton onClick={() => open('etiquetas')}>Editar etiquetas</SmallButton> : null}><div className="flex flex-wrap gap-2">
          {a.tags.length ? a.tags.map(tag => <span key={tag} className="rounded-full bg-muted px-3 py-1 text-sm">{tag}</span>) : <span className="text-sm text-muted-foreground">Sem etiquetas.</span>}</div></Section>
        {support.some(([,v]) => v) && <Section title="Dados da carteira"><dl className="grid grid-cols-2 gap-3">{support.filter(([,v]) => v).map(([k,v]) =>
          <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="text-sm">{v}</dd></div>)}</dl></Section>}
        <Section title="Notas" action={canEdit ? <SmallButton onClick={() => open('nota')}>Adicionar nota</SmallButton> : null}>
          {a.notes && <p className="whitespace-pre-wrap text-sm">{a.notes}</p>}
          {a.timeline.filter(e => e.kind === 'nota').map(e => <p key={e.id} className="whitespace-pre-wrap text-sm">{e.summary}</p>)}
          {!a.notes && !a.timeline.some(e => e.kind === 'nota') && <p className="text-sm text-muted-foreground">Nenhuma nota registrada.</p>}</Section>
        <Section title="Cliente em Negócios" action={canEdit ? <SmallButton onClick={() => open('vinculo')}>{a.biz_client ? 'Alterar vínculo' : 'Vincular cliente'}</SmallButton> : null}>
          {a.biz_client ? <Link className="inline-flex min-h-11 items-center gap-2 text-sm text-primary" to={'/negocios?cliente='+encodeURIComponent(a.biz_client.id)}>{a.biz_client.name}<ExternalLink className="size-4"/></Link> :
            <p className="text-sm text-muted-foreground">Nenhum cliente vinculado.</p>}</Section>
        <Section title="Linha do tempo"><Timeline rows={a.timeline}/></Section>
      </div>}</Read>
    </SheetContent></Sheet>;
}
