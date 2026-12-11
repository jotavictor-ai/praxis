import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Clock3, ListChecks, LockKeyhole, Plus, Radio } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { PraxisEmptyState, SectionHeading, StatTile } from '@/components/layout/PraxisPage';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { apiError, campaignStates, itemStates, stamp, waitLabel } from '@/lib/crmCampaignView';
import { isDemoUser } from '@/lib/demoUser';
import { Read, SmallButton } from './CrmBits';
import CampaignWizard from './CampaignWizard';

const crm = praxisApi.crm;
const active = c => ['rodando','na_fila'].includes(c.status);
const actionLabels = {pause:'Pausar',resume:'Retomar',cancel:'Cancelar'};
const actionHelp = {pause:'Os itens pendentes esperam até você retomar.',resume:'Os itens pendentes seguem a janela, o ritmo e o limite do dia.',
  cancel:'Os itens pendentes serão pulados. O histórico ficará na campanha. Essa ação é definitiva.'};

const CAMPAIGN_TONES = {
  rodando: 'gold',
  na_fila: 'info',
  concluida: 'success',
  pausada: 'neutral',
  incerta: 'warning',
  cancelada: 'danger',
  rascunho: 'neutral',
};

function StateTag({status}) {
  return <StatusBadge tone={CAMPAIGN_TONES[status] || 'neutral'} className="shrink-0">{campaignStates[status]}</StatusBadge>;
}

function ModeBadge({ mode }) {
  const real = mode === 'real';
  return (
    <StatusBadge tone={real ? 'danger' : 'info'} dot className="shrink-0">
      {real ? 'Real' : 'Simulação segura'}
    </StatusBadge>
  );
}

