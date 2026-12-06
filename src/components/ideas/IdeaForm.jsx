import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { IDEA_STATUS_LABELS, IDEA_STATUSES } from '@/lib/ideas';

/** Form leve — sem hora, prioridade alta nem data obrigatória */
export default function IdeaForm({ onSubmit, onCancel, initial = {}, isSaving, saveFailed }) {
  const [form, setForm] = useState({
    title: initial.title || '',
    description: initial.description || '',
    idea_status: initial.idea_status || 'capturada',
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isSaving || !form.title.trim()) return;
    onSubmit({
      title: form.title.trim(),
      description: form.description?.trim() || '',
      category: 'ideias',
      priority: 'low',
      status: 'pending',
      source: 'manual_idea',
      idea_status: form.idea_status,
      date: null,
      time: null,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="idea-title" className="text-sm text-muted-foreground">O que você quer lembrar?</label>
        <Input
          id="idea-title"
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          placeholder="Ex.: App de checklist para farmácias pequenas"
          className="mt-1"
          autoFocus
        />
      </div>
      <div>
        <label htmlFor="idea-description" className="text-sm text-muted-foreground">Contexto (opcional)</label>
        <Textarea
          id="idea-description"
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Por que surgiu, próximo passo em mente, links…"
          rows={3}
          className="mt-1"
        />
      </div>
      {initial.id && (
        <div>
          <label htmlFor="idea-status" className="text-sm text-muted-foreground">Status</label>
          <Select value={form.idea_status} onValueChange={(v) => setForm({ ...form, idea_status: v })}>
            <SelectTrigger id="idea-status" className="mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              {IDEA_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>{IDEA_STATUS_LABELS[s]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {saveFailed && <p role="alert" className="text-sm text-amber-200">Não deu para salvar a ideia. Tente novamente.</p>}
      <div className="flex gap-2 justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
        <Button type="submit" disabled={isSaving}>Salvar ideia</Button>
      </div>
    </form>
  );
}