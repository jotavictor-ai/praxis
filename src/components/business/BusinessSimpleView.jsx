import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  Target,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PraxisEmptyState, SectionHeading, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import BusinessModuleShowcase from '@/components/shared/BusinessModuleShowcase';
import { buildSectionRead } from '@/lib/readState';
import { isPlanRequiredError } from '@/lib/planAccess';
import {
  businessErrorMessage,
  centsToInput,
  clientStatusLabel,
  formatCents,
  formatDueDate,
  parseReaisToCents,
  stageLabel,
} from '@/lib/business';
import { monthLabel, monthOf, receivableDateText, receivableDescription } from '@/lib/businessMoney';
import {
  PROPOSAL_GROUP_LABELS,
  monthlyGoalProgress,
  summarizeProposals,
  summarizeReceivables,
} from '@/lib/businessSimple';
import { cn } from '@/lib/utils';

const SELECT_CLASS = 'h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm';

function GoalCard({ goalCents, receivedCents, hasReceivables, monthText, hidden, onSaveGoal, busyGoal }) {
  const [editing, setEditing] = useState(false);
  const [rawValue, setRawValue] = useState('');
  const [formError, setFormError] = useState(null);

  const progress = monthlyGoalProgress({ goalCents, receivedCents, hasReceivables });

  function startEdit() {
    setFormError(null);
    setRawValue(goalCents ? centsToInput(goalCents) : '');
    setEditing(true);
  }

  function submit(event) {
    event.preventDefault();
    const parsed = parseReaisToCents(rawValue);
    if (!parsed.ok || parsed.cents === null || parsed.cents <= 0) {
      setFormError('Informe um valor maior que zero, como 5.000,00.');
      return;
    }
    setFormError(null);
    onSaveGoal(parsed.cents, () => setEditing(false));
  }

  function clearGoal() {
    setFormError(null);
    onSaveGoal(null, () => setEditing(false));
  }

  return (
    <Card
      data-testid="business-monthly-goal"
      className="min-w-0 border-primary/25 bg-gradient-to-br from-card via-card to-primary/[0.06] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-primary">
            <Target className="size-3.5" aria-hidden />
            Meta do mês · {monthText}
          </p>
          {progress.status === 'unset' ? (
            <>
              <p className="font-display text-2xl font-semibold text-foreground sm:text-3xl">Sem dado</p>
              <p className="text-sm text-muted-foreground">{progress.reason}</p>
            </>
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="font-display text-2xl font-semibold tabular-nums text-foreground sm:text-3xl">
                {progress.receivedCents !== null ? formatCents(progress.receivedCents, hidden) : 'Sem dado'}
              </p>
              <span className="text-sm tabular-nums text-muted-foreground">
                de {formatCents(progress.goalCents, hidden)}
              </span>
              {progress.status === 'reached' ? (
                <StatusBadge tone="success" icon={CheckCircle2}>Meta batida</StatusBadge>
              ) : null}
            </div>
          )}
        </div>
        {!editing ? (
          <Button
            type="button"
            variant={progress.status === 'unset' ? 'default' : 'outline'}
            className="min-h-11 rounded-full px-4"
            onClick={startEdit}
          >
            {progress.status === 'unset' ? 'Definir meta' : 'Alterar meta'}
          </Button>
        ) : null}
      </div>

      {progress.status !== 'unset' ? (
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {progress.status === 'no_receivables'
                ? progress.reason
                : progress.remainingCents > 0
                  ? `Faltam ${formatCents(progress.remainingCents, hidden)} para bater a meta`
                  : 'Você atingiu a meta deste mês.'}
            </span>
            <span className="font-mono font-semibold tabular-nums text-foreground">{progress.percent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Progresso da meta do mês"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
            className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.08]"
          >
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none',
                progress.status === 'reached' ? 'bg-success' : 'bg-primary',
              )}
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      ) : null}

      {editing ? (
        <form onSubmit={submit} className="mt-4 space-y-3 border-t border-border/70 pt-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <label htmlFor="meta-mes-input" className="mb-1.5 block text-xs font-medium text-foreground">
                Valor da meta (em R$)
              </label>
              <Input
                id="meta-mes-input"
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 10.000,00"
                value={rawValue}
                onChange={e => setRawValue(e.target.value)}
                className="min-h-11 text-base sm:text-sm"
                autoFocus
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="min-h-11 rounded-full px-4" disabled={busyGoal}>
                {busyGoal ? 'Salvando…' : 'Salvar meta'}
              </Button>
              {goalCents ? (
                <Button type="button" variant="outline" className="min-h-11 rounded-full px-4" disabled={busyGoal} onClick={clearGoal}>
                  Limpar meta
                </Button>
              ) : null}
              <Button type="button" variant="ghost" className="min-h-11 rounded-full px-3" disabled={busyGoal} onClick={() => setEditing(false)}>
                Cancelar
              </Button>
            </div>
          </div>
          {formError ? <p role="alert" className="text-xs text-destructive">{formError}</p> : null}
        </form>
      ) : null}
    </Card>
  );
}

