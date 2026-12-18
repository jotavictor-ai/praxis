import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Lock } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { getPlanRequiredInfo, planDisplayName } from '@/lib/planAccess';
import { cn } from '@/lib/utils';

/**
 * Cartão exibido quando uma rota direta devolve 402 `plan_required` (FROZEN 7.4).
 * Substitui erro genérico por convite claro e direto para `/assinatura`.
 */
export default function PlanRequiredCard({
  error,
  compact = false,
  className,
  testId = 'plan-required-card',
}) {
  const { planName, requiredPlan, readOnly } = getPlanRequiredInfo(error);
  const href = `/assinatura?plano=${encodeURIComponent(requiredPlan)}`;

  return (
    <Card
      role="region"
      aria-label={`Disponível no ${planName}`}
      data-testid={testId}
      data-required-plan={requiredPlan}
      className={cn(
        'praxis-panel min-w-0 border-primary/25 bg-card/90',
        className,
      )}
    >
      <CardContent
        className={cn(
          'flex flex-col items-center text-center',
          compact ? 'gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:text-left' : 'gap-4 px-6 py-8 sm:py-10',
        )}
      >
        <div className={cn('flex flex-col items-center', compact ? 'sm:flex-row sm:items-center sm:gap-3.5 sm:text-left' : 'gap-3')}>
          <div
            className={cn('praxis-empty-medal shrink-0', compact ? 'h-10 w-10' : 'mb-1')}
            data-tone="gold"
          >
            <Lock className={cn(compact ? 'h-4 w-4' : 'h-5 w-5', 'text-primary')} aria-hidden="true" />
          </div>
          <div className={cn('min-w-0 space-y-1.5', !compact && 'max-w-md')}>
            <div className={cn('flex flex-wrap items-center gap-2', compact ? 'justify-center sm:justify-start' : 'justify-center')}>
              <h2 className={cn('praxis-card-title text-foreground', compact ? 'text-base' : 'text-xl')}>
                Disponível no {planName}
              </h2>
              <StatusBadge tone="gold">{planName}</StatusBadge>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
              {readOnly
                ? `Seus dados continuam guardados e visíveis. Para editar de novo, volte a assinar o plano ${planName}.`
                : `Este recurso faz parte do plano ${planName}. Confira o que muda ao ativar o plano na sua conta.`}
            </p>
          </div>
        </div>

        <Button
          asChild
          shape="pill"
          className={cn('praxis-touch-target shrink-0 px-5 font-semibold', compact ? 'w-full sm:w-auto' : 'mt-1')}
        >
          <Link to={href}>
            <span>{readOnly ? 'Voltar a assinar' : 'Ver planos'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * Aviso discreto exibido no topo de módulos abertos em modo só leitura após descida de plano.
 * Mantém todo o histórico visível e oferece caminho direto para voltar a assinar.
 */
export function PlanReadOnlyCard({
  requiredPlan = 'pro',
  moduleLabel,
  description,
  className,
  testId = 'plan-readonly-card',
}) {
  const planName = planDisplayName(requiredPlan);
  const href = `/assinatura?plano=${encodeURIComponent(requiredPlan)}`;
  const copy = description
    || (moduleLabel
      ? `Seus dados de ${moduleLabel} continuam guardados aqui em modo só leitura. Volte a assinar o ${planName} para criar ou editar de novo.`
      : `Seus dados continuam guardados aqui em modo só leitura. Volte a assinar o ${planName} para criar ou editar de novo.`);

  return (
    <Card
      role="region"
      aria-label={`Modo só leitura · Disponível no ${planName}`}
      data-testid={testId}
      data-required-plan={requiredPlan}
      className={cn('praxis-panel min-w-0 border-primary/25 bg-primary/[0.04]', className)}
    >
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="praxis-empty-medal h-10 w-10 shrink-0" data-tone="gold">
            <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-foreground">
                Disponível no {planName}
              </p>
              <StatusBadge tone="gold">Só leitura</StatusBadge>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
              {copy}
            </p>
          </div>
        </div>
        <Button
          asChild
          shape="pill"
          className="praxis-touch-target w-full shrink-0 px-5 font-semibold sm:w-auto"
        >
          <Link to={href}>
            <span>Voltar a assinar</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
