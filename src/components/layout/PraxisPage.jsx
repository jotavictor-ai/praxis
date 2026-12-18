import React from 'react';
import { cn } from '@/lib/utils';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/** Cabeçalho de página — kicker, título e descrição alinhados ao grid do conteúdo. */
export function PageHero({ kicker, kickerIcon: Icon, kickerClassName, kickerBadge, leading, title, description, action, accessory, accent, children, className, ...props }) {
  return (
    <header className={cn(accent === 'ai' ? 'praxis-ai-panel' : 'praxis-panel', 'praxis-page-hero', className)} {...props}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-auto items-center gap-3">
          {leading ? <div className="shrink-0">{leading}</div> : null}
          <div className="min-w-0 flex-1 space-y-1">
            {kicker || kickerBadge ? (
              <div className="flex flex-wrap items-center gap-2">
                {kicker ? (
                  <p className={cn('praxis-kicker-row', accent === 'ai' && 'text-ai-foreground', kickerClassName)}>
                    {Icon ? <Icon className="h-4 w-4 shrink-0 opacity-90" aria-hidden /> : null}
                    <span>{kicker}</span>
                  </p>
                ) : null}
                {kickerBadge}
              </div>
            ) : null}
            <h1 className="praxis-title break-words text-2xl font-bold leading-[1.12] sm:text-3xl sm:leading-[1.12]">{title}</h1>
          </div>
        </div>
        {accessory}
        {action ? (
          <div className={cn('ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-2', accessory && 'order-2 w-full sm:order-1 sm:w-auto')}>
            {action}
          </div>
        ) : null}
      </div>
      {description && <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground">{description}</p>}
      {children}
    </header>
  );
}

export function StatGrid({ children, className }) {
  return <div className={cn('mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4', className)}>{children}</div>;
}

const STAT_TONE_CLASS = {
  amber: 'text-primary',
  gold: 'text-primary',
  ai: 'text-ai-foreground',
  success: 'text-success-foreground',
  warning: 'text-warning-foreground',
  danger: 'text-destructive',
  info: 'text-info-foreground',
};

export function StatTile({ label, value, valueClassName, icon: Icon, tone, emphasis, period, className, ...props }) {
  const hero = emphasis === 'hero';
  return (
    <div
      className={cn('praxis-stat-tile', hero && 'praxis-stat-tile--hero', tone === 'ai' && 'border-ai/25 bg-ai/[0.06]', className)}
      data-testid={props['data-testid'] ?? (hero ? 'hero-stat' : undefined)}
      {...props}
    >
      <p className="praxis-stat-label flex items-center gap-1.5">
        {Icon && <Icon className={cn('size-4 shrink-0', tone === 'ai' ? 'text-ai-foreground' : 'text-muted-foreground')} aria-hidden />}
        {label}
      </p>
      <p className={cn('praxis-stat-value', STAT_TONE_CLASS[tone], valueClassName)} data-testid={hero ? 'hero-value' : undefined}>{value ?? 'Sem dado'}</p>
      {period && <p className="text-xs leading-relaxed text-muted-foreground" data-testid={hero ? 'hero-period' : undefined}>{period}</p>}
    </div>
  );
}

/**
 * Cabeçalho de seção. Opcionais: `icon` ao lado do título, `count` (pílula de contagem)
 * e `action` (botão/menu compacto, fica à direita do título até no celular).
 * `trailing` continua como antes: bloco que empilha abaixo no mobile.
 * `size="sm"` é o cabeçalho compacto (colunas do quadro); `iconClassName` troca o acento do ícone
 * e `as` o nível do título.
 */
export function SectionHeader({
  kicker,
  title,
  trailing,
  className,
  icon: Icon,
  iconClassName,
  count,
  action,
  size = 'md',
  as: TitleTag = 'h2',
}) {
  const hasCount = count !== undefined && count !== null && count !== '';
  const hasTitleRow = Boolean(title || Icon || hasCount || action);
  const small = size === 'sm';
  return (
    <div className={cn('space-y-2', className)}>
      {kicker ? <p className="praxis-kicker-row text-muted-foreground">{kicker}</p> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {hasTitleRow ? (
          <div className={cn('flex min-w-0 flex-1 items-center', small ? 'gap-2' : 'gap-2.5')}>
            {Icon ? (
              <span
                className={cn(
                  'flex shrink-0 items-center justify-center bg-white/[0.04] shadow-[inset_0_0_0_1px_hsl(0_0%_100%/0.07)]',
                  small ? 'h-7 w-7 rounded-lg' : 'h-8 w-8 rounded-[10px]',
                )}
              >
                <Icon className={cn(small ? 'h-3.5 w-3.5' : 'h-4 w-4', iconClassName || 'text-primary')} aria-hidden />
              </span>
            ) : null}
            {title ? (
              <TitleTag
                className={cn(
                  'praxis-title min-w-0 font-semibold [text-wrap:balance]',
                  small ? 'truncate text-sm leading-tight tracking-[-0.01em]' : 'text-xl leading-[1.2] tracking-[-0.02em] sm:text-2xl sm:leading-[1.2]',
                )}
              >
                {title}
              </TitleTag>
            ) : null}
            {hasCount ? (
              <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.06] px-2 text-xs font-medium tabular-nums text-secondary-foreground shadow-[inset_0_0_0_1px_hsl(0_0%_100%/0.06)]">
                {count}
              </span>
            ) : null}
            {action ? <div className="ml-auto flex shrink-0 items-center gap-1">{action}</div> : null}
          </div>
        ) : null}
        {trailing ? <div className="w-full shrink-0 sm:w-auto">{trailing}</div> : null}
      </div>
    </div>
  );
}

/** Nome histórico — mesmo componente, usos antigos (kicker/title/trailing) seguem iguais. */
export const SectionHeading = SectionHeader;

/**
 * Faixa de conteúdo composta — heading 100% largura no topo; grid de conteúdo abaixo.
 * Garante que o trilho lateral ou colunas comecem abaixo da linha do título,
 * com topo de card alinhado (items-stretch). Trilho nunca compartilha a row do h2.
 */
export function PraxisBand({
  kicker,
  title,
  trailing,
  heading,
  aside,
  asideWidth = 'xl:grid-cols-[minmax(0,1fr)_300px]',
  children,
  className,
  contentClassName,
}) {
  return (
    <section className={cn('space-y-8', className)}>
      {heading || (title || kicker || trailing ? (
        <SectionHeading kicker={kicker} title={title} trailing={trailing} />
      ) : null)}
      {aside ? (
        <PraxisSplit aside={aside} asideWidth={asideWidth} className={contentClassName}>
          {children}
        </PraxisSplit>
      ) : (
        <div className={contentClassName}>{children}</div>
      )}
    </section>
  );
}

/**
 * Grid de conteúdo principal + trilho lateral.
 * Começa abaixo do heading, com items-stretch e alinhamento no topo dos cards.
 * Em viewports estreitas (< xl), o aside empilha abaixo da lista sem esmagar.
 */
export function PraxisSplit({
  children,
  aside,
  asideWidth = 'xl:grid-cols-[minmax(0,1fr)_300px]',
  className,
}) {
  if (!aside) return children;
  return (
    <div className={cn('grid gap-6 items-stretch', asideWidth, className)}>
      <div className="min-w-0 space-y-3">{children}</div>
      <aside className="space-y-4">{aside}</aside>
    </div>
  );
}

/** Tela cheia centrada — login, 404, erros de rede. */
export function PraxisCenteredShell({ children, maxWidth = 'max-w-md', className }) {
  return (
    <div className={cn('min-h-screen flex items-center justify-center bg-background px-4 py-10', className)}>
      <div className={cn('w-full', maxWidth)}>{children}</div>
    </div>
  );
}

/** Splash de boot / auth — mesma linguagem visual do app. */
export function PraxisLoadingSplash({ message = 'Carregando o Praxis…' }) {
  return (
    <PraxisCenteredShell maxWidth="max-w-sm">
      <div className="glass-surface rounded-2xl border border-white/10 p-8 text-center space-y-5">
        <p className="praxis-kicker text-primary">Praxis</p>
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10">
          <div className="h-6 w-6 border-2 border-primary/30 border-t-primary rounded-full animate-spin" aria-hidden />
        </div>
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
    </PraxisCenteredShell>
  );
}

/** Empty padronizado — lista vazia ou filtro sem resultado.
 *  Centro do bloco (ícone + texto + CTAs) no eixo da coluna/container.
 *  Use className="mx-auto max-w-lg" em empty de página/coluna larga.
 *  tone="gold" para vazio que convida a começar (medalhão e borda em ouro). */
export function PraxisEmptyState({ icon: Icon, title, description, action, actionLabel, onAction, className, compact = false, tone = 'neutral', ...props }) {
  const gold = tone === 'gold';
  const ai = tone === 'ai';
  return (
    <Card
      data-praxis-empty="true"
      className={cn(
        'min-w-0 border-dashed bg-card/40 shadow-none',
        gold ? 'border-primary/25' : ai ? 'border-ai/25 bg-card/65' : 'border-border/60',
        className,
      )}
      {...props}
    >
      <CardContent
        className={cn(
          'flex flex-col items-center px-6 text-center',
          compact ? 'px-3 py-4' : 'py-8 sm:py-10',
        )}
      >
        {Icon ? (
          <div
            className={cn('praxis-empty-medal', compact ? 'mb-2 h-9 w-9' : 'mb-4')}
            data-tone={ai ? 'ai' : gold ? 'gold' : 'neutral'}
          >
            <Icon className={cn(compact ? 'h-5 w-5' : 'h-6 w-6', ai ? 'text-ai-foreground' : gold ? 'text-primary' : 'text-primary/85')} aria-hidden />
          </div>
        ) : null}
        <div className="w-full max-w-sm space-y-1.5">
          <p
            className={cn(
              'praxis-card-title leading-snug text-foreground [text-wrap:balance]',
              compact ? 'text-base' : 'text-lg',
            )}
          >
            {title}
          </p>
          {description ? (
            <p className="mx-auto max-w-[42ch] text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
              {description}
            </p>
          ) : null}
        </div>
        {action || onAction ? (
          <div className={cn("praxis-empty-action flex w-full max-w-md flex-wrap justify-center gap-2", compact ? "mt-3" : "mt-4")}>
            {action || <Button type="button" variant="outline" className="praxis-touch-target rounded-full" onClick={onAction}>{actionLabel}</Button>}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Skeleton de lista (cards empilhados). */
export function PraxisListSkeleton({ rows = 4, className }) {
  return (
    <Card className={cn('border-white/8', className)}>
      <CardContent className="p-4 space-y-3">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-[4.5rem] w-full rounded-xl" />
        ))}
      </CardContent>
    </Card>
  );
}

/** Banner / onboarding inline — Lote 8 (uma família visual no Hoje). */
export function PraxisInlinePromo({
  icon: Icon,
  iconClassName,
  title,
  subtitle,
  trailing,
  children,
  className,
  bodyClassName,
}) {
  return (
    <div className={cn('rounded-2xl border border-border/80 bg-card/40', className)}>
      <div className="flex items-start gap-3 p-4">
        {Icon ? (
          <Icon
            className={cn('h-5 w-5 shrink-0 mt-0.5 text-muted-foreground', iconClassName)}
            aria-hidden
          />
        ) : null}
        <div className="flex-1 min-w-0">
          <p className="praxis-card-title text-sm leading-snug">{title}</p>
          {subtitle ? (
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{subtitle}</p>
          ) : null}
        </div>
        {trailing ? <div className="shrink-0">{trailing}</div> : null}
      </div>
      {children ? (
        <div className={cn('px-4 pb-4 pt-0 space-y-3', bodyClassName)}>{children}</div>
      ) : null}
    </div>
  );
}

/** Skeleton em colunas (ex.: Compras por prazo). */
export function PraxisColumnsSkeleton({ columns = 3, rowsPerColumn = 2 }) {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {Array.from({ length: columns }, (_, c) => (
        <div key={c} className="space-y-3">
          <Skeleton className="h-4 w-28 rounded-md" />
          <Skeleton className="h-3 w-44 rounded-md" />
          {Array.from({ length: rowsPerColumn }, (_, r) => (
            <Skeleton key={r} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ))}
    </div>
  );
}
