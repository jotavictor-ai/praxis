import React, { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PRESS, StageLabel } from '@/components/business/BusinessBits';
import { PORTFOLIO_STAGES, businessErrorMessage } from '@/lib/business';
import { bpsToPercent, percentToBps, shareOfCents, validateAllocationDraft } from '@/lib/businessMoney';
import { cn } from '@/lib/utils';
import { Money } from './MoneyBits';

/** Negócios que podem receber rateio: os do portfólio e os que já têm fração neste custo. */
function candidates(cost, deals) {
  const current = new Set((cost?.allocations || []).map((share) => share.deal?.id).filter(Boolean));
  return (deals || [])
    .filter((deal) => PORTFOLIO_STAGES.includes(deal.stage) || current.has(deal.id))
    .sort((a, b) => String(a.title).localeCompare(String(b.title), 'pt-BR'));
}

function initialDraft(cost, list) {
  const byDeal = new Map((cost?.allocations || []).map((share) => [share.deal?.id, share.share_bps]));
  return Object.fromEntries(list.map((deal) => [deal.id, byDeal.has(deal.id) ? bpsToPercent(byDeal.get(deal.id)) : '']));
}

function AllocationForm({ cost, deals, hidden, onClose }) {
  const queryClient = useQueryClient();
  const list = useMemo(() => candidates(cost, deals), [cost, deals]);
  const [draft, setDraft] = useState(() => initialDraft(cost, list));
  const [message, setMessage] = useState('');
  const check = validateAllocationDraft(draft);
  const before = validateAllocationDraft(initialDraft(cost, list));
  const changed = JSON.stringify(check.allocations) !== JSON.stringify(before.allocations);
  const monthCents = cost.month_cents;

  const save = useMutation({
    mutationFn: () => praxisApi.businessMoney.replaceAllocations(cost.id, check.allocations),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['business'] });
      toast.success('Rateio salvo');
      onClose();
    },
    onError: (err) => setMessage(businessErrorMessage(err, 'Não deu para salvar o rateio. Tente de novo.')),
  });

  const submit = (event) => {
    event.preventDefault();
    if (!check.ok || !changed || save.isPending) return;
    setMessage('');
    save.mutate();
  };

  if (!list.length) {
    return <p className="text-sm text-muted-foreground">Nenhum negócio no portfólio para receber parte deste custo.</p>;
  }

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="form-rateio" noValidate>
      <ul className="space-y-2">
        {list.map((deal) => {
          const parsed = percentToBps(draft[deal.id]);
          const invalid = !parsed.ok;
          const inputId = `rateio-${deal.id}`;
          return (
            <li key={deal.id} className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-center gap-x-3 gap-y-0.5">
              <label htmlFor={inputId} className="min-w-0">
                <span className="block text-sm font-medium text-stone-100 [overflow-wrap:anywhere]">{deal.title}</span>
                <span className="block text-xs text-muted-foreground">
                  <StageLabel stage={deal.stage} />
                  {parsed.ok && parsed.bps > 0 && monthCents !== null ? (
                    <>
                      {' · '}
                      <Money cents={shareOfCents(monthCents, parsed.bps)} hidden={hidden} />
                    </>
                  ) : null}
                </span>
              </label>
              <div className="relative">
                <Input
                  id={inputId}
                  value={draft[deal.id]}
                  onChange={(event) => setDraft((prev) => ({ ...prev, [deal.id]: event.target.value }))}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  aria-invalid={invalid || undefined}
                  className={cn('h-10 border-white/10 bg-black/20 pr-7 text-right text-base tabular-nums sm:text-sm', invalid && 'border-domain-gold/60')}
                />
                <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="space-y-1 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5" aria-live="polite" data-testid="rateio-resumo">
        <p className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Estrutura, sem rateio</span>
          <span className="flex items-baseline gap-3 tabular-nums">
            <span className="text-stone-100" data-testid="rateio-sobra-ao-vivo">{bpsToPercent(check.leftoverBps)}%</span>
            {monthCents !== null && check.ok ? (
              <Money cents={monthCents - shareOfCentsTotal(monthCents, check.allocations)} hidden={hidden} className="min-w-[5rem] text-right text-stone-300" />
            ) : null}
          </span>
        </p>
        {check.error ? (
          <p role="alert" className="text-sm font-medium text-domain-gold" data-testid="rateio-erro">
            {check.error}
          </p>
        ) : null}
      </div>

      {message ? (
        <p role="alert" className="rounded-xl border border-domain-gold/25 bg-domain-gold/[0.06] px-3.5 py-2.5 text-sm text-stone-100">
          {message}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" className="h-10 rounded-full px-4" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" className={cn('h-10 rounded-full px-5 font-semibold', PRESS)} disabled={!check.ok || !changed || save.isPending} aria-busy={save.isPending || undefined}>
          {save.isPending ? 'Salvando…' : 'Salvar rateio'}
        </Button>
      </div>
    </form>
  );
}

/** Soma do que vai para os negócios, com o mesmo arredondamento por fração da API. */
function shareOfCentsTotal(monthCents, allocations) {
  return allocations.reduce((total, entry) => total + shareOfCents(monthCents, entry.share_bps), 0);
}

/** Diálogo "Ratear": troca os percentuais por negócio. Soma acima de 100% não sai da tela. */
export default function AllocationDialog({ cost, deals, hidden, onClose }) {
  return (
    <Dialog open={Boolean(cost)} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl border-white/10 bg-[#101319] p-5 sm:max-w-lg sm:p-6" data-testid="dialogo-rateio">
        <DialogHeader className="space-y-1 pr-6 text-left">
          <DialogTitle className="text-left text-lg leading-tight [overflow-wrap:anywhere]">Ratear {cost?.name}</DialogTitle>
          <DialogDescription className="text-left">
            {cost && cost.month_cents !== null ? (
              <>
                <Money cents={cost.month_cents} hidden={hidden} /> no mês
              </>
            ) : (
              'Sem valor no mês'
            )}
          </DialogDescription>
        </DialogHeader>
        {cost ? <AllocationForm key={cost.id} cost={cost} deals={deals} hidden={hidden} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
