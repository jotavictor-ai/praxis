import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SectionRead } from '@/components/shared/SectionRead';
import { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import { praxisApi } from '@/api/praxisClient';
import { failureMessage } from '@/lib/apiFailure';
import { FORMATS, STAGES } from '@/lib/apiShared/contentVocabulary';
import { buildSectionRead } from '@/lib/readState';
import ContentPanel from './ContentPanel';
import PieceForm from './PieceForm';
import PieceInfo from './PieceInfo';
import PieceActions from './PieceActions';
import ActionForm, { actionTitles } from './ActionForm';

export default function PieceDetail({ id, close, readOnly = false }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['content', 'card', id], queryFn: () => praxisApi.content.get(id) });
  const card = query.data;
  // O formulário conserva a revisão que a pessoa abriu, mesmo com releitura em outra aba.
  const [form, setForm] = useState(null);
  const [undoMove, setUndoMove] = useState(null);
  const write = useMutation({
    mutationFn: ({ action, data }) => action === 'edit' ? praxisApi.content.edit(id, data) : praxisApi.content.action(id, action, data),
    onSuccess: async (result, { action, data, fromStage, undo }) => {
      const reminder = action === 'remind';
      await qc.invalidateQueries({ queryKey: [reminder ? 'tasks' : 'content'] });
      setForm(null);
      if (action === 'move') {
        const canUndo = !undo && fromStage && ['ideia', 'pauta', 'roteiro'].includes(data.stage)
          && ['ideia', 'pauta', 'roteiro'].includes(fromStage);
        setUndoMove(canUndo ? { fromStage, toStage: data.stage, revision: result.revision } : null);
        toast.success(undo ? 'Peça devolvida para ' + STAGES[data.stage] + '.' : 'Peça movida para ' + STAGES[data.stage] + '.', { id: 'conteudo-' + id });
      } else {
        setUndoMove(null);
        toast.success(reminder ? 'Tarefa de revisão criada.' : 'Ficha atualizada.', { id: 'conteudo-' + id });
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
  return <ContentPanel close={close} scrollKey={form?.action || 'ficha'}
    title={form ? actionTitles[form.action] : card?.title || 'Ficha da peça'}
    description={form ? form.card.title : card ? '@' + card.profile + ' · ' + FORMATS[card.format] : 'Detalhes e histórico da peça.'}>
    <SectionRead read={buildSectionRead([query])} what="a ficha da peça">
      {card && (form?.action === 'edit' && !isReadOnly ? <>
        {form.card.approved && (
          <p className="mb-4 rounded-xl border border-warning/35 bg-warning/[0.08] px-3.5 py-2.5 text-sm text-warning-foreground">
            Alterar esta ficha invalida a aprovação atual (rev. {form.card.revision}) e pede uma nova aprovação.
          </p>
        )}
        <PieceForm card={form.card} save={save} busy={write.isPending} cancel={cancel} error={error}/>
      </> : form && !isReadOnly ? <ActionForm action={form.action} card={form.card} save={save} busy={write.isPending} cancel={cancel} error={error}/>
      : <PieceInfo card={card}>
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
      </PieceInfo>)}
      {form && write.error?.body?.error === 'REVISION_CHANGED' &&
        <Button className="mt-3 min-h-11 rounded-full" variant="outline" onClick={cancel}>Voltar à ficha atualizada</Button>}
    </SectionRead>
  </ContentPanel>;
}
