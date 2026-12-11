import React from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ChevronDown } from 'lucide-react';
import { STAGES } from '@/lib/apiShared/contentVocabulary';

const moveLabels = { ideia: 'Voltar para Ideia', pauta: 'Levar para Pauta', roteiro: 'Levar para Roteiro',
  aprovacao: 'Enviar para aprovação', produzido: 'Registrar produção', publicado: 'Registrar publicação' };
const buttonClass = 'min-h-11 rounded-full px-4';

export default function PieceActions({ card, busy, begin, move }) {
  const { actions } = card;
  const [next, ...other] = actions.moves;
  function go(stage) {
    if (stage === 'produzido' || stage === 'publicado') begin(stage);
    else move(stage);
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {next && <Button className={buttonClass} disabled={busy} onClick={() => go(next)}>{moveLabels[next]}</Button>}
      {other.length > 0 && <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" className={buttonClass} disabled={busy}>Outras etapas<ChevronDown aria-hidden/></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="start">{other.map(stage => <DropdownMenuItem key={stage} className="min-h-11" onSelect={() => go(stage)}>
          {STAGES[stage]}
        </DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>}
      {actions.review && <>
        <Button className={buttonClass} disabled={busy} onClick={() => begin('approve')}>Aprovar</Button>
        <Button variant="subtle" className={buttonClass} disabled={busy} onClick={() => begin('request-adjustment')}>Pedir ajuste</Button>
        <Button variant="outline" className="min-h-11 rounded-full border-destructive/35 px-4 text-destructive hover:bg-destructive/12 hover:text-destructive" disabled={busy} onClick={() => begin('reject')}>Reprovar</Button>
      </>}
      {actions.result && <Button className={buttonClass} disabled={busy} onClick={() => begin('result')}>{card.result ? 'Atualizar resultado' : 'Gravar resultado'}</Button>}
    </div>
    <div className="flex flex-wrap gap-2">
      {actions.edit && <Button variant="outline" className={buttonClass} disabled={busy} onClick={() => begin('edit')}>Editar ficha</Button>}
      {actions.remind && <Button variant="ghost" className={buttonClass} disabled={busy} onClick={() => begin('remind')}>Lembrar de revisar</Button>}
    </div>
  </div>;
}
