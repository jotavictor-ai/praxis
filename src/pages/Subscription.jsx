import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CreditCard } from 'lucide-react';
import { PageHero } from '@/components/layout/PraxisPage';
import SubscriptionCard from '@/components/settings/SubscriptionCard';
import { Button } from '@/components/ui/button';

export default function Subscription() {
  const [params] = useSearchParams();
  const requestedPlan = params.get('plano');
  const highlightPlan = requestedPlan === 'pro' || requestedPlan === 'business' ? requestedPlan : null;

  return (
    <div className="praxis-page max-w-5xl space-y-6">
      <PageHero
        kicker="Conta e planos"
        kickerIcon={CreditCard}
        title="Assinatura"
        description="Veja o estado da sua conta, compare os planos e gerencie sua assinatura sem surpresas."
        action={
          <Button asChild variant="outline" shape="pill" className="praxis-touch-target">
            <Link to="/configuracoes#settings-assinatura">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Configurações</span>
            </Link>
          </Button>
        }
      />

      <SubscriptionCard standalone highlightPlan={highlightPlan} />
    </div>
  );
}
