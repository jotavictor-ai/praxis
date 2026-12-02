import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { PRESS } from '@/components/business/BusinessBits';
import { businessErrorMessage, formatDueDate, hasMoney, isRevisionConflict, needsMoneyConfirmation } from '@/lib/business';
import { pendingProposal } from '@/lib/businessMoney';
import { fortalezaDateKey } from '@/lib/dates';
import { cn } from '@/lib/utils';

const CONFLICT = 'Este negócio mudou em outro lugar. Os valores foram recarregados: confira e confirme de novo.';

/**
 * Dentro do bloco Combinado do detalhe: "Confirmar valores" (valor a confirmar), "Confirmado por você"
 * (já confirmado) e o aviso de valor novo proposto por agente sobre valor confirmado.
 * Lê os eventos do mesmo cache do detalhe do negócio (nenhuma leitura a mais).
 */
export default function DealMoneyConfirm({ deal, hidden }) {
  const queryClient = useQueryClient();
  const detail = useQuery({ queryKey: ['business', 'deal', deal.id], queryFn: () => praxisApi.business.deals.get(deal.id) });
  const [message, setMessage] = useState('');
  const flying = useRef(false);

  const confirm = useMutation({
    mutationFn: () => praxisApi.business.deals.update(deal.id, { money_confirmed: 1, expected_revision: deal.revision }),
    onSuccess: () => {
      setMessage('');
      queryClient.invalidateQueries({ queryKey: ['business'] });
      toast.success('Valores confirmados');
    },
    onError: async (err) => {
      if (isRevisionConflict(err)) {
        setMessage(CONFLICT);
        await detail.refetch();
        queryClient.invalidateQueries({ queryKey: ['business'] });
        return;
      }
      setMessage(businessErrorMessage(err, 'Não deu para confirmar. Tente de novo.'));
    },
    onSettled: () => {
      flying.current = false;
    },
  });

  const send = () => {
    if (flying.current || confirm.isPending) return;
    flying.current = true;
    confirm.mutate();
  };

  const proposal = pendingProposal(deal, detail.data?.events, hidden);
  const pending = needsMoneyConfirmation(deal);
  const confirmed = hasMoney(deal) && Number(deal.money_confirmed) === 1;
  if (!proposal && !pending && !confirmed && !message) return null;

  return (
    <div className="space-y-2.5 border-t border-white/[0.06] pt-3" data-testid="confirmar-valores">
      {proposal ? (
        <div className="rounded-xl border border-domain-gold/25 bg-domain-gold/[0.05] px-3.5 py-2.5 text-sm" data-testid="valor-proposto">
          <p className="font-medium text-stone-100">
            {proposal.actor} propôs valor novo{proposal.date ? ` em ${formatDueDate(proposal.date, fortalezaDateKey())}` : ''}
          </p>
          <ul className="mt-1 space-y-0.5 text-stone-300">
            {proposal.items.map((item) => (
              <li key={item.field} className="tabular-nums">
                {item.label}: {item.value}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">Para aceitar, edite o negócio.</p>
        </div>
      ) : null}
      {pending ? (
        <Button
          type="button"
          variant="outline"
          className={cn('h-10 rounded-full border-domain-gold/30 px-4 text-sm font-medium text-domain-gold hover:border-domain-gold/50 hover:bg-domain-gold/[0.06] hover:text-domain-gold', PRESS)}
          disabled={confirm.isPending}
          aria-busy={confirm.isPending || undefined}
          onClick={send}
        >
          {confirm.isPending ? 'Confirmando…' : 'Confirmar valores'}
        </Button>
      ) : null}
      {confirmed ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="valores-confirmados">
          <Check className="h-3.5 w-3.5 text-domain-wellness" aria-hidden />
          Confirmado por você
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="rounded-xl border border-domain-gold/25 bg-domain-gold/[0.06] px-3.5 py-2.5 text-sm text-stone-100" data-testid="aviso-confirmar">
          {message}
        </p>
      ) : null}
    </div>
  );
}
