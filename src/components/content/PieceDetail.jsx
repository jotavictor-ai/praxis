import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SectionRead } from '@/components/shared/SectionRead';
import { praxisApi } from '@/api/praxisClient';
import { FORMATS } from '@/lib/apiShared/contentVocabulary';
import { buildSectionRead } from '@/lib/readState';
import ContentPanel from './ContentPanel';
import PieceForm from './PieceForm';
import PieceInfo from './PieceInfo';
import PieceActions from './PieceActions';
import ActionForm, { actionTitles } from './ActionForm';

export default function PieceDetail({ id, close }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['content', 'card', id], queryFn: () => praxisApi.content.get(id) });
  const card = query.data;
  // O formulário conserva a revisão que a pessoa abriu, mesmo com releitura em outra aba.
  const [form, setForm] = useState(null);
  const write = useMutation({
    mutationFn: ({ action, data }) => action === 'edit' ? praxisApi.content.edit(id, data) : praxisApi.content.action(id, action, data),
    onSuccess: async (_, { action }) => {
      const reminder = action === 'remind';
      await qc.invalidateQueries({ queryKey: [reminder ? 'tasks' : 'content'] });
      setForm(null);
      toast.success(reminder ? 'Tarefa de revisão criada.' : 'Ficha atualizada.', { id: 'conteudo-' + id });
    },
    onError: error => { if (error.body?.error === 'REVISION_CHANGED') qc.invalidateQueries({ queryKey: ['content'] }); },
  });
  const cancel = () => { write.reset(); setForm(null); };
  const begin = action => { write.reset(); setForm({ action, card }); };
  const move = stage => write.mutate({ action: 'move', data: { stage, expected_revision: card.revision } });
  function save(fields) {
    const { action, card: snapshot } = form;
    const data = action === 'remind' ? fields : { ...fields, expected_revision: snapshot.revision };
    if (['publicado', 'produzido'].includes(action)) write.mutate({ action: 'move', data: { ...data, stage: action } });
    else write.mutate({ action, data });
  }
  const error = write.error && (write.error.body?.message || 'Não foi possível salvar. Tente novamente.');
  return <ContentPanel close={close} scrollKey={form?.action || 'ficha'}
    title={form ? actionTitles[form.action] : card?.title || 'Ficha da peça'}
    description={form ? form.card.title : card ? '@' + card.profile + ' · ' + FORMATS[card.format] : 'Detalhes e histórico da peça.'}>
    <SectionRead read={buildSectionRead([query])} what="a ficha da peça">
      {card && (form?.action === 'edit' ? <>
        {form.card.approved && <p className="mb-4 text-sm text-muted-foreground">Alterar esta ficha pede uma nova aprovação.</p>}
        <PieceForm card={form.card} save={save} busy={write.isPending} cancel={cancel} error={error}/>
      </> : form ? <ActionForm action={form.action} card={form.card} save={save} busy={write.isPending} cancel={cancel} error={error}/>
      : <PieceInfo card={card}>
        <PieceActions card={card} busy={write.isPending} begin={begin} move={move}/>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </PieceInfo>)}
      {form && write.error?.body?.error === 'REVISION_CHANGED' &&
        <Button className="mt-3 min-h-11 rounded-full" variant="outline" onClick={cancel}>Voltar à ficha atualizada</Button>}
    </SectionRead>
  </ContentPanel>;
}
