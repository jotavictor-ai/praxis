import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { METRICS } from '@/lib/apiShared/contentVocabulary';
import { fortalezaDateKey, fortalezaNowTimeHHMM } from '@/lib/dates';
import { Field } from './ContentPanel';

export const actionTitles = {
  edit: 'Editar ficha', approve: 'Aprovar peça', reject: 'Reprovar peça', 'request-adjustment': 'Pedir ajuste',
  produzido: 'Registrar produção', publicado: 'Registrar publicação', result: 'Resultado da peça', remind: 'Lembrar de revisar',
};
const submitLabels = { approve: 'Confirmar aprovação', reject: 'Confirmar reprovação', 'request-adjustment': 'Confirmar ajuste',
  produzido: 'Confirmar produção', publicado: 'Confirmar publicação', result: 'Salvar resultado', remind: 'Criar tarefa' };
const explanations = {
  approve: 'A Athena poderá registrar o material produzido.',
  reject: 'A peça volta para Pauta. O motivo fica no histórico.',
  'request-adjustment': 'A peça volta para Roteiro com o seu comentário.',
  publicado: 'Use o horário de Fortaleza em que o post entrou no ar.',
  result: 'Registre o alcance e quando você conferiu os números, no horário de Fortaleza.',
  remind: 'A revisão vai aparecer nas suas tarefas, na data e no horário que você escolher.',
};
const inputClass = 'min-h-11 min-w-0 max-w-full text-base sm:text-sm';

function resultInput(fields) {
  const result = { measured_at: fields.measured_at + '-03:00' };
  for (const key of Object.keys(METRICS)) if (fields[key] !== '') result[key] = Number(fields[key]);
  return { result, learning: fields.learning.trim() || null };
}

export default function ActionForm({ action, card, save, busy, cancel, error }) {
  const review = ['approve', 'reject', 'request-adjustment'].includes(action);
  function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (action === 'result') return save(resultInput(fields));
    if (action === 'publicado') fields.published_at += '-03:00';
    save(fields);
  }
  const measured = card.result && new Date(card.result.measured_at);
  return <form onSubmit={submit} className="space-y-5">
    {explanations[action] && <p className="text-sm leading-relaxed text-muted-foreground">{explanations[action]}</p>}
    {review && <Field label={action === 'approve' ? 'Comentário (opcional)' : 'Motivo'}>
      <Textarea name="comment" required={action !== 'approve'} rows={4} className="text-base sm:text-sm"/>
    </Field>}
    {action === 'produzido' && <Field label="Link do material produzido"><Input name="produced_url" type="url" required placeholder="https://" className={inputClass}/></Field>}
    {action === 'publicado' && <>
      <Field label="Link da publicação"><Input name="published_url" type="url" required placeholder="https://" className={inputClass}/></Field>
      <Field label="Data e hora da publicação"><Input name="published_at" type="datetime-local" required className={inputClass}/></Field>
    </>}
    {action === 'result' && <>
      <div className="grid grid-cols-2 gap-3">
        {Object.entries(METRICS).map(([key, label]) => <Field key={key} label={label}>
          <Input name={key} type="number" inputMode={key === 'seguidores_no_periodo' ? undefined : 'numeric'}
            required={key === 'alcance'} step="1" min={key === 'seguidores_no_periodo' ? undefined : 0}
            defaultValue={card.result?.[key]} className={inputClass}/>
        </Field>)}
      </div>
      <Field label="Data e hora da medição"><Input name="measured_at" type="datetime-local" required className={inputClass}
        defaultValue={measured ? fortalezaDateKey(measured) + 'T' + fortalezaNowTimeHHMM(measured) : undefined}/></Field>
      <Field label="Aprendizado"><Textarea name="learning" defaultValue={card.learning} rows={3} className="text-base sm:text-sm"/></Field>
    </>}
    {action === 'remind' && <div className="grid grid-cols-2 gap-3">
      <Field label="Data da revisão"><Input name="date" type="date" required defaultValue={card.target_date} className={inputClass}/></Field>
      <Field label="Horário da revisão"><Input name="time" type="time" required className={inputClass}/></Field>
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap justify-end gap-3">
      <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={cancel}>Cancelar</Button>
      <Button type="submit" className="min-h-11 rounded-full" disabled={busy}>{busy ? 'Salvando…' : submitLabels[action]}</Button>
    </div>
  </form>;
}
