import React from 'react';
import { ExternalLink } from 'lucide-react';
import { METRICS, ORIGINS, OWNERS, STAGES } from '@/lib/apiShared/contentVocabulary';
import { displayDate, stageColor } from '@/lib/content';

const dateTime = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', dateStyle: 'short', timeStyle: 'short' });
const dateLabel = iso => dateTime.format(new Date(iso));
const authors = { ...OWNERS, ana: 'A.N.A.' };
const eventLabels = { criado: 'Peça criada', aprovou: 'Peça aprovada', reprovou: 'Reprovada e devolvida à Pauta',
  pediu_ajuste: 'Ajuste pedido no Roteiro', resultado: 'Resultado registrado', nota: 'Ficha editada' };

function Link({ href, children }) {
  return <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-medium underline decoration-muted-foreground/50 underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring">
    {children}<ExternalLink className="size-3.5" aria-hidden/>
  </a>;
}
function Data({ label, value }) {
  return <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="mt-1 break-words text-sm font-medium tabular-nums">{value}</dd></div>;
}
function Section({ title, children }) {
  return <section className="space-y-2 border-t border-border pt-4">
    <h3 className="praxis-card-title text-base">{title}</h3>{children}
  </section>;
}

export default function PieceInfo({ card, children }) {
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-sm font-medium">
        <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: stageColor(card.stage) }}/>{STAGES[card.stage]}
      </span>
      {card.approved && <span className="text-sm text-muted-foreground">Aprovada para produção</span>}
    </div>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      <Data label="Responsável" value={OWNERS[card.owner]}/><Data label="Data alvo" value={displayDate(card.target_date)}/>
      <Data label="Origem" value={ORIGINS[card.origin]}/>
    </dl>
    {children}
    <Section title="Referência e roteiro">
      {card.reference_url && <Link href={card.reference_url}>Abrir referência</Link>}
      {card.script_text && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{card.script_text}</p>}
      {card.script_url && <div><Link href={card.script_url}>Abrir roteiro</Link></div>}
      {!card.script_url && !card.script_text && <p className="text-sm text-muted-foreground">Roteiro ainda sem registro.</p>}
    </Section>
    <Section title="Material e publicação">
      {card.produced_url && <div><Link href={card.produced_url}>Abrir material produzido</Link></div>}
      {card.published_url && <div className="flex flex-wrap items-center gap-x-3"><Link href={card.published_url}>Abrir publicação</Link>
        <time dateTime={card.published_at} className="text-xs tabular-nums text-muted-foreground">{dateLabel(card.published_at)}</time></div>}
      {!card.produced_url && <p className="text-sm text-muted-foreground">O material aparece aqui quando a Athena registra a produção.</p>}
    </Section>
    <Section title="Resultado e aprendizado">
      {card.result ? <>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Object.entries(METRICS).filter(([key]) => card.result[key] != null).map(([key, label]) =>
            <Data key={key} label={label} value={card.result[key].toLocaleString('pt-BR')}/>)}
        </dl>
        <p className="text-xs text-muted-foreground">Medição em {dateLabel(card.result.measured_at)}</p>
        {card.learning && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{card.learning}</p>}
      </> : <p className="text-sm text-muted-foreground">Ainda sem medição.</p>}
    </Section>
    <Section title="Histórico"><ol className="space-y-3">
      {card.events.map(event => <li key={event.id} className="border-l-2 border-border pl-3">
        <p className="text-sm font-medium">{event.kind === 'moveu' ? 'Moveu para ' + STAGES[event.to_stage] : eventLabels[event.kind]}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">{authors[event.actor] || event.actor} · <time dateTime={event.created_at}>{dateLabel(event.created_at)}</time></p>
        {event.comment && event.kind !== 'nota' && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{event.comment}</p>}
      </li>)}
    </ol></Section>
  </div>;
}
