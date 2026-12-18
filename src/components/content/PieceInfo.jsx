import React from 'react';
import { AlertTriangle, ExternalLink, FileText, Film, Link2, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { METRICS, ORIGINS, OWNERS, STAGES } from '@/lib/apiShared/contentVocabulary';
import { displayDate, stageColor } from '@/lib/content';
import { cn } from '@/lib/utils';

const dateTime = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', dateStyle: 'short', timeStyle: 'short' });
const dateLabel = (iso) => dateTime.format(new Date(iso));
const authors = { ...OWNERS, ana: 'A.N.A.', cliente: 'Você' };
const eventLabels = {
  criado: 'Peça criada',
  aprovou: 'Peça aprovada',
  reprovou: 'Reprovada e devolvida à Pauta',
  pediu_ajuste: 'Ajuste pedido no Roteiro',
  resultado: 'Resultado registrado',
  rascunho_ia: 'Rascunho salvo pela PraxIA',
  nota: 'Ficha editada',
};

function hostLabel(href) {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function ResourceLink({ href, children, icon: Icon = ExternalLink }) {
  const host = hostLabel(href);
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="group flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/50 px-3 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-background/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
        <span className="truncate">{children}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {host ? <span className="hidden sm:inline">{host}</span> : null}
        <ExternalLink className="size-3.5" aria-hidden />
      </span>
    </a>
  );
}

function Data({ label, value }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Section({ title, badge, children }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border/70 bg-card/55 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="praxis-card-title text-base text-foreground">{title}</h3>
        {badge}
      </div>
      {children}
    </section>
  );
}

function deriveApprovalState(card) {
  const revision = Number.isFinite(card.revision) ? card.revision : null;
  const approvedRevision = card.approved_revision != null
    ? card.approved_revision
    : card.approved && revision != null
      ? revision
      : null;

  let invalidated = Boolean(card.approval_invalidated);
  if (!invalidated && card.stage === 'aprovacao' && !card.approved && Array.isArray(card.events)) {
    const approveIdx = card.events.findIndex((event) => event.kind === 'aprovou');
    if (approveIdx > 0) {
      const newer = card.events.slice(0, approveIdx);
      const editedAfter = newer.some((event) => event.kind === 'nota');
      const resetAfter = newer.some((event) => event.kind === 'reprovou' || event.kind === 'pediu_ajuste');
      if (editedAfter && !resetAfter) invalidated = true;
    }
  }
  return { revision, approvedRevision, invalidated };
}

function stageTone(stage, approved) {
  if (approved || stage === 'publicado' || stage === 'medido') return 'success';
  if (stage === 'aprovacao') return 'warning';
  if (stage === 'roteiro' || stage === 'produzido') return 'ai';
  return 'neutral';
}

export default function PieceInfo({ card, children }) {
  const stageNumber = Object.keys(STAGES).indexOf(card.stage) + 1;
  const { revision, approvedRevision, invalidated } = deriveApprovalState(card);
  const tone = stageTone(card.stage, card.approved);
  const headerSurface = tone === 'success'
    ? 'border-success/30 bg-success/[0.06]'
    : tone === 'warning'
      ? 'border-warning/35 bg-warning/[0.08]'
      : tone === 'ai'
        ? 'border-ai/30 bg-ai/[0.07]'
        : 'border-primary/20 bg-primary/[0.06]';
  const progressBarTone = tone === 'success'
    ? 'bg-success'
    : tone === 'warning'
      ? 'bg-warning'
      : tone === 'ai'
        ? 'bg-ai'
        : 'bg-primary';
  const captionText = typeof card.caption === 'string' && card.caption.trim() ? card.caption.trim() : null;
  const scriptText = typeof card.script_text === 'string' && card.script_text.trim() ? card.script_text.trim() : null;

  return (
    <div className="space-y-5">
      <div className={cn('space-y-4 rounded-2xl border p-4', headerSurface)}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="praxis-kicker-row text-muted-foreground">Etapa atual</p>
            <p className="praxis-card-title mt-1 flex items-center gap-2 text-xl">
              <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: stageColor(card.stage) }} />
              {STAGES[card.stage]}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {revision != null ? <StatusBadge tone="neutral">rev. {revision}</StatusBadge> : null}
            <span className="text-xs font-medium tabular-nums text-muted-foreground">{stageNumber} de 7</span>
          </div>
        </div>

        <div
          role="progressbar"
          aria-label="Avanço da peça"
          aria-valuemin={0}
          aria-valuemax={7}
          aria-valuenow={stageNumber}
          className="grid grid-cols-7 gap-1.5"
        >
          {Object.keys(STAGES).map((stage, index) => (
            <span
              key={stage}
              aria-hidden
              className={index < stageNumber ? cn('h-1.5 rounded-full', progressBarTone) : 'h-1.5 rounded-full bg-border'}
            />
          ))}
        </div>

        <div className="space-y-2 border-t border-white/[0.08] pt-3" data-testid="piece-approval-boundary">
          {card.approved ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone="success" icon={ShieldCheck}>Aprovada para produção</StatusBadge>
              {approvedRevision != null ? (
                <span className="font-mono text-xs tabular-nums text-success-foreground">
                  vinculada à rev. {approvedRevision}
                </span>
              ) : null}
            </div>
          ) : invalidated ? (
            <div role="status" className="space-y-1.5 rounded-xl border border-warning/40 bg-warning/[0.12] p-3">
              <StatusBadge tone="warning" icon={AlertTriangle}>Nova leitura obrigatória</StatusBadge>
              <p className="text-xs leading-relaxed text-warning-foreground">
                A peça foi editada após a aprovação anterior{revision != null ? ` (agora na rev. ${revision})` : ''}. Aprove novamente antes de seguir para produção.
              </p>
            </div>
          ) : card.stage === 'aprovacao' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone="warning" icon={ShieldAlert}>Aguardando aprovação humana</StatusBadge>
              {revision != null ? (
                <span className="font-mono text-xs tabular-nums text-muted-foreground">rev. {revision}</span>
              ) : null}
            </div>
          ) : ['produzido', 'publicado', 'medido'].includes(card.stage) ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone="success" dot>Aprovada e em circulação</StatusBadge>
              {approvedRevision != null ? (
                <span className="font-mono text-xs tabular-nums text-muted-foreground">rev. {approvedRevision}</span>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone="ai" icon={Sparkles}>Em preparação editorial</StatusBadge>
              <span className="text-xs text-muted-foreground">Passa pela sua aprovação antes de produzir</span>
            </div>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-border/70 bg-card/55 p-3"><Data label="Responsável" value={OWNERS[card.owner]} /></div>
        <div className="rounded-xl border border-border/70 bg-card/55 p-3"><Data label="Data alvo" value={displayDate(card.target_date)} /></div>
        <div className="col-span-2 rounded-xl border border-border/70 bg-card/55 p-3 sm:col-span-1"><Data label="Origem" value={ORIGINS[card.origin]} /></div>
      </dl>

      {children}

      <Section
        title="Pré-visualização do roteiro e referências"
        badge={scriptText ? <StatusBadge tone="ai">{[...scriptText].length} caracteres</StatusBadge> : null}
      >
        {scriptText ? (
          <div className="space-y-1.5 rounded-xl border border-ai/25 bg-background/60 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-ai-foreground">
              <FileText className="size-3.5" aria-hidden />
              Roteiro / legenda
            </p>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{scriptText}</p>
          </div>
        ) : null}

        {captionText ? (
          <div className="space-y-1.5 rounded-xl border border-border/80 bg-background/50 p-3.5">
            <p className="text-xs font-medium text-muted-foreground">Legenda</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{captionText}</p>
          </div>
        ) : null}

        {card.reference_url || card.script_url ? (
          <div className="space-y-2">
            {card.reference_url ? <ResourceLink href={card.reference_url} icon={Link2}>Abrir referência</ResourceLink> : null}
            {card.script_url ? <ResourceLink href={card.script_url} icon={FileText}>Abrir roteiro</ResourceLink> : null}
          </div>
        ) : null}

        {!scriptText && !captionText && !card.script_url && !card.reference_url ? (
          <p className="text-sm text-muted-foreground">Roteiro ainda sem registro.</p>
        ) : null}
      </Section>

      <Section
        title="Mídia produzida e publicação"
        badge={card.published_url ? <StatusBadge tone="success" dot>Publicado</StatusBadge> : card.produced_url ? <StatusBadge tone="ai" dot>Produzido</StatusBadge> : null}
      >
        {card.produced_url || card.published_url ? (
          <div className="space-y-2">
            {card.produced_url ? <ResourceLink href={card.produced_url} icon={Film}>Abrir material produzido</ResourceLink> : null}
            {card.published_url ? (
              <div className="space-y-1">
                <ResourceLink href={card.published_url} icon={ExternalLink}>Abrir publicação</ResourceLink>
                {card.published_at ? (
                  <p className="px-1 text-xs tabular-nums text-muted-foreground">
                    Publicado em <time dateTime={card.published_at}>{dateLabel(card.published_at)}</time>
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">O material aparece aqui quando a Athena registra a produção.</p>
        )}
      </Section>

      <Section title="Resultado e aprendizado">
        {card.result ? (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Object.entries(METRICS).filter(([key]) => card.result[key] != null).map(([key, label]) => (
                <Data key={key} label={label} value={card.result[key].toLocaleString('pt-BR')} />
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">Medição em {dateLabel(card.result.measured_at)}</p>
            {card.learning && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{card.learning}</p>}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Ainda sem medição.</p>
        )}
      </Section>

      <Section title="Histórico">
        <ol className="space-y-3">
          {card.events.map((event) => (
            <li key={event.id} className="border-l-2 border-border pl-3">
              <p className="text-sm font-medium">{event.kind === 'moveu' ? 'Moveu para ' + STAGES[event.to_stage] : eventLabels[event.kind]}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {authors[event.actor] || event.actor} · <time dateTime={event.created_at}>{dateLabel(event.created_at)}</time>
              </p>
              {event.comment && event.kind !== 'nota' && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{event.comment}</p>}
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}
