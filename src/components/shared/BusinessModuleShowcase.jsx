import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Briefcase, CalendarDays, CheckCircle2, Sparkles, Target } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHero } from '@/components/layout/PraxisPage';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { BUSINESS_SHOWCASE_CONTENT, SHOWCASE_PLANS_HREF } from '@/lib/businessShowcase';
import { simpleStageColor } from '@/lib/content';

function ContentPreview({ spec }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {spec.samplePosts.map((post) => {
          const color = simpleStageColor(post.stage);
          return (
            <div
              key={post.title}
              style={{ borderLeftColor: color }}
              className="min-w-0 rounded-xl border border-border/80 border-l-[3px] bg-background/60 p-3"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="font-mono tabular-nums">{post.day}</span>
                <span className="inline-flex items-center gap-1 font-medium text-foreground/90">
                  <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
                  {post.stageLabel}
                </span>
              </div>
              <p className="mt-2 break-words text-sm font-medium text-foreground">{post.title}</p>
              <p className="mt-1 text-xs text-muted-foreground">{post.format}</p>
            </div>
          );
        })}
      </div>

      <div className="rounded-xl border border-ai/30 bg-ai/[0.06] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ai">
            <Sparkles className="size-3.5" aria-hidden />
            Rascunho da PraxIA
          </span>
          <StatusBadge tone="neutral">{spec.exampleBadge}</StatusBadge>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-foreground/90">{spec.sampleDraft}</p>
      </div>
    </div>
  );
}

function BusinessPreview({ spec }) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-primary/25 bg-primary/[0.06] p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-primary">
            <Target className="size-3.5" aria-hidden />
            Meta do mês
          </span>
          <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
            {spec.sampleGoal.percent}%
          </span>
        </div>
        <p className="mt-1.5 font-display text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
          {spec.sampleGoal.receivedLabel}{' '}
          <span className="text-sm font-normal text-muted-foreground">de {spec.sampleGoal.goalLabel}</span>
        </p>
        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
          <div className="h-full rounded-full bg-primary" style={{ width: `${spec.sampleGoal.percent}%` }} />
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{spec.sampleGoal.remainingLabel}</p>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {spec.sampleMetrics.map((metric) => (
          <div key={metric.label} className="min-w-0 rounded-xl border border-border/80 bg-background/60 p-3">
            <p className="text-xs text-muted-foreground">{metric.label}</p>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-foreground">{metric.value}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{metric.note}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {spec.sampleProposals.map((item) => (
          <div key={item.label} className="min-w-0 rounded-xl border border-border/80 bg-background/50 p-3">
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-foreground">{item.count}</p>
            <p className="truncate text-[11px] tabular-nums text-muted-foreground">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {spec.sampleClients.map((client) => (
          <div key={client.name} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/40 px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{client.name}</p>
              <p className="text-xs text-muted-foreground">{client.detail}</p>
            </div>
            <StatusBadge tone="neutral">{client.status}</StatusBadge>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function BusinessModuleShowcase({ module }) {
  const spec = BUSINESS_SHOWCASE_CONTENT[module] || BUSINESS_SHOWCASE_CONTENT.negocios;
  const Icon = module === 'conteudo' ? CalendarDays : Briefcase;

  return (
    <div className="praxis-page min-w-0 space-y-6" data-testid={`vitrine-${spec.id}`}>
      <PageHero
        kicker={spec.kicker}
        kickerIcon={Icon}
        title={spec.title}
        action={(
          <Button asChild className="min-h-11 rounded-full px-5 font-semibold">
            <Link to={SHOWCASE_PLANS_HREF}>
              <span>{spec.ctaLabel}</span>
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        )}
      >
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-foreground/90" data-testid="vitrine-frases">
          {spec.sentences.map((sentence) => (
            <li key={sentence} className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>{sentence}</span>
            </li>
          ))}
        </ul>
      </PageHero>

      <Card
        aria-label={`Prévia de exemplo de ${spec.title}`}
        className="min-w-0 border-primary/25 bg-card/80 p-4 sm:p-5"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="gold" data-testid="vitrine-badge-exemplo">
              {spec.exampleBadge}
            </StatusBadge>
            <span className="text-xs text-muted-foreground">
              Prévia com dados de exemplo. Nenhum dado real aparece aqui.
            </span>
          </div>
          <span className="text-xs font-medium text-primary">Disponível no Business</span>
        </div>

        {spec.id === 'conteudo' ? <ContentPreview spec={spec} /> : <BusinessPreview spec={spec} />}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
          <p className="text-sm text-muted-foreground">
            Ative o plano Business em Configurações para usar {spec.title} com seus dados.
          </p>
          <Button asChild variant="outline" className="min-h-11 rounded-full border-primary/40 px-5 font-semibold text-foreground hover:bg-primary/15">
            <Link to={SHOWCASE_PLANS_HREF}>
              <span>{spec.ctaLabel}</span>
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
