import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, Clock3, ListChecks, UsersRound } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SectionHeading } from '@/components/layout/PraxisPage';
import { MESSAGE_LIMIT, messageError } from '@/lib/apiShared/crmMessage';
import { apiError, estimateLabel, excludedReasons } from '@/lib/crmCampaignView';
import { Read, SmallButton } from './CrmBits';

const crm = praxisApi.crm;
const primary = 'praxis-touch-target min-h-11 rounded-full px-5';
const panel = 'praxis-panel min-w-0 space-y-4 rounded-2xl p-4 sm:p-6';
const choices = {carteira:'Na carteira',nao_positivou:'Não positivou no mês',esfriou:'Esfriou'};
const steps = ['Público','Mensagem','Prévia'];

function Steps({step}) {
  return <ol aria-label="Etapas da campanha" className="flex flex-wrap gap-x-4 gap-y-1 border-b border-border pb-3 text-sm">
    {steps.map((label,i) => <li key={label} aria-current={i === step ? 'step' : undefined}
      className={'inline-flex items-center gap-1.5 '+(i === step ? 'font-semibold text-primary' : 'text-muted-foreground')}>
      {i < step ? <Check className="size-4" aria-hidden/> : <span className="font-mono text-xs">{i+1}.</span>}{label}</li>)}
  </ol>;
}

function Preview({data}) {
  const [limit,setLimit] = useState(3);
  return <div className="min-w-0 space-y-4">
    <div className="flex items-start gap-3 rounded-xl bg-muted/60 p-3"><Clock3 aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground"/>
      <div><p className="text-xs text-muted-foreground">Previsão da fila</p><p className="text-sm font-medium">{estimateLabel(data)}</p></div></div>
    <div><h4 className="font-semibold">Mensagens por conta <span className="text-muted-foreground">({data.count})</span></h4>
      <ul className="divide-y divide-border">{data.included.slice(0,limit).map(r => <li key={r.account_id} className="space-y-1 py-3 [overflow-wrap:anywhere]">
        <p className="text-sm font-semibold">{r.account_name}</p><p className="whitespace-pre-wrap text-sm text-muted-foreground">{r.rendered_text}</p>
      </li>)}</ul>
      {limit < data.count && <SmallButton onClick={() => setLimit(limit+30)}>Mostrar mais mensagens</SmallButton>}
    </div>
    {data.excluded_count > 0 && <details className="border-t border-border">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Contas de fora ({data.excluded_count})</summary>
      <ul className="divide-y divide-border">{data.excluded.map(r => <li key={r.account_id} className="flex flex-wrap justify-between gap-1 py-2 text-sm [overflow-wrap:anywhere]">
        <span>{r.account_name}</span><span className="text-muted-foreground">{excludedReasons[r.reason]}</span></li>)}</ul></details>}
  </div>;
}