function CampaignDetail({id,back,edit,openAccount}) {
  const [action,setAction] = useState(null), [limit,setLimit] = useState(20);
  const [reconcile,setReconcile] = useState(null), [reconcileNote,setReconcileNote] = useState('');
  const qc = useQueryClient();
  const detail = useQuery({queryKey:['crm','campaign',id],queryFn:() => crm.campaign(id),
    refetchInterval:q => q.state.data && active(q.state.data) ? 1300 : false});
  const mutation = useMutation({mutationFn:type => crm.campaignAction(id,type,{}),onSuccess:() => qc.invalidateQueries({queryKey:['crm']})});
  const reconciliation = useMutation({mutationFn:({itemId,resolution,revision,note}) => crm.reconcileCampaignItem(id,itemId,{revision,resolution,note}),
    onSuccess:() => { setReconcile(null); setReconcileNote(''); qc.invalidateQueries({queryKey:['crm']}); }});
  const c = detail.data;
  const done = c ? c.total-c.counts.pendente-c.counts.enviando-c.counts.incerto : 0;
  const message = c && waitLabel(c);
  return <section className="min-w-0 space-y-3">
    <SmallButton onClick={back}><ArrowLeft aria-hidden/>Campanhas</SmallButton>
    <Read query={detail} what="os itens da campanha">{c && <>
      <div className="praxis-panel min-w-0 space-y-4 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="praxis-title min-w-0 break-words text-xl font-semibold sm:text-2xl">{c.name}</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <ModeBadge mode={c.mode} />
            <StateTag status={c.status} />
          </div>
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{c.mode === 'simulado' ? 'Progresso da simulação' : 'Progresso dos envios'}</span><strong className="tabular-nums">{done} de {c.total}</strong></div>
        <progress aria-label="Progresso da campanha" className="block h-2 w-full overflow-hidden rounded-full bg-muted accent-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary" value={done} max={c.total || 1}/>
        {c.status === 'incerta' ? <div data-testid="crm-uncertain-stop" role="status" className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning/[0.08] p-3 text-sm">
          <LockKeyhole aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground"/>
          <div><strong className="font-semibold text-warning-foreground">Resultado incerto: a fila está travada.</strong>
            <p className="mt-1 text-muted-foreground">Confira no canal se a mensagem saiu antes de confirmar. Reenfileirar sem essa conferência pode causar envio duplicado.</p></div>
        </div> : message && <p className="flex items-center gap-2 text-sm" aria-live="polite"><Clock3 aria-hidden className="size-4 shrink-0 text-primary"/>{message}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile label="Envios hoje" value={c.sent_today+'/'+c.daily_limit}/>
          <StatTile label="Janela de envio" value={c.window_open ? 'Aberta' : 'Fechada'} tone={c.window_open ? 'success' : undefined}/>
          <StatTile label="Pendentes" value={c.counts.pendente}/>
          <StatTile label="Simulados" value={c.counts.simulado} tone="info"/>
        </div>
        <p className="text-xs tabular-nums text-muted-foreground">Em andamento {c.counts.enviando} · Enviados {c.counts.enviado} · Incertos {c.counts.incerto} · Falhas {c.counts.falhou} · Pulados {c.counts.pulado}</p>
        <div className="flex flex-wrap gap-2">
          {c.status === 'rascunho' && <SmallButton onClick={() => edit(c)}>Editar rascunho</SmallButton>}
          {Object.keys(actionLabels).filter(type => type === 'resume' ? c.status === 'pausada' : type === 'pause' ? active(c) : ['rascunho','rodando','na_fila','pausada'].includes(c.status)).map(type =>
            <SmallButton key={type} disabled={mutation.isPending} onClick={() => setAction(type)}>{actionLabels[type]}</SmallButton>)}</div>
        {mutation.error && <p role="alert" className="text-sm text-destructive">{apiError(mutation.error)}</p>}
      </div>
      {c.items.length > 0 && <section className="space-y-2 pt-2"><SectionHeading title="Itens da campanha" count={c.total}/>
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card px-4">{c.items.slice(0,limit).map(i => <li key={i.id} className="py-2">
          <div className="flex min-w-0 items-center justify-between gap-3"><button type="button" onClick={() => openAccount(i.account_id)} className="min-h-11 min-w-0 text-left text-sm font-semibold hover:underline [overflow-wrap:anywhere]">{i.account_name}</button>
            <span className="shrink-0 text-xs text-muted-foreground">{itemStates[i.status]}</span></div>
          <p className="whitespace-pre-wrap pb-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{i.rendered_text}</p>
          {i.sent_at && <time dateTime={i.sent_at} className="text-xs tabular-nums text-muted-foreground">{stamp(i.sent_at)}</time>}
          {i.status === 'incerto' && <div className="flex flex-wrap gap-2 pt-2">
            <SmallButton onClick={() => setReconcile({itemId:i.id,resolution:'sent'})}>Confirmar enviado</SmallButton>
            <SmallButton onClick={() => setReconcile({itemId:i.id,resolution:'not_sent'})}>Confirmar não enviado e reenfileirar</SmallButton>
          </div>}
          {i.result_code === 'bloqueado' && <span className="text-xs">Contato bloqueado</span>}
        </li>)}</ul>
        {limit < c.total && <SmallButton onClick={() => setLimit(limit+30)}>Mostrar mais itens</SmallButton>}
      </section>}
      <AlertDialog open={Boolean(action)} onOpenChange={open => { if (!open) setAction(null); }}>
        <AlertDialogContent className="w-[calc(100%-2rem)] rounded-2xl border-border sm:rounded-2xl">
          <AlertDialogHeader><AlertDialogTitle>{actionLabels[action]} a campanha?</AlertDialogTitle><AlertDialogDescription>{actionHelp[action]}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel className="min-h-11 rounded-full">Voltar</AlertDialogCancel>
            <AlertDialogAction className="min-h-11 rounded-full" onClick={() => mutation.mutate(action)}>{actionLabels[action]} campanha</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={Boolean(reconcile)} onOpenChange={open => { if (!open) setReconcile(null); }}>
        <AlertDialogContent className="w-[calc(100%-2rem)] rounded-2xl border-border sm:rounded-2xl">
          <AlertDialogHeader><AlertDialogTitle>Conferir resultado no canal</AlertDialogTitle>
            <AlertDialogDescription>Verifique o envio no canal antes de {reconcile?.resolution === 'sent' ? 'confirmar que saiu' : 'reenfileirar uma nova tentativa'}.</AlertDialogDescription>
          </AlertDialogHeader>
          <label className="space-y-1 text-sm">Como você conferiu?
            <textarea value={reconcileNote} onChange={event => setReconcileNote(event.target.value)} maxLength={500} className="mt-1 min-h-20 w-full rounded-lg border border-border bg-card p-2" />
          </label>
          {reconciliation.error && <p role="alert" className="text-sm text-destructive">{apiError(reconciliation.error)}</p>}
          <AlertDialogFooter><AlertDialogCancel className="min-h-11 rounded-full">Voltar</AlertDialogCancel>
            <AlertDialogAction disabled={!reconcileNote.trim() || reconciliation.isPending} className="min-h-11 rounded-full"
              onClick={event => { event.preventDefault(); reconciliation.mutate({...reconcile,note:reconcileNote,revision:c.revision}); }}>Confirmar decisão</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>}</Read>
  </section>;
}

