import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Settings as SettingsIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import PraxiaMascot from './PraxiaMascot';

/**
 * Explicação exibida no lugar da conversa quando a conta não tem a PraxIA ativa
 * (por plano sem esse recurso ou por escolha do módulo desligado em Configurações).
 */
export default function PraxiaUnavailableState({ reason = 'plan', onNavigate = null }) {
  const isModuleDisabled = reason === 'module_disabled';
  const title = isModuleDisabled
    ? 'A PraxIA está desativada nesta conta'
    : 'A PraxIA não está disponível no seu plano atual';
  const description = isModuleDisabled
    ? 'Você desligou o módulo Praxis IA nas configurações. Ative de novo quando quiser conversar sobre seus hábitos, tarefas e agenda.'
    : 'Seu plano atual não inclui a PraxIA. Veja os planos disponíveis para liberar a conversa sobre sua rotina.';
  const target = isModuleDisabled ? '/configuracoes#settings-modulos' : '/assinatura?modulo=praxis-ia';
  const ctaLabel = isModuleDisabled ? 'Abrir configurações' : 'Ver planos';

  return (
    <div
      data-testid="praxia-unavailable"
      data-reason={reason}
      className="flex flex-col items-center rounded-2xl border border-border/80 bg-card/75 px-5 py-8 text-center"
    >
      <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full border border-ai/25 bg-background/70">
        <PraxiaMascot estado="parado" tamanho={64} decorative />
      </div>
      <h2 className="praxis-title text-lg font-semibold text-foreground [text-wrap:balance]">
        {title}
      </h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
        {description}
      </p>
      <div className="mt-5">
        <Button asChild shape="pill" className="min-h-11 px-5 font-semibold" onClick={onNavigate || undefined}>
          <Link to={target}>
            {isModuleDisabled ? <SettingsIcon className="h-4 w-4" aria-hidden="true" /> : null}
            <span>{ctaLabel}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </div>
  );
}