function NewReceivableForm({ deals, today, busy, onCreate, onCancel }) {
  const [dealId, setDealId] = useState(deals[0]?.id || '');
  const [amount, setAmount] = useState('');
  const [dueOn, setDueOn] = useState(today);
  const [description, setDescription] = useState('');
  const [error, setError] = useState(null);

  function submit(event) {
    event.preventDefault();
    const parsed = parseReaisToCents(amount);
    if (!dealId) {
      setError('Escolha uma proposta para vincular o recebimento.');
      return;
    }
    if (!parsed.ok || parsed.cents === null || parsed.cents <= 0) {
      setError('Informe um valor válido maior que zero, como 1.500,00.');
      return;
    }
    if (!dueOn) {
      setError('Escolha a data de vencimento.');
      return;
    }
    setError(null);
    onCreate({
      deal_id: dealId,
      amount_cents: parsed.cents,
      due_on: dueOn,
      description: description.trim() || null,
    });
  }

  return (
    <Card className="min-w-0 border-primary/30 bg-card/85 p-4" data-testid="new-receivable-form">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm font-semibold text-foreground">Novo recebimento</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            <label htmlFor="rec-deal" className="mb-1 block text-xs font-medium text-muted-foreground">Proposta</label>
            <select id="rec-deal" value={dealId} onChange={e => setDealId(e.target.value)} className={SELECT_CLASS}>
              {deals.map(deal => (
                <option key={deal.id} value={deal.id}>{deal.title}</option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="rec-amount" className="mb-1 block text-xs font-medium text-muted-foreground">Valor (R$)</label>
            <Input
              id="rec-amount"
              type="text"
              inputMode="decimal"
              placeholder="Ex.: 2.500,00"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              className="min-h-11 text-base sm:text-sm"
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="rec-due" className="mb-1 block text-xs font-medium text-muted-foreground">Vencimento</label>
            <Input
              id="rec-due"
              type="date"
              value={dueOn}
              onChange={e => setDueOn(e.target.value)}
              className="min-h-11 text-base sm:text-sm"
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="rec-desc" className="mb-1 block text-xs font-medium text-muted-foreground">Descrição (opcional)</label>
            <Input
              id="rec-desc"
              type="text"
              placeholder="Ex.: Entrada 50%"
              value={description}
              onChange={e => setDescription(e.target.value)}
              className="min-h-11 text-base sm:text-sm"
            />
          </div>
        </div>
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11 rounded-full px-4" disabled={busy} onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" className="min-h-11 rounded-full px-4" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar recebimento'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default function BusinessSimpleView({
  today,
  hidden = false,
  onNewClient,
  onNewProposal,
  onOpenClient,
  onOpenDeal,
  tourTarget = false,
}) {
  const qc = useQueryClient();
  const month = monthOf(today);
  const monthText = monthLabel(month);
  const [proposalFilter, setProposalFilter] = useState('abertas');
  const [addingReceivable, setAddingReceivable] = useState(false);

  const no402Retry = (count, err) => !isPlanRequiredError(err) && count < 1;
  const clientsQuery = useQuery({ queryKey: ['business', 'clients'], queryFn: () => praxisApi.business.clients.list(), retry: no402Retry });
  const dealsQuery = useQuery({ queryKey: ['business', 'deals'], queryFn: () => praxisApi.business.deals.list(), retry: no402Retry });
  const receivablesQuery = useQuery({ queryKey: ['business', 'money', 'receivables'], queryFn: () => praxisApi.businessMoney.receivables(), retry: no402Retry });
  const goalQuery = useQuery({ queryKey: ['business', 'money', 'goal'], queryFn: () => praxisApi.businessMoney.getGoal(), retry: no402Retry });

  const read = buildSectionRead([clientsQuery, dealsQuery, receivablesQuery, goalQuery]);

  const saveGoalMutation = useMutation({
    mutationFn: (cents) => praxisApi.businessMoney.setGoal(cents),
    onSuccess: async (_data, cents) => {
      await qc.invalidateQueries({ queryKey: ['business', 'money'] });
      toast.success(cents === null ? 'Meta do mês removida.' : 'Meta do mês salva.');
    },
    onError: (err) => toast.error(businessErrorMessage(err, 'Não foi possível salvar a meta.')),
  });

  const createReceivableMutation = useMutation({
    mutationFn: (data) => praxisApi.businessMoney.createReceivable(data),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['business', 'money'] });
      setAddingReceivable(false);
      toast.success('Recebimento salvo.');
    },
    onError: (err) => toast.error(businessErrorMessage(err, 'Não foi possível criar o recebimento.')),
  });

  const markReceivedMutation = useMutation({
    mutationFn: (id) => praxisApi.businessMoney.markReceived(id, { received_on: today }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['business', 'money'] });
      toast.success('Recebimento marcado como recebido.');
    },
    onError: (err) => toast.error(businessErrorMessage(err, 'Não foi possível marcar como recebido.')),
  });

  const clients = useMemo(() => (Array.isArray(clientsQuery.data) ? clientsQuery.data : []), [clientsQuery.data]);
  const deals = useMemo(() => (Array.isArray(dealsQuery.data) ? dealsQuery.data : []), [dealsQuery.data]);
  const receivables = useMemo(() => (Array.isArray(receivablesQuery.data) ? receivablesQuery.data : []), [receivablesQuery.data]);
  const goalCents = goalQuery.data?.monthly_goal_cents ?? null;

  const clientById = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);
  const proposals = useMemo(() => summarizeProposals(deals), [deals]);
  const recSummary = useMemo(() => summarizeReceivables(receivables, month, today), [receivables, month, today]);

  if (read.status === 'error' && isPlanRequiredError(read.error)) {
    return <BusinessModuleShowcase module="negocios" />;
  }
  if (read.status === 'error') {
    return <SectionLoadError what="os negócios" read={read} testId="negocios-erro" />;
  }
  if (read.status === 'loading') {
    return (
      <div className="space-y-4">
        <SectionLoading className="h-36" label="Carregando a meta do mês" />
        <SectionLoading className="h-28" label="Carregando recebimentos" />
        <SectionLoading className="h-44" label="Carregando propostas e clientes" />
      </div>
    );
  }

  const activeProposalBucket = proposals[proposalFilter] || proposals.abertas;
  const openReceivableRows = [...recSummary.items.overdue, ...recSummary.items.monthOpen, ...recSummary.items.otherOpen];

  return (
    <div className="min-w-0 space-y-6" data-testid="negocios-resumo">
      {/* Meta do mês + Recebimentos (bloco destacado pelo tour) */}
      <div data-tour={tourTarget ? 'negocios-visao' : undefined} className="min-w-0 space-y-4">
        <GoalCard
          goalCents={goalCents}
          receivedCents={recSummary.receivedMonth.cents}
          hasReceivables={recSummary.hasData}
          monthText={monthText}
          hidden={hidden}
          busyGoal={saveGoalMutation.isPending}
          onSaveGoal={(cents, done) => saveGoalMutation.mutate(cents, { onSuccess: done })}
        />

        <div data-testid="business-receivables-summary">
          <StatGrid className="mt-0 grid-cols-1 gap-2.5 sm:grid-cols-3">
            <StatTile
              icon={Clock}
              tone={recSummary.toReceiveMonth.cents > 0 ? 'gold' : 'neutral'}
              label="A receber neste mês"
              value={recSummary.toReceiveMonth.cents !== null ? formatCents(recSummary.toReceiveMonth.cents, hidden) : 'Sem dado'}
              period={recSummary.toReceiveMonth.reason}
              className="min-w-0"
            />
            <StatTile
              icon={CheckCircle2}
              tone={recSummary.receivedMonth.cents > 0 ? 'success' : 'neutral'}
              label="Recebido no mês"
              value={recSummary.receivedMonth.cents !== null ? formatCents(recSummary.receivedMonth.cents, hidden) : 'Sem dado'}
              period={recSummary.receivedMonth.reason}
              className="min-w-0"
            />
            <StatTile
              icon={AlertCircle}
              tone={recSummary.overdue.cents > 0 ? 'danger' : 'neutral'}
              label="Atrasado"
              value={recSummary.overdue.cents !== null ? formatCents(recSummary.overdue.cents, hidden) : 'Sem dado'}
              period={recSummary.overdue.reason}
              className="min-w-0"
            />
          </StatGrid>
        </div>
      </div>

      {/* Recebimentos: lançar e marcar recebido */}
      <section className="min-w-0 space-y-3" data-testid="business-receivables-list">
        <SectionHeading
          kicker="Caixa"
          title="Recebimentos"
          icon={Wallet}
          count={receivables.length}
          trailing={deals.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 rounded-full px-3.5"
              onClick={() => setAddingReceivable(v => !v)}
            >
              <Plus className="size-4" aria-hidden />
              Novo recebimento
            </Button>
          ) : null}
        />

        {addingReceivable && deals.length > 0 ? (
          <NewReceivableForm
            deals={deals}
            today={today}
            busy={createReceivableMutation.isPending}
            onCreate={data => createReceivableMutation.mutate(data)}
            onCancel={() => setAddingReceivable(false)}
          />
        ) : null}

        {receivables.length === 0 ? (
          <PraxisEmptyState
            compact
            icon={Wallet}
            title="Nenhum recebimento cadastrado"
            description={deals.length > 0
              ? 'Lance as parcelas das suas propostas para acompanhar o que entra no mês.'
              : 'Crie uma proposta primeiro para registrar seus recebimentos.'}
            actionLabel={deals.length > 0 ? 'Novo recebimento' : 'Nova proposta'}
            onAction={deals.length > 0 ? () => setAddingReceivable(true) : onNewProposal}
          />
        ) : (
          <Card className="min-w-0 divide-y divide-border/70 p-0">
            {openReceivableRows.map(item => {
              const isOverdueRow = item.due_on < today;
              return (
                <div
                  key={item.id}
                  data-testid={`receivable-row-${item.id}`}
                  className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 break-words text-sm font-medium text-foreground">
                        {receivableDescription(item)}
                      </p>
                      <StatusBadge tone={isOverdueRow ? 'danger' : 'warning'}>
                        {isOverdueRow ? 'Atrasado' : 'A receber'}
                      </StatusBadge>
                    </div>
                    <p className="break-words text-xs text-muted-foreground">
                      {item.deal?.title || 'Proposta'}
                      {item.client?.name ? ` · ${item.client.name}` : ''}
                      {' · '}
                      {receivableDateText(item, today)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2.5 sm:justify-end">
                    <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                      {formatCents(item.amount_cents, hidden)}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-11 rounded-full px-3.5"
                      disabled={markReceivedMutation.isPending}
                      onClick={() => markReceivedMutation.mutate(item.id)}
                    >
                      <CheckCircle2 className="size-3.5" aria-hidden />
                      Marcar recebido
                    </Button>
                  </div>
                </div>
              );
            })}

            {recSummary.items.receivedMonth.map(item => (
              <div
                key={item.id}
                data-testid={`receivable-row-${item.id}`}
                className="flex flex-col gap-2 p-3.5 opacity-85 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 break-words text-sm font-medium text-foreground">
                      {receivableDescription(item)}
                    </p>
                    <StatusBadge tone="success">Recebido</StatusBadge>
                  </div>
                  <p className="break-words text-xs text-muted-foreground">
                    {item.deal?.title || 'Proposta'}
                    {item.client?.name ? ` · ${item.client.name}` : ''}
                    {' · '}
                    {receivableDateText(item, today)}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-success-foreground">
                  {formatCents(item.amount_cents, hidden)}
                </span>
              </div>
            ))}
          </Card>
        )}
      </section>

      {/* Propostas: abertas, ganhas e perdidas */}
      <section className="min-w-0 space-y-3" data-testid="business-proposals-section">
        <SectionHeading
          kicker="Comercial"
          title="Propostas"
          icon={FileText}
          count={proposals.total}
          trailing={(
            <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full px-3.5" onClick={onNewProposal}>
              <Plus className="size-4" aria-hidden />
              Nova proposta
            </Button>
          )}
        />

        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Situação das propostas">
          {(['abertas', 'ganhas', 'perdidas']).map(key => {
            const bucket = proposals[key];
            const active = proposalFilter === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setProposalFilter(key)}
                className={cn(
                  'min-h-[76px] min-w-0 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'border-primary/70 bg-primary/14 ring-1 ring-inset ring-primary/35'
                    : 'border-border bg-card/60 hover:border-foreground/30',
                )}
              >
                <span className="block text-xs font-medium text-muted-foreground">{PROPOSAL_GROUP_LABELS[key]}</span>
                <span className="mt-1 block font-display text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                  {bucket.count}
                </span>
                <span className="mt-0.5 block truncate text-[11px] tabular-nums text-muted-foreground">
                  {bucket.count === 0
                    ? 'Nenhuma'
                    : bucket.totalCents !== null
                      ? formatCents(bucket.totalCents, hidden)
                      : 'Sem valor completo'}
                </span>
              </button>
            );
          })}
        </div>

        {activeProposalBucket.items.length === 0 ? (
          <PraxisEmptyState
            compact
            icon={Briefcase}
            title={`Nenhuma proposta em ${PROPOSAL_GROUP_LABELS[proposalFilter]}`}
            description="Crie uma nova proposta ou troque o filtro acima."
            actionLabel="Nova proposta"
            onAction={onNewProposal}
          />
        ) : (
          <Card className="min-w-0 divide-y divide-border/70 p-0">
            {activeProposalBucket.items.map(deal => {
              const client = deal.client_id ? clientById.get(deal.client_id) : null;
              const centsValue = Number.isSafeInteger(deal.est_value_cents)
                ? deal.est_value_cents
                : Number.isSafeInteger(deal.setup_total_cents)
                  ? deal.setup_total_cents
                  : Number.isSafeInteger(deal.monthly_cents)
                    ? deal.monthly_cents
                    : null;
              return (
                <button
                  key={deal.id}
                  type="button"
                  onClick={() => onOpenDeal(deal)}
                  className="flex min-h-14 w-full min-w-0 items-start justify-between gap-3 p-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:items-center sm:px-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium leading-snug text-foreground">{deal.title}</p>
                    <p className="mt-0.5 break-words text-xs leading-snug text-muted-foreground">
                      {client ? client.name : 'Sem cliente'} · {stageLabel(deal.stage)}
                      {deal.next_step_due ? ` · retorno ${formatDueDate(deal.next_step_due, today)}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-medium tabular-nums text-foreground">
                    {centsValue !== null ? formatCents(centsValue, hidden) : 'Sem valor'}
                  </span>
                </button>
              );
            })}
          </Card>
        )}
      </section>

      {/* Clientes */}
      <section className="min-w-0 space-y-3" data-testid="business-clients-section">
        <SectionHeading
          kicker="Carteira"
          title="Clientes"
          icon={Users}
          count={clients.length}
          trailing={(
            <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full px-3.5" onClick={onNewClient}>
              <UserPlus className="size-4" aria-hidden />
              Novo cliente
            </Button>
          )}
        />

        {clients.length === 0 ? (
          <PraxisEmptyState
            compact
            icon={Users}
            title="Nenhum cliente cadastrado"
            description="Cadastre seus clientes para organizar propostas e recebimentos num lugar só."
            actionLabel="Novo cliente"
            onAction={onNewClient}
          />
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {clients.map(client => {
              const dealCount = deals.filter(d => d.client_id === client.id).length;
              return (
                <button
                  key={client.id}
                  type="button"
                  onClick={() => onOpenClient(client)}
                  className="flex min-h-[76px] min-w-0 flex-col justify-between rounded-xl border border-border/80 bg-card/70 p-3.5 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-sm font-semibold leading-snug text-foreground">{client.name}</span>
                    <StatusBadge tone={client.status === 'ativo' ? 'success' : 'neutral'}>
                      {clientStatusLabel(client.status)}
                    </StatusBadge>
                  </div>
                  <span className="mt-2 text-xs text-muted-foreground">
                    {dealCount === 0 ? 'Sem propostas vinculadas' : `${dealCount} ${dealCount === 1 ? 'proposta' : 'propostas'}`}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