export default function CrmCampaigns({id,select,openAccount}) {
  const { user } = useAuth();
  const isDemo = isDemoUser(user);
  const [wizard,setWizard] = useState(null);
  const list = useQuery({queryKey:['crm','campaigns'],queryFn:crm.campaigns,
    refetchInterval:q => !id && !wizard && q.state.data?.campaigns.some(active) ? 2000 : false});
  const data = list.data;
  const isRealChannel = data?.server_mode === 'real' && !isDemo;
  const create = () => setWizard({initial:null});
  return <div className="min-w-0 space-y-4">
    {isRealChannel ? (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-3.5 py-2.5 text-sm">
        <div className="flex min-w-0 items-center gap-2.5">
          <Radio aria-hidden className="size-4 shrink-0 text-destructive" />
          <p className="min-w-0 text-foreground">
            <strong className="font-semibold">Canal real ativo:</strong> campanhas marcadas como reais saem pelo WhatsApp na janela configurada.
          </p>
        </div>
        <StatusBadge tone="danger" dot>Real</StatusBadge>
      </div>
    ) : (
      <div className="sticky top-14 z-10 flex flex-wrap items-start justify-between gap-2.5 rounded-xl border border-info/30 bg-card px-3.5 py-3 text-sm shadow-elev-1 lg:top-0">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <LockKeyhole aria-hidden className="mt-0.5 size-4 shrink-0 text-info-foreground" />
          <p className="min-w-0">
            <strong className="font-semibold">Envio real travado:</strong>{' '}
            {isDemo
              ? 'conta em modo demonstração. Nenhuma mensagem externa é enviada pelo servidor.'
              : 'nada sai pelo WhatsApp. Tudo aqui é simulação até o João ativar.'}
          </p>
        </div>
        <StatusBadge tone={isDemo ? 'ai' : 'info'} dot>
          {isDemo ? 'Modo demonstração' : 'Simulação segura'}
        </StatusBadge>
      </div>
    )}
    {wizard ? <CampaignWizard initial={wizard.initial} serverMode={isDemo ? 'simulado' : data?.server_mode} onClose={() => setWizard(null)} onQueued={value => { setWizard(null); select(value); }}/>
      : id ? <CampaignDetail key={id} id={id} edit={c => setWizard({initial:c})} back={() => select(null)} openAccount={openAccount}/>
      : <Read query={list} what="as campanhas">{data && <section className="space-y-4">
        <SectionHeading title="Campanhas" count={data.campaigns.length} trailing={data.campaigns.length > 0 &&
          <Button className="min-h-11 rounded-full px-4" onClick={create}><Plus aria-hidden/>Nova campanha</Button>}/>
        {data.campaigns.length === 0 ? <PraxisEmptyState icon={ListChecks} title="Nenhuma campanha por aqui" description="Escolha quem entra na fila e confira a mensagem de cada conta antes de simular."
          tone="gold" actionLabel="Nova campanha" onAction={create}/>
          : <ul className="divide-y divide-border rounded-2xl border border-border bg-card">{data.campaigns.map(c =>
            <li key={c.id}><button type="button" onClick={() => select(c.id)} className="flex min-h-14 w-full items-center justify-between gap-3 p-4 text-left hover:bg-muted/40">
              <span className="min-w-0"><strong className="block break-words text-base">{c.name}</strong><span className="text-xs text-muted-foreground">{c.mode === 'simulado' ? 'Simulação segura' : 'Envio real'} · {c.total} {c.total === 1 ? 'conta' : 'contas'}</span></span>
              <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5"><ModeBadge mode={c.mode}/><StateTag status={c.status}/><ChevronRight aria-hidden className="size-4 text-muted-foreground"/></span>
            </button></li>)}</ul>}
      </section>}</Read>}
  </div>;
}
