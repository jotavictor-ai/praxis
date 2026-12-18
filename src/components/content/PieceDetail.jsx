import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ExternalLink, FileText, Link2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SectionRead } from '@/components/shared/SectionRead';
import { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import { praxisApi } from '@/api/praxisClient';
import { failureMessage } from '@/lib/apiFailure';
import { FORMATS, SIMPLE_STAGES, STAGES, simpleStageOf } from '@/lib/apiShared/contentVocabulary';
import { displayDate, simpleStageColor } from '@/lib/content';
import { buildSectionRead } from '@/lib/readState';
import { cn } from '@/lib/utils';
import ContentPanel, { Field } from './ContentPanel';
import ContentPraxiaBox from './ContentPraxiaBox';
import PieceForm from './PieceForm';
import PieceInfo from './PieceInfo';
import PieceActions from './PieceActions';
import ActionForm, { actionTitles } from './ActionForm';

function ClientQuickResultForm({ card, busy, onSave }) {
  const [views, setViews] = useState(card.result?.alcance ?? '');
  const [comments, setComments] = useState(card.result?.comentarios ?? '');
  const [learning, setLearning] = useState(card.learning ?? '');

  useEffect(() => {
    setViews(card.result?.alcance ?? '');
    setComments(card.result?.comentarios ?? '');
    setLearning(card.learning ?? '');
  }, [card.id, card.revision, card.result?.alcance, card.result?.comentarios, card.learning]);

  function submit(event) {
    event.preventDefault();
    if (busy) return;
    onSave({
      expected_revision: card.revision,
      views: views === '' ? null : Number(views),
      comments: comments === '' ? null : Number(comments),
      learning: learning.trim() || null,
    });
  }

  return (
    <section className="space-y-3 rounded-2xl border border-border/70 bg-card/55 p-4" data-testid="client-quick-result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="praxis-card-title text-base text-foreground">Resultado anotado (opcional)</h3>
        <span className="text-xs text-muted-foreground">Preencha se quiser acompanhar</span>
      </div>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Visualizações">
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={views}
              onChange={e => setViews(e.target.value)}
              placeholder="Ex.: 840"
              className="min-h-11 text-base sm:text-sm"
            />
          </Field>
          <Field label="Comentários">
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={comments}
              onChange={e => setComments(e.target.value)}
              placeholder="Ex.: 14"
              className="min-h-11 text-base sm:text-sm"
            />
          </Field>
        </div>
        <Field label="O que funcionou">
          <Textarea
            rows={2}
            value={learning}
            onChange={e => setLearning(e.target.value)}
            placeholder="Anote uma observação curta sobre este post"
            className="text-base sm:text-sm"
          />
        </Field>
        <div className="flex justify-end">
          <Button type="submit" variant="outline" className="min-h-11 rounded-full px-4" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar resultado'}
          </Button>
        </div>
      </form>
    </section>
  );
}

function ClientPieceDetailBody({ card, isDemo, busy, onSimpleStage, onSaveDate, onQuickResult, onEdit, error }) {
  const activeSimple = simpleStageOf(card.stage);
  const [dateValue, setDateValue] = useState(card.target_date || '');

  useEffect(() => {
    setDateValue(card.target_date || '');
  }, [card.id, card.target_date]);

  const scriptText = typeof card.script_text === 'string' && card.script_text.trim() ? card.script_text.trim() : null;

  return (
    <div className="space-y-5">
      {/* 4 etapas visuais */}
      <section className="space-y-3 rounded-2xl border border-border/70 bg-card/55 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="praxis-card-title text-base text-foreground">Etapa</h3>
          <span className="text-xs text-muted-foreground">Toque para mudar</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Etapas do post">
          {Object.entries(SIMPLE_STAGES).map(([key, label]) => {
            const active = activeSimple === key;
            const color = simpleStageColor(key);
            return (
              <button
                key={key}
                type="button"
                disabled={busy}
                aria-pressed={active}
                onClick={() => { if (!active) onSimpleStage(key); }}
                className={cn(
                  'flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'border-primary/70 bg-primary/15 text-foreground'
                    : 'border-border bg-background/50 text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                )}
              >
                <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                {label}
              </button>
            );
          })}
        </div>

        {/* Data no calendário */}
        <div className="flex flex-wrap items-end gap-2 border-t border-border/70 pt-3">
          <div className="min-w-0 flex-1">
            <Field label="Data no calendário">
              <Input
                type="date"
                value={dateValue}
                onChange={e => setDateValue(e.target.value)}
                className="min-h-11 text-base sm:text-sm"
              />
            </Field>
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 rounded-full px-4"
            disabled={busy || (dateValue || null) === (card.target_date || null)}
            onClick={() => onSaveDate(dateValue || null)}
          >
            <CalendarDays className="size-4" aria-hidden />
            Salvar dia
          </Button>
        </div>
      </section>

      {/* PraxIA: ideia e roteiro como rascunho */}
      <ContentPraxiaBox card={card} isDemo={isDemo} />

      {/* Roteiro e referências */}
      <section className="space-y-3 rounded-2xl border border-border/70 bg-card/55 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="praxis-card-title text-base text-foreground">Roteiro ou legenda</h3>
          {card.actions?.edit ? (
            <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full px-3.5" disabled={busy} onClick={onEdit}>
              <Pencil className="size-3.5" aria-hidden />
              Editar post
            </Button>
          ) : null}
        </div>
        {scriptText ? (
          <div className="space-y-1.5 rounded-xl border border-border/80 bg-background/60 p-3.5" data-testid="card-script-text">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <FileText className="size-3.5" aria-hidden />
              Texto salvo
            </p>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{scriptText}</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum roteiro escrito ainda. Edite o post ou peça um rascunho à PraxIA.</p>
        )}
        {card.reference_url ? (
          <a
            href={card.reference_url}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/50 px-3 py-2 text-sm font-medium text-foreground hover:border-primary/40"
          >
            <span className="flex items-center gap-2"><Link2 className="size-4 text-muted-foreground" aria-hidden />Abrir referência</span>
            <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden />
          </a>
        ) : null}
      </section>

      <ClientQuickResultForm card={card} busy={busy} onSave={onQuickResult} />

      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

export default function PieceDetail({ id, close, readOnly = false, clientMode = false, isDemo = false }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['content', 'card', id], queryFn: () => praxisApi.content.get(id) });
  const card = query.data;
  // O formulário conserva a revisão que a pessoa abriu, mesmo com releitura em outra aba.
  const [form, setForm] = useState(null);
  const [undoMove, setUndoMove] = useState(null);
  const write = useMutation({
    mutationFn: ({ action, data }) => {
      if (action === 'edit') return praxisApi.content.edit(id, data);
      if (action === 'simple-stage') return praxisApi.content.simpleStage(id, data);
      if (action === 'quick-result') return praxisApi.content.quickResult(id, data);
      return praxisApi.content.action(id, action, data);
    },
    onSuccess: async (result, { action, data, fromStage, undo }) => {
      const reminder = action === 'remind';
      await qc.invalidateQueries({ queryKey: [reminder ? 'tasks' : 'content'] });
      setForm(null);
      if (action === 'move') {
        const canUndo = !undo && fromStage && ['ideia', 'pauta', 'roteiro'].includes(data.stage)
          && ['ideia', 'pauta', 'roteiro'].includes(fromStage);
        setUndoMove(canUndo ? { fromStage, toStage: data.stage, revision: result.revision } : null);
        toast.success(undo ? 'Peça devolvida para ' + STAGES[data.stage] + '.' : 'Peça movida para ' + STAGES[data.stage] + '.', { id: 'conteudo-' + id });
      } else if (action === 'simple-stage') {
        toast.success('Post movido para ' + SIMPLE_STAGES[data.stage] + '.', { id: 'conteudo-' + id });
      } else if (action === 'quick-result') {
        toast.success('Resultado anotado.', { id: 'conteudo-' + id });
      } else {
        setUndoMove(null);
        toast.success(reminder ? 'Tarefa de revisão criada.' : clientMode ? 'Post atualizado.' : 'Ficha atualizada.', { id: 'conteudo-' + id });
      }
    },
    onError: (error, { undo }) => {
      if (error.body?.error === 'REVISION_CHANGED') qc.invalidateQueries({ queryKey: ['content'] });
      if (undo) toast.error('Não foi possível desfazer. Confira a ficha atualizada.', { id: 'conteudo-' + id });
    },
  });
  const cancel = () => { write.reset(); setForm(null); };
  const begin = action => { write.reset(); setUndoMove(null); setForm({ action, card }); };
  const move = stage => { setUndoMove(null); write.mutate({ action: 'move', data: { stage, expected_revision: card.revision }, fromStage: card.stage }); };
  function save(fields) {
    const { action, card: snapshot } = form;
    const data = action === 'remind' ? fields : { ...fields, expected_revision: snapshot.revision };
    if (['publicado', 'produzido'].includes(action)) write.mutate({ action: 'move', data: { ...data, stage: action } });
    else write.mutate({ action, data });
  }
  const isReadOnly = readOnly || Boolean(card?.read_only);
  const error = write.error && failureMessage(write.error, 'Não foi possível salvar. Tente novamente.');
  const description = form
    ? form.card.title
    : card
      ? (clientMode ? `${card.profile} · ${FORMATS[card.format]} · ${displayDate(card.target_date)}` : '@' + card.profile + ' · ' + FORMATS[card.format])
      : clientMode ? 'Detalhes do post.' : 'Detalhes e histórico da peça.';

  return <ContentPanel close={close} scrollKey={form?.action || 'ficha'}
    title={form ? (clientMode && form.action === 'edit' ? 'Editar post' : actionTitles[form.action]) : card?.title || (clientMode ? 'Detalhes do post' : 'Ficha da peça')}
    description={description}>
    <SectionRead read={buildSectionRead([query])} what={clientMode ? 'o post' : 'a ficha da peça'}>
      {card && (form?.action === 'edit' && !isReadOnly ? <>
        {!clientMode && form.card.approved && (
          <p className="mb-4 rounded-xl border border-warning/35 bg-warning/[0.08] px-3.5 py-2.5 text-sm text-warning-foreground">
            Alterar esta ficha invalida a aprovação atual (rev. {form.card.revision}) e pede uma nova aprovação.
          </p>
        )}
        <PieceForm card={form.card} clientMode={clientMode} isDemo={isDemo} save={save} busy={write.isPending} cancel={cancel} error={error}/>
      </> : form && !isReadOnly ? <ActionForm action={form.action} card={form.card} save={save} busy={write.isPending} cancel={cancel} error={error}/>
      : clientMode && !isReadOnly ? (
        <ClientPieceDetailBody
          card={card}
          isDemo={isDemo}
          busy={write.isPending}
          onSimpleStage={stage => write.mutate({ action: 'simple-stage', data: { stage, expected_revision: card.revision } })}
          onSaveDate={target_date => write.mutate({ action: 'edit', data: { target_date, expected_revision: card.revision } })}
          onQuickResult={data => write.mutate({ action: 'quick-result', data })}
          onEdit={() => begin('edit')}
          error={error}
        />
      ) : <PieceInfo card={card}>
        {isReadOnly
          ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Conteúdo" />
          : <PieceActions card={card} busy={write.isPending} begin={begin} move={move}/>}
        {undoMove && card.revision === undoMove.revision && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/[0.07] px-3 py-2 text-sm">
          <span>Peça em {STAGES[undoMove.toStage]}.</span>
          <Button variant="outline" className="min-h-11 rounded-full" disabled={write.isPending} onClick={() => write.mutate({
            action: 'move', data: { stage: undoMove.fromStage, expected_revision: undoMove.revision }, undo: true,
          })}>Desfazer</Button>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <ContentPraxiaBox card={card} isDemo={isDemo} />
      </PieceInfo>)}
      {form && write.error?.body?.error === 'REVISION_CHANGED' &&
        <Button className="mt-3 min-h-11 rounded-full" variant="outline" onClick={cancel}>Voltar à ficha atualizada</Button>}
    </SectionRead>
  </ContentPanel>;
}
