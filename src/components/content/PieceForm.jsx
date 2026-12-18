import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FORMATS, ORIGINS, PROFILES } from '@/lib/apiShared/contentVocabulary';
import { Field, selectClass } from './ContentPanel';

const inputClass = 'min-h-11 min-w-0 text-base sm:text-sm';
const CHANNEL_SUGGESTIONS = ['Instagram', 'TikTok', 'YouTube', 'LinkedIn', 'Newsletter'];
const DEMO_PROFILES = ['demo.rotina', 'demo.negocios'];

export default function PieceForm({ card, profile, defaultDate = '', clientMode = false, isDemo = false, save, busy, error, cancel }) {
  function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of Object.keys(fields)) fields[key] = fields[key].trim() || null;
    if (clientMode && !isDemo) {
      if (!fields.profile) fields.profile = 'Instagram';
      if (!card) fields.origin = 'joao';
    }
    if (isDemo && !card && !fields.origin) {
      fields.origin = 'joao';
    }
    save(fields);
  }

  const demoOptions = card?.profile && !DEMO_PROFILES.includes(card.profile)
    ? [card.profile, ...DEMO_PROFILES]
    : DEMO_PROFILES;

  return <form className="space-y-5" onSubmit={submit}>
    <Field label="Título"><Input name="title" required defaultValue={card?.title} className={inputClass}/></Field>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {isDemo ? (
        <Field label="Canal"><select name="profile" className={selectClass} defaultValue={card?.profile || demoOptions[0]}>
          {demoOptions.map(p => <option key={p} value={p}>{p}</option>)}
        </select></Field>
      ) : clientMode ? (
        <Field label="Canal">
          <Input name="profile" required list="praxis-content-channels" defaultValue={card?.profile || profile || 'Instagram'} placeholder="Instagram, TikTok..." className={inputClass}/>
        </Field>
      ) : (
        <Field label="Perfil"><select name="profile" className={selectClass} defaultValue={card?.profile || profile || PROFILES[0]}>
          {PROFILES.map(p => <option key={p} value={p}>@{p}</option>)}
        </select></Field>
      )}
      <Field label="Formato"><select name="format" className={selectClass} defaultValue={card?.format || 'reels'}>
        {Object.entries(FORMATS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></Field>
      {!clientMode && !isDemo ? (
        <Field label="Origem"><select name="origin" className={selectClass} defaultValue={card?.origin || 'joao'}>
          {Object.entries(ORIGINS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></Field>
      ) : null}
      <Field label={clientMode ? 'Data no calendário' : 'Data alvo'}>
        <Input name="target_date" type="date" defaultValue={card?.target_date || defaultDate || ''} className={inputClass}/>
      </Field>
    </div>
    {clientMode && !isDemo ? (
      <datalist id="praxis-content-channels">
        {CHANNEL_SUGGESTIONS.map(ch => <option key={ch} value={ch}/>)}
      </datalist>
    ) : null}
    <Field label="Link de referência"><Input type="url" name="reference_url" defaultValue={card?.reference_url} placeholder="https://" className={inputClass}/></Field>
    <Field label="Roteiro ou legenda"><Textarea name="script_text" defaultValue={card?.script_text} rows={4} className="text-base sm:text-sm"/></Field>
    {!clientMode ? (
      <Field label="Link do roteiro"><Input type="url" name="script_url" defaultValue={card?.script_url} placeholder="https://" className={inputClass}/></Field>
    ) : null}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap justify-end gap-3">
      <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={cancel}>Cancelar</Button>
      <Button type="submit" className="min-h-11 rounded-full" disabled={busy}>
        {busy ? 'Salvando…' : card ? 'Salvar alterações' : clientMode ? 'Criar post' : 'Criar peça'}
      </Button>
    </div>
  </form>;
}