export default function CampaignWizard({initial,serverMode,onClose,onQueued}) {
  const [saved,setSaved] = useState(initial);
  const [name,setName] = useState(initial?.name ?? '');
  const [filters,setFilters] = useState(initial?.audience.filter(f => !f.startsWith('etiqueta:')) ?? ['carteira']);
  const [tag,setTag] = useState(initial?.audience.filter(f => f.startsWith('etiqueta:')).map(f => f.slice('etiqueta:'.length)).join(', ') ?? '');
  const allowReal = serverMode === 'real';
  const [template,setTemplate] = useState(initial?.template ?? ''), [mode,setMode] = useState(allowReal && initial?.mode === 'real' ? 'real' : 'simulado');
  const [step,setStep] = useState(0), [preview,setPreview] = useState(null);
  const editor = useRef(null), qc = useQueryClient();
  const audience = [...filters,...tag.split(',').map(s => s.trim()).filter(Boolean).map(s => 'etiqueta:'+s)];
  const live = useQuery({queryKey:['crm','audience',audience],queryFn:() => crm.previewCampaign({audience}),enabled:audience.length > 0 && step === 0,retry:false});
  const prepare = useMutation({mutationFn:async () => {
    const input = {name:name.trim(),audience,template,mode: allowReal ? mode : 'simulado'};
    const draft = saved ? await crm.editCampaign(saved.id,{...input,revision:saved.revision}) : await crm.createCampaign(input);
    setSaved(draft);
    qc.invalidateQueries({queryKey:['crm','campaigns']});
    return crm.previewCampaign({id:draft.id,revision:draft.revision});
  },onSuccess:data => { setPreview(data); setStep(2); }});
  const enqueue = useMutation({mutationFn:() => crm.campaignAction(saved.id,'enqueue',{revision:preview.revision,preview_token:preview.preview_token}),
    onSuccess:c => { qc.invalidateQueries({queryKey:['crm']}); onQueued(c.id); }});
  function back() {
    prepare.reset(); enqueue.reset(); setStep(step-1);
  }
  function insert(variable) {
    const el = editor.current, start = el.selectionStart, end = el.selectionEnd;
    setTemplate(template.slice(0,start)+variable+template.slice(end));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start+variable.length,start+variable.length); });
  }
  const editorError = messageError(template);
  const busy = prepare.isPending || enqueue.isPending;
  const next = step === 0 ? <Button className={primary} disabled={!name.trim() || !audience.length || !live.data?.count || live.isError} onClick={() => setStep(1)}>Escrever mensagem<ArrowRight aria-hidden/></Button>
    : step === 1 ? <Button className={primary} disabled={Boolean(editorError) || busy} onClick={() => prepare.mutate()}>{busy ? 'Preparando prévia…' : 'Ver prévia'}<ArrowRight aria-hidden/></Button>
    : <Button className={primary} disabled={!preview.count || busy} onClick={() => enqueue.mutate()}><ListChecks aria-hidden/>{busy ? 'Enfileirando…' : mode === 'real' ? 'Colocar na fila (real)' : 'Colocar na fila (simulação)'}</Button>;
  return <section className="min-w-0 space-y-4">
    <SectionHeading title={initial ? 'Editar rascunho' : 'Nova campanha'} trailing={<SmallButton disabled={busy} onClick={onClose}>Voltar às campanhas</SmallButton>}/>
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1.8fr)_minmax(220px,0.8fr)]">
      <aside className="praxis-panel order-first flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl px-4 py-3 lg:order-last lg:block lg:space-y-3 lg:p-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><UsersRound className="size-4" aria-hidden/>Público da campanha</div>
        {audience.length ? <Read query={live} what="a contagem do público">{(preview && step === 2 || live.data) && <div aria-live="polite" className="flex items-baseline gap-2 lg:block">
          <p className="praxis-stat-value text-lg lg:text-2xl">{step === 2 ? preview.count : live.data.count} <span className="text-base">contas</span></p>
          <p className="text-xs text-muted-foreground lg:mt-1">{step === 2 ? preview.excluded_count : live.data.excluded_count} de fora</p>
          {live.data?.missing_billing && <p className="mt-2 text-xs">O faturado do mês ainda não chegou.</p>}</div>}</Read> : <p className="text-sm">Escolha um filtro para contar as contas.</p>}
        <div className="hidden space-y-1 border-t border-border pt-3 text-sm text-muted-foreground lg:block"><p>Segunda a sábado, das 08h às 18h.</p><p>De 1 a 2 s entre mensagens. Até 200 por dia.</p></div>
      </aside>
      <div className={panel}>
        <Steps step={step}/>
        {step === 0 && <>
          <label className="block space-y-1 text-sm font-medium"><span>Nome da campanha</span><Input className="h-11" value={name} onChange={e => setName(e.target.value)} placeholder="Retorno da semana"/></label>
          <fieldset className="space-y-2"><legend className="text-sm font-medium">Quem entra na campanha?</legend>
            <p className="text-xs text-muted-foreground">Cada conta precisa atender a todos os filtros escolhidos.</p>
            <div className="flex flex-wrap gap-2">{Object.entries(choices).map(([key,label]) =>
              <Button key={key} type="button" variant="outline" aria-pressed={filters.includes(key)}
                className={'min-h-11 rounded-full px-3 '+(filters.includes(key) ? 'border-primary/45 bg-primary/10 text-primary' : '')}
                onClick={() => setFilters(filters.includes(key) ? filters.filter(f => f !== key) : [...filters,key])}>{label}</Button>)}</div>
          </fieldset>
          <label className="block space-y-1 text-sm"><span>Etiqueta (opcional)</span><Input className="h-11" value={tag} onChange={e => setTag(e.target.value)} placeholder="Separe etiquetas por vírgula"/></label>
          {allowReal && <label className="block text-sm">Modo da campanha<select className="mt-1 block h-11 rounded-xl border bg-card px-3" value={mode} onChange={e => setMode(e.target.value)}><option value="simulado">Simulação</option><option value="real">Envio real</option></select></label>}
        </>}
        {step === 1 && <>
          <label htmlFor="crm-mensagem" className="block font-medium">Texto da mensagem</label>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">{['{nome}','{loja}'].map(v => <SmallButton key={v} aria-label={'Inserir '+v} onClick={() => insert(v)}>{v}</SmallButton>)}</div>
            <Textarea id="crm-mensagem" ref={editor} value={template} onChange={e => setTemplate(e.target.value)} rows={5}
              aria-describedby="crm-contador crm-erro-mensagem" aria-invalid={Boolean(template && editorError)} placeholder="Escreva o que você quer dizer à carteira."/>
            <p id="crm-contador" className="text-xs tabular-nums text-muted-foreground">{[...template].length} caracteres no editor. Até {MESSAGE_LIMIT} por conta após preencher os nomes.</p>
            <p id="crm-erro-mensagem" aria-live="polite" className="text-sm text-destructive">{template && editorError}</p>
          </div></>}
        {step === 2 && <Preview data={preview}/>}
        {(prepare.error || enqueue.error) && <p role="alert" className="text-sm text-destructive">{apiError(prepare.error || enqueue.error)}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          {step > 0 && <SmallButton className="mr-auto" disabled={busy} onClick={back}><ArrowLeft aria-hidden/>Voltar</SmallButton>}{next}
        </div>
      </div>

    </div>
  </section>;
}
