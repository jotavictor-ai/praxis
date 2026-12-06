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
  return <section className="space-y-3 rounded-2xl border border-border/70 bg-card/55 p-4">
    <h3 className="praxis-card-title text-base text-foreground">{title}</h3>{children}
  </section>;
}

export default function PieceInfo({ card, children }) {
  const stageNumber = Object.keys(STAGES).indexOf(card.stage) + 1;
  return <div className="space-y-5">
    <div className="space-y-4 rounded-2xl border border-primary/20 bg-primary/[0.06] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="praxis-kicker-row text-primary">Etapa atual</p>
          <p className="praxis-card-title mt-1 flex items-center gap-2 text-xl">
            <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: stageColor(card.stage) }}/>{STAGES[card.stage]}
          </p>
        </div>
        <p className="text-xs font-medium tabular-nums text-muted-foreground">{stageNumber} de 7</p>
      </div>
      <div role="progressbar" aria-label="Avanço da peça" aria-valuemin={0} aria-valuemax={7} aria-valuenow={stageNumber}
        className="grid grid-cols-7 gap-1.5">
        {Object.keys(STAGES).map((stage, index) => <span key={stage} aria-hidden
          className={index < stageNumber ? 'h-1.5 rounded-full bg-primary' : 'h-1.5 rounded-full bg-border'}/>)}
      </div>
      {card.approved && <p className="text-sm text-foreground">Aprovada para produção</p>}
    </div>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <div className="rounded-xl border border-border/70 bg-card/55 p-3"><Data label="Responsável" value={OWNERS[card.owner]}/></div>
      <div className="rounded-xl border border-border/70 bg-card/55 p-3"><Data label="Data alvo" value={displayDate(card.target_date)}/></div>
      <div className="col-span-2 rounded-xl border border-border/70 bg-card/55 p-3 sm:col-span-1"><Data label="Origem" value={ORIGINS[card.origin]}/></div>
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
