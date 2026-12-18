import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { SectionLoadError } from '@/components/shared/SectionRead';
import { useAuth } from '@/lib/AuthContext';
import { isLegacyOwnerUser } from '@/lib/planAccess';
import { buildSectionRead } from '@/lib/readState';
import { currentMonitor } from '@/lib/businessInfraSeries';
import { freshness, sortGroupMonitors } from '@/lib/infra';
import { cn } from '@/lib/utils';
import { DetailSection } from '../BusinessBits';
import { StateBadge, useNow } from './InfraBits';

/**
 * Bloco "Saúde" do detalhe do negócio: os monitores ligados a ele, com estado e "lido há X".
 * Só aparece na conta legacy quando a leitura terminou e há monitor ligado (e ligado no Argos).
 */
export default function DealHealth({ dealId }) {
  const { user } = useAuth();
  const isOwner = isLegacyOwnerUser(user);
  const query = useQuery({
    queryKey: ['infra', 'monitors', { deal: dealId }],
    queryFn: () => praxisApi.infra.monitors.list({ deal: dealId }),
    enabled: isOwner && Boolean(dealId),
    refetchInterval: isOwner ? 5 * 60_000 : false,
  });
  const read = buildSectionRead([query]);
  const now = useNow();

  if (!isOwner) return null;

  if (read.status === 'error') {
    return <SectionLoadError what="a saúde dos serviços ligados" read={read} testId="detalhe-saude-erro" />;
  }
  const monitors = Array.isArray(query.data) ? sortGroupMonitors(query.data.filter((monitor) => monitor.active !== 0).map((monitor) => currentMonitor(monitor, now))) : [];
  if (!monitors.length) return null;

  return (
    <DetailSection title="Saúde" testId="detalhe-saude">
      <ul className="space-y-2.5">
        {monitors.map((card) => {
          const fresh = freshness(card, now);
          return (
            <li key={card.key} className="flex min-w-0 items-start justify-between gap-3" data-testid="saude-monitor" data-state={card.state}>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-stone-100 [overflow-wrap:anywhere]">{card.name}</span>
                <span className={cn('block text-xs', fresh.kind === 'stale' ? 'text-stone-400' : 'text-muted-foreground')}>{fresh.text}</span>
              </span>
              <StateBadge state={card.state} className="mt-0.5" />
            </li>
          );
        })}
      </ul>
    </DetailSection>
  );
}
