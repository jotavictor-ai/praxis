import { buildSectionRead, isReadable } from '@/lib/readState';
import { SectionLoadError, SectionRead, StaleCopyNote } from '@/components/shared/SectionRead';
import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Plus, Wallet } from "lucide-react";
import { toast } from "sonner";
import { praxisApi } from "@/api/praxisClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  SectionHeading,
  PageHero,
  PraxisEmptyState,
  PraxisListSkeleton,
} from "@/components/layout/PraxisPage";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { FinancasSkeleton } from '@/components/layout/PageSkeletons';
import {
  APR_LABELS,
  DEBT_STATUS_LABELS,
  FINANCE_SECTIONS,
  LANE_LABELS,
  SUB_STATUS_LABELS,
  formatBrl,
  formatDay,
  parseMoneyInput,
  resolveFinanceMonth,
  resolveFinanceTab,
} from "@/lib/finance";
import { coverageView, manualSubtotal } from "@/lib/financeCoverage";
import {
  UNCONFIRMED_MESSAGE,
  intentKeyFor,
  markUnconfirmed,
  outcomeUnknown,
  pendingIntent,
  settleIntent,
} from "@/lib/financeIntent";
import { failureMessage } from "@/lib/apiFailure";
import { buildWalletCards } from "@/lib/financeWallet";
import { useHideMoney } from "@/hooks/useHideMoney";
import SourceChip from "@/components/finance/SourceChip";
import WalletCards from "@/components/finance/WalletCards";
import AccountsGrid from "@/components/finance/AccountsGrid";
import { HideMoneyButton, WalletActions, WalletHero } from "@/components/finance/WalletHero";
import PillTabs from '@/components/layout/PillTabs';
import FinanceTabs, { FINANCE_PANEL_ID, financeTabId } from "@/components/finance/FinanceTabs";
import BankShown from "@/components/finance/BankShown";
import { CoverageNote, CoveredMoney, ManualSubtotal } from "@/components/finance/CoverageNote";
import SpendSheet, { ChoiceChip } from "@/components/finance/SpendSheet";
import MovementsTab from "@/components/finance/MovementsTab";
import OrganizationTab from "@/components/finance/OrganizationTab";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/AuthContext";
import { usesNeutralLabels } from "@/lib/demoUser";
import { getEntitlementAccess } from "@/lib/planAccess";
import { PlanReadOnlyCard } from "@/components/shared/PlanRequiredCard";

function invalidateFinance(queryClient) {
  queryClient.invalidateQueries({ queryKey: ["finance"] });
}

const sectionDomId = (id) => `financas-${id}`;
// a lista de parcelas passa de dezenas de linhas: mostra as primeiras e abre o resto sob pedido
const INSTALLMENTS_SHORT = 5;

const DEBT_KINDS = [
  { id: "card", label: "Cartão" },
  { id: "loan", label: "Empréstimo" },
  { id: "family", label: "Pessoa" },
  { id: "other", label: "Conta atrasada" },
];

function semanticDebtTone(status, apr) {
  if (status === "clean") return "text-muted-foreground";
  if (status === "blocked") return "text-destructive";
  if (apr === "high") return "text-warning-foreground";
  if (status === "waiting") return "text-muted-foreground";
  return "text-foreground";
}

function debtStatusBadgeTone(status) {
  if (status === "clean") return "success";
  if (status === "blocked") return "danger";
  if (status === "open") return "warning";
  return "neutral";
}

/** Atalhos para as partes de Organização: contas, dívidas, parcelas, assinaturas e orçamento. */
function SectionShortcuts({ section, onGo }) {
  return (
    <nav aria-label="Partes de Organização">
      <PillTabs label="Seções de Organização" items={FINANCE_SECTIONS} value={section || 'contas'} onChange={onGo} />
    </nav>
  );
}

function scrollToSection(id) {
  const node = document.getElementById(sectionDomId(id));
  if (!node) return;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

function ProgressBar({ value, max, className }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className={cn("h-1.5 overflow-hidden rounded-full bg-white/[0.06]", className)}>
      <div className="praxis-progress-fill rounded-full bg-primary" style={{ "--p": pct / 100 }} />
    </div>
  );
}

export default function Financas() {
  const { user } = useAuth();
  const financeFullReadOnly = getEntitlementAccess(user, "finance_full") === "read_only";
  // Nome do banco é do titular; demo e outras contas veem um rótulo neutro.
  const balanceLabel = usesNeutralLabels(user) ? "Saldo da conta principal" : "Saldo do Inter";
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { tab, section } = resolveFinanceTab(searchParams.get("aba"));
  const [payDebt, setPayDebt] = useState(null);
  const [payAmount, setPayAmount] = useState("");
  const [payError, setPayError] = useState("");
  const [caixaOpen, setCaixaOpen] = useState(false);
  const [caixaAmount, setCaixaAmount] = useState("");
  const caixaValue = parseMoneyInput(caixaAmount, { signed: true });
  const [spendOpen, setSpendOpen] = useState(false);
  const [allInstallments, setAllInstallments] = useState(false);

  // Diálogo de nova dívida
  const [newDebtOpen, setNewDebtOpen] = useState(false);
  const [debtForm, setDebtForm] = useState({
    title: "",
    balance: "",
    kind: "loan",
    apr_label: "none",
    due_date: "",
    note: "",
  });

  // Diálogo de nova assinatura
  const [newSubOpen, setNewSubOpen] = useState(false);
  const [subForm, setSubForm] = useState({
    name: "",
    amount: "",
    lane: "personal",
    charge_day: "",
    note: "",
  });

  const hide = useHideMoney();
  const { money, text } = hide;

  const overviewQuery = useQuery({
    queryKey: ["finance", "overview"],
    queryFn: () => praxisApi.finance.overview(),
  });
  const { data: overview } = overviewQuery;
  const read = buildSectionRead([overviewQuery]);

  const subscriptionsQuery = useQuery({
    queryKey: ["finance", "subscriptions"],
    queryFn: () => praxisApi.finance.subscriptions.list(),
  });
  const { data: subscriptions = [] } = subscriptionsQuery;

  const installmentsQuery = useQuery({
    queryKey: ["finance", "installments"],
    queryFn: () => praxisApi.finance.installments.list({ status: "open" }),
  });
  const { data: installments = [] } = installmentsQuery;

  const insightsQuery = useQuery({
    queryKey: ["finance", "insights"],
    queryFn: () => praxisApi.finance.insights(),
  });
  const { data: insights, isLoading: insightsLoading, isError: insightsFailed } = insightsQuery;

  const installmentsRead = buildSectionRead([installmentsQuery]);
  const subscriptionsRead = buildSectionRead([subscriptionsQuery]);
  const currentMonth = overview?.month?.month || overview?.today?.slice(0, 7) || "";
  const month = currentMonth ? resolveFinanceMonth(searchParams.get("mes"), currentMonth) : "";

  /** Troca aba e/ou mês mantendo o resto da URL. Aba nova entra no histórico; mês só substitui. */
  function goTo({ aba, mes }, { replace = false } = {}) {
    const next = new URLSearchParams(searchParams);
    if (aba !== undefined) {
      if (!aba || aba === "resumo") next.delete("aba");
      else next.set("aba", aba);
    }
    if (mes !== undefined) {
      if (!mes || mes === currentMonth) next.delete("mes");
      else next.set("mes", mes);
    }
    setSearchParams(next, { replace });
  }

  // link antigo (?aba=dividas) ou atalho: abre Organização e leva até a parte pedida
  useEffect(() => {
    if (tab !== "organizacao" || !section || !overview) return undefined;
    const frame = requestAnimationFrame(() => scrollToSection(section));
    return () => cancelAnimationFrame(frame);
  }, [tab, section, overview]);

  const fixedPaidMutation = useMutation({
    mutationFn: (id) => praxisApi.finance.fixed.markPaid(id),
    onSuccess: (row) => {
      toast.success(`${row?.name || "Despesa"} marcada como paga`);
      invalidateFinance(queryClient);
    },
    onError: (err) => toast.error(err.message || "Não deu para marcar"),
  });

  const payMutation = useMutation({
    mutationFn: ({ id, data }) => praxisApi.finance.debts.pay(id, data),
    onSuccess: (row, { id }) => {
      settleIntent(`pay:${id}`);
      toast.success(row?.replayed ? "Esse pagamento já estava registrado. Nada foi baixado duas vezes." : "Pagamento registrado");
      setPayDebt(null);
      setPayError("");
      invalidateFinance(queryClient);
    },
    onError: (err, { id }) => {
      if (outcomeUnknown(err)) {
        // a resposta não voltou: pode ter gravado. A chave fica guardada e o reenvio igual é seguro.
        markUnconfirmed(`pay:${id}`);
        setPayError(UNCONFIRMED_MESSAGE);
        invalidateFinance(queryClient);
        return;
      }
      settleIntent(`pay:${id}`);
      setPayError(
        err?.status === 409
          ? "Essa tentativa já foi usada com outro valor. Confere o saldo da dívida e registra de novo."
          : failureMessage(err, err?.message || "Não deu para registrar"),
      );
    },
  });

  const createDebtMutation = useMutation({
    mutationFn: (data) => praxisApi.finance.debts.create(data),
    onSuccess: () => {
      toast.success("Dívida adicionada");
      setNewDebtOpen(false);
      setDebtForm({ title: "", balance: "", kind: "loan", apr_label: "none", due_date: "", note: "" });
      invalidateFinance(queryClient);
    },
    onError: (err) => toast.error(err?.message || "Não deu para criar a dívida"),
  });

  const createSubMutation = useMutation({
    mutationFn: (data) => praxisApi.finance.subscriptions.create(data),
    onSuccess: () => {
      toast.success("Assinatura adicionada");
      setNewSubOpen(false);
      setSubForm({ name: "", amount: "", lane: "personal", charge_day: "", note: "" });
      invalidateFinance(queryClient);
    },
    onError: (err) => toast.error(err?.message || "Não deu para criar a assinatura"),
  });

  const caixaMutation = useMutation({
    mutationFn: (amount) =>
      praxisApi.finance.balances.create({
        account_id: "acc-inter",
        amount,
        amount_kind: "available",
        source: "joao",
        locked: true,
        note: "saldo conferido no app",
      }),
    onSuccess: () => {
      toast.success(`${balanceLabel} atualizado`);
      setCaixaOpen(false);
      invalidateFinance(queryClient);
    },
    onError: (err) => toast.error(err.message || "Não deu para atualizar"),
  });

  const deleteSubMutation = useMutation({
    mutationFn: (id) => praxisApi.finance.subscriptions.remove(id),
    onSuccess: () => {
      toast.success("Tirei da lista");
      invalidateFinance(queryClient);
    },
    onError: (err) => toast.error(err.message || "Não deu para apagar"),
  });

  const operationalId = overview?.accounts?.find((a) => a.is_operational)?.id || "acc-inter";

  const openDebts = useMemo(
    () => (overview?.debts || []).filter((d) => d.status !== "clean"),
    [overview],
  );
  const cleanDebts = useMemo(
    () => (overview?.debts || []).filter((d) => d.status === "clean"),
    [overview],
  );
  const liveSubs = subscriptions.filter((s) => s.status !== "cancelled" && s.status !== "cancel" && s.status !== "installment");
  const workSubs = liveSubs.filter((s) => s.lane === "work");
  const personalSubs = liveSubs.filter((s) => s.lane === "personal");

  const topCategories = useMemo(
    () => (insights?.categories || []).slice(0, 5),
    [insights],
  );
  const topCategoriesMax = useMemo(
    () => topCategories[0]?.amount || 1,
    [topCategories],
  );

  const walletCards = useMemo(() => buildWalletCards(overview), [overview]);

  const coverage = coverageView(insights?.coverage, { loading: insightsLoading, failed: insightsFailed });
  const manual = manualSubtotal(coverage, {
    out: insights?.manual_outflow,
    inn: insights?.manual_inflow,
    count: insights?.manual_tx_count,
  });

  function openPay(debt) {
    // se a última tentativa desta dívida ficou sem confirmação, volta com o mesmo valor
    const waiting = pendingIntent(`pay:${debt.id}`);
    setPayDebt(debt);
    setPayAmount(String(waiting?.payload?.amount ?? debt.balance ?? "").replace(".", ","));
    setPayError(waiting ? UNCONFIRMED_MESSAGE : "");
  }

  function closePay() {
    setPayDebt(null);
    setPayError("");
  }

  function openCaixaDialog() {
    const inter = overview.accounts.find((account) => account.id === "acc-inter");
    setCaixaAmount(inter?.available_as_of ? String(inter.available) : "");
    setCaixaOpen(true);
  }

  function showDues() {
    if (tab === "organizacao" && section === "dividas") scrollToSection("dividas");
    else goTo({ aba: "dividas" });
  }

  function goSection(id) {
    if (section === id) scrollToSection(id);
    else goTo({ aba: id }, { replace: true });
  }

  function submitPay() {
    if (!payDebt) return;
    const amount = parseMoneyInput(payAmount);
    if (!(amount > 0)) {
      setPayError("Informe quanto foi pago.");
      return;
    }
    const data = { amount, account_id: operationalId, method: "pix" };
    setPayError("");
    payMutation.mutate({ id: payDebt.id, data: { ...data, intent_key: intentKeyFor(`pay:${payDebt.id}`, data) } });
  }

  function submitNewDebt(e) {
    e.preventDefault();
    const title = debtForm.title.trim();
    const balance = parseMoneyInput(debtForm.balance);
    if (!title) return toast.error("Informe o nome da dívida");
    if (!(balance > 0)) return toast.error("Informe um saldo válido. Ex.: 350 ou 350,00");
    createDebtMutation.mutate({
      title,
      balance,
      kind: debtForm.kind,
      apr_label: debtForm.apr_label,
      due_date: debtForm.due_date || null,
      note: debtForm.note.trim(),
      status: "open",
      source: "joao",
    });
  }

  function submitNewSub(e) {
    e.preventDefault();
    const name = subForm.name.trim();
    const amount = parseMoneyInput(subForm.amount);
    const chargeDay = subForm.charge_day.trim() ? Number(subForm.charge_day) : null;
    if (!name) return toast.error("Informe o nome da assinatura");
    if (!(amount > 0)) return toast.error("Informe o valor mensal. Ex.: 49,90");
    if (chargeDay !== null && !(Number.isInteger(chargeDay) && chargeDay >= 1 && chargeDay <= 31)) {
      return toast.error("Dia da cobrança deve ser de 1 a 31");
    }
    createSubMutation.mutate({
      name,
      amount,
      lane: subForm.lane,
      charge_day: chargeDay,
      note: subForm.note.trim(),
      status: "active",
      source: "joao",
    });
  }

  if (read.status === 'loading') {
    return <FinancasSkeleton />;
  }

  if (read.status === 'error' || !overview) {
    return (
      <div className="praxis-page">
        <PageHero title="Finanças" kicker="Dinheiro" kickerIcon={Wallet} description="Acompanhe caixa livre, movimentações e compromissos do mês." />
        <SectionLoadError what="as finanças" read={read} />
      </div>
    );
  }

  return (
    <div className="praxis-page space-y-8">
      <PageHero title="Finanças" kicker="Dinheiro" kickerIcon={Wallet} description="Acompanhe caixa livre, movimentações e compromissos do mês." action={(
          <div className="flex shrink-0 items-center gap-1.5">
            <Button shape="pill"
              type="button"
              aria-label="Lançar gasto"
              className="h-10 rounded-full px-4 font-semibold"
              onClick={() => setSpendOpen(true)}
            >
              <Plus className="h-4 w-4" aria-hidden />
              <span>
                Lançar<span className="hidden sm:inline"> gasto</span>
              </span>
            </Button>
            <HideMoneyButton hide={hide} />
          </div>
      )} />

      <StaleCopyNote read={read} />
      {financeFullReadOnly ? (
        <PlanReadOnlyCard
          requiredPlan="pro"
          moduleLabel="sincronização bancária"
          description="Seus lançamentos manuais seguem funcionando normalmente e o histórico importado continua guardado. Volte a assinar o Pro para sincronizar contas bancárias de novo."
        />
      ) : null}
      <WalletHero onOrganize={() => goTo({ aba: "orcamento" })} overview={overview} hide={hide} />
      <FinanceTabs tab={tab} onChange={(id) => goTo({ aba: id })} />

      <div
        id={FINANCE_PANEL_ID}
        role="tabpanel"
        aria-labelledby={financeTabId(tab)}
        tabIndex={0}
        className="space-y-8 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
      {tab === "resumo" ? (
      <>
      <Card className="border-warning/30 bg-warning/[0.07]">
        <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <StatusBadge tone="warning" icon={AlertTriangle}>
              Próximo passo
            </StatusBadge>
            <p className="praxis-card-title text-lg leading-snug text-foreground">{text(overview.next_step?.label)}</p>
          </div>
          {overview.next_step?.kind === "cover" && overview.next_step.ref?.kind === "fixed" ? (
            <Button shape="pill"
              type="button"
              variant="outline"
              className="h-10 shrink-0 rounded-full border-warning/35 bg-background/50 text-warning-foreground hover:bg-warning/15"
              disabled={fixedPaidMutation.isPending}
              onClick={() => fixedPaidMutation.mutate(overview.next_step.ref.id)}
            >
              Já paguei {overview.next_step.title}
            </Button>
          ) : null}
        </CardContent>
      </Card>

        <section aria-label="Carteira" className="space-y-4">
          <div className="flex min-w-0 flex-col justify-between gap-4">
            {walletCards.length ? (
              <WalletCards cards={walletCards} money={money} />
            ) : (
              <PraxisEmptyState
                compact
                icon={Wallet}
                title="Nenhum cartão para mostrar"
                description="Consulte as contas e os saldos disponíveis."
                actionLabel="Ver contas" onAction={() => goSection("contas")}
              />
            )}
            <WalletActions midasSync={overview.last_midas_sync} onUpdateBalance={openCaixaDialog} onDues={showDues} />
          </div>
        </section>

        <div className="space-y-8">
          <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 lg:gap-6">
            <Card className="praxis-panel flex h-full flex-col justify-between">
              <CardContent className="flex h-full flex-col justify-between space-y-4 p-5">
                <div className="space-y-3">
                  <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                    Entradas e saídas
                  </p>
                  {overview.invested > 0 ? (
                    <p className="text-xs tabular-nums text-info-foreground">
                      Em auto-invest {money(overview.invested)}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-3 border-t border-white/[0.06] pt-3" data-testid="totals-30d">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">Entradas (30d)</p>
                      <p className="praxis-stat-value text-success-foreground">
                        <CoveredMoney view={coverage} value={insights?.inflow ?? 0} money={money} />
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">Saídas (30d)</p>
                      <p className="praxis-stat-value">
                        <CoveredMoney view={coverage} value={insights?.outflow ?? 0} money={money} />
                      </p>
                    </div>
                  </div>
                  <CoverageNote view={coverage} />
                  <ManualSubtotal manual={manual} money={money} className="pl-3.5" />
                </div>
              </CardContent>
            </Card>

            <Card className="praxis-panel flex h-full flex-col justify-between">
              <CardContent className="flex h-full flex-col justify-between space-y-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                    Categorias (30 dias)
                  </p>
                  {insights && insights.outflow > 0 ? (
                    <span className="text-xs font-medium tabular-nums text-muted-foreground">
                      Total: <CoveredMoney view={coverage} value={insights.outflow} money={money} />
                    </span>
                  ) : null}
                </div>

                {!topCategories.length ? (
                  <SectionRead read={buildSectionRead([insightsQuery])} what="as categorias">
                    <PraxisEmptyState compact
                      title={coverage.zeroIsReal ? "Nenhuma saída nos últimos 30 dias" : "Sem extrato para este período"}
                      actionLabel="Ver movimentações" onAction={() => goTo({ aba: "movimentacoes" })} />
                  </SectionRead>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    {topCategories.map((cat) => (
                      <div key={cat.name} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate text-foreground">{cat.name}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">{money(cat.amount)}</span>
                        </div>
                        <ProgressBar value={cat.amount} max={topCategoriesMax} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
          <section className="space-y-4">
            <SectionHeading title="Reservas deste mês" kicker="Antes de qualquer cartão" />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Card className="praxis-panel">
                <CardContent className="space-y-1 p-4">
                  <p className="praxis-stat-label">Carro</p>
                  <p className={cn("praxis-stat-value", Number(overview.reserved_car || 0) === 0 && "text-muted-foreground")}>
                    {money(overview.reserved_car)}
                  </p>
                </CardContent>
              </Card>
              <Card className="praxis-panel">
                <CardContent className="space-y-1 p-4">
                  <p className="praxis-stat-label">Viver</p>
                  <p className={cn("praxis-stat-value", Number(overview.reserved_live || 0) === 0 && "text-muted-foreground")}>
                    {money(overview.reserved_live)}
                  </p>
                </CardContent>
              </Card>
            </div>
          </section>

          <BankShown onRefresh={() => overviewQuery.refetch()} entries={overview.bank_shown} money={money} />
        </div>
      </>
      ) : null}

      {tab === "organizacao" ? (
        <>
        <SectionShortcuts section={section} onGo={goSection} />

        <div id={sectionDomId("contas")} className="scroll-mt-20">
          <AccountsGrid onRefresh={() => overviewQuery.refetch()} accounts={overview.accounts} money={money} />
        </div>

        <div id={sectionDomId("dividas")} className="scroll-mt-20 space-y-4">
          <SectionHeading
            title="Dívidas"
            kicker={`${money(overview.debts_total)} em aberto`}
            action={
              <Button
                type="button"
                variant="outline"
                shape="pill"
                className="h-10 border-white/10 bg-white/[0.03] px-3.5 text-xs sm:text-sm"
                onClick={() => setNewDebtOpen(true)}
              >
                <Plus className="h-4 w-4" aria-hidden />
                <span>Nova dívida</span>
              </Button>
            }
          />
          {openDebts.map((debt) => (
            <Card key={debt.id} data-testid="debt-row" className="praxis-panel">
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className={cn("text-base font-semibold", semanticDebtTone(debt.status, debt.apr_label))}>
                      {debt.title}
                    </p>
                    <StatusBadge tone={debtStatusBadgeTone(debt.status)} className="text-[10px] uppercase">
                      {DEBT_STATUS_LABELS[debt.status] || debt.status}
                    </StatusBadge>
                    {debt.apr_label !== "none" ? (
                      <StatusBadge tone={debt.apr_label === "high" ? "danger" : "warning"} className="text-[10px] uppercase">
                        {APR_LABELS[debt.apr_label]}
                      </StatusBadge>
                    ) : null}
                    <SourceChip source={debt.source} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {debt.due_date ? `Vence ${formatDay(debt.due_date)}` : "Sem data"}
                    {debt.note ? ` · ${text(debt.note)}` : ""}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <p className="text-lg font-semibold tabular-nums">{money(debt.balance)}</p>
                  <Button shape="pill" type="button" size="sm" className="h-10 rounded-full" onClick={() => openPay(debt)}>
                    Paguei
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
          {!openDebts.length ? (
            <PraxisEmptyState
              compact
              title="Nenhuma dívida em aberto"
              description="Cadastre uma pendência manualmente se precisar acompanhar pagamentos e vencimentos."
              actionLabel="Nova dívida"
              onAction={() => setNewDebtOpen(true)}
            />
          ) : null}
          {cleanDebts.length ? (
            <p className="text-xs text-muted-foreground">
              Já limpo: {cleanDebts.map((d) => d.title).join(", ")}.
            </p>
          ) : null}
        </div>

        <div id={sectionDomId("parcelas")} className="scroll-mt-20 space-y-4">
          <SectionHeading
            title="Parcelas"
            kicker={`${overview.installments_n || 0} em andamento`}
          />
          <p className="text-sm text-muted-foreground">
            {Number(overview.cards_total) > 0
              ? text(`Isso já está dentro da fatura do cartão. Não soma em cima dos ${formatBrl(overview.cards_total)} em faturas abertas.`)
              : "Isso já está dentro da fatura do cartão. Não soma de novo."}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Card className="praxis-panel">
              <CardContent className="space-y-1 p-4">
                <p className="text-xs text-muted-foreground">Ainda resta</p>
                <p className="praxis-stat-value">{money(overview.installments_remaining)}</p>
              </CardContent>
            </Card>
            <Card className="praxis-panel">
              <CardContent className="space-y-1 p-4">
                <p className="text-xs text-muted-foreground">Pesa / mês</p>
                <p className="praxis-stat-value">{money(overview.installments_month)}</p>
              </CardContent>
            </Card>
            <Card className="praxis-panel">
              <CardContent className="space-y-1 p-4">
                <p className="text-xs text-muted-foreground">Última parcela</p>
                <p className="praxis-stat-value">
                  {overview.installments_last ? formatDay(overview.installments_last) : "Sem data"}
                </p>
              </CardContent>
            </Card>
          </div>
          {installmentsRead.status === "error" ? <SectionLoadError what="as parcelas" read={installmentsRead} /> : installmentsRead.status === "loading" ? <PraxisListSkeleton rows={2} /> : !installments.length ? (
            <PraxisEmptyState
              title="Sem parcela em andamento"
              actionLabel="Atualizar parcelas" onAction={() => installmentsQuery.refetch()}
            />
          ) : (
            <div className="space-y-2">
              {(allInstallments ? installments : installments.slice(0, INSTALLMENTS_SHORT)).map((inst) => {
                const acc = overview.accounts.find((a) => a.id === inst.account_id);
                return (
                  <div
                    key={inst.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3"
                  >
                    <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-medium">{inst.title}</p>
                      <SourceChip source={inst.source} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {inst.paid_n}/{inst.total_n}x · {money(inst.monthly)}/mês
                      {acc ? ` · ${acc.name}` : ""}
                    </p>
                    </div>
                    <p className="shrink-0 tabular-nums font-semibold">{money(inst.remaining)}</p>
                  </div>
                );
              })}
              {installments.length > INSTALLMENTS_SHORT ? (
                <div className="flex justify-center pt-1">
                  <Button shape="pill"
                    type="button"
                    variant="outline"
                    className="h-11 rounded-full border-white/10 bg-white/[0.03] px-5"
                    aria-expanded={allInstallments}
                    onClick={() => setAllInstallments((v) => !v)}
                  >
                    {allInstallments ? "Mostrar só as primeiras" : `Ver as ${installments.length} parcelas`}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div id={sectionDomId("assinaturas")} className="scroll-mt-20 space-y-4">
        <SectionHeading
          title="Assinaturas"
          kicker={isReadable(subscriptionsRead) ? `${liveSubs.length} ativas` : undefined}
          action={
            <Button
              type="button"
              variant="outline"
              shape="pill"
              className="h-10 border-white/10 bg-white/[0.03] px-3.5 text-xs sm:text-sm"
              onClick={() => setNewSubOpen(true)}
            >
              <Plus className="h-4 w-4" aria-hidden />
              <span>Nova assinatura</span>
            </Button>
          }
        />
        {subscriptionsRead.status === "error" ? <SectionLoadError what="as assinaturas" read={subscriptionsRead} /> : subscriptionsRead.status === "loading" ? <PraxisListSkeleton rows={2} /> : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {[
            { title: "Trabalho", items: workSubs, total: overview.work_month },
            { title: "Pessoal", items: personalSubs, total: overview.personal_month },
          ].map((block) => (
            <section key={block.title} className="min-w-0 space-y-3">
              <SectionHeading title={block.title} kicker={money(block.total)} />
              {!block.items.length && (
                <PraxisEmptyState
                  compact
                  title="Nenhuma assinatura nesta área"
                  actionLabel="Nova assinatura"
                  onAction={() => {
                    setSubForm((prev) => ({ ...prev, lane: block.title === "Trabalho" ? "work" : "personal" }));
                    setNewSubOpen(true);
                  }}
                />
              )}
              {block.items.map((sub) => (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{sub.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {LANE_LABELS[sub.lane]} · {SUB_STATUS_LABELS[sub.status] || sub.status}
                      {sub.charge_day ? ` · dia ${sub.charge_day}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <p className="tabular-nums font-semibold">{money(sub.amount)}</p>
                    <Button shape="pill"
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-10 rounded-full px-3 text-xs text-muted-foreground hover:text-destructive"
                      disabled={deleteSubMutation.isPending}
                      onClick={() => deleteSubMutation.mutate(sub.id)}
                    >
                      Apagar
                    </Button>
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>)}
        </div>

        <div id={sectionDomId("orcamento")} className="scroll-mt-20">
          <OrganizationTab
            overview={overview}
            money={money}
            month={month}
            onMonthChange={(next) => goTo({ mes: next }, { replace: true })}
          />
        </div>
        </>
      ) : null}

      {tab === "movimentacoes" ? <MovementsTab overview={overview} money={money} onSpend={() => setSpendOpen(true)} /> : null}
      </div>

      <SpendSheet
        open={spendOpen}
        onOpenChange={setSpendOpen}
        accounts={overview.accounts}
        today={overview.today}
      />

      <Dialog open={Boolean(payDebt)} onOpenChange={(open) => !open && closePay()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Registrar pagamento{payDebt ? ` · ${payDebt.title}` : ""}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Isso não paga no banco. Só baixa a fila aqui quando o Pix já saiu.
          </p>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              submitPay();
            }}
          >
            <label className="block space-y-1.5 text-sm">
              <span className="text-muted-foreground">Valor</span>
              <Input
                type={hide.hidden ? "password" : "text"}
                autoComplete="off"
                inputMode="decimal"
                value={payAmount}
                onChange={(e) => {
                  setPayAmount(e.target.value.replace(/[^\d.,]/g, ""));
                  setPayError("");
                }}
                aria-invalid={Boolean(payError)}
                aria-describedby={payError ? "pay-error" : undefined}
                className="tabular-nums"
              />
            </label>
            {payError ? (
              <p id="pay-error" role="alert" className="text-sm text-warning-foreground">
                {payError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button shape="pill" type="button" variant="ghost" className="rounded-full" onClick={closePay}>
                Cancelar
              </Button>
              <Button shape="pill" type="submit" className="rounded-full" disabled={payMutation.isPending}>
                {payMutation.isPending ? "Registrando…" : payError === UNCONFIRMED_MESSAGE ? "Tentar de novo" : "Confirmar"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={newDebtOpen} onOpenChange={setNewDebtOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Nova dívida</DialogTitle>
            <DialogDescription>Cadastre manualmente para acompanhar o saldo restante e registrar pagamentos.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitNewDebt} className="space-y-4">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">Descrição</span>
              <Input
                value={debtForm.title}
                onChange={(e) => setDebtForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Ex.: Empréstimo, acordo ou cartão"
                className="h-11 rounded-xl"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Saldo em aberto</span>
                <Input
                  type={hide.hidden ? "password" : "text"}
                  autoComplete="off"
                  inputMode="decimal"
                  value={debtForm.balance}
                  onChange={(e) => setDebtForm((f) => ({ ...f, balance: e.target.value.replace(/[^\d.,]/g, "") }))}
                  placeholder="350,00"
                  className="h-11 rounded-xl tabular-nums"
                />
              </label>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Vencimento (opcional)</span>
                <Input
                  type="date"
                  value={debtForm.due_date}
                  onChange={(e) => setDebtForm((f) => ({ ...f, due_date: e.target.value }))}
                  className="h-11 rounded-xl"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Tipo</span>
                <Select value={debtForm.kind} onValueChange={(v) => setDebtForm((f) => ({ ...f, kind: v }))}>
                  <SelectTrigger className="h-11 rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DEBT_KINDS.map((k) => (
                      <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Juros</span>
                <Select value={debtForm.apr_label} onValueChange={(v) => setDebtForm((f) => ({ ...f, apr_label: v }))}>
                  <SelectTrigger className="h-11 rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(APR_LABELS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            </div>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">Observação (opcional)</span>
              <Input
                value={debtForm.note}
                onChange={(e) => setDebtForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="Detalhes do combinado ou parcela"
                className="h-11 rounded-xl"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <Button shape="pill" type="button" variant="ghost" onClick={() => setNewDebtOpen(false)}>
                Cancelar
              </Button>
              <Button shape="pill" type="submit" className="px-5" disabled={createDebtMutation.isPending}>
                {createDebtMutation.isPending ? "Salvando…" : "Adicionar dívida"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={newSubOpen} onOpenChange={setNewSubOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Nova assinatura</DialogTitle>
            <DialogDescription>Adicione assinaturas recorrentes para entrar na visão do mês e nos compromissos.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitNewSub} className="space-y-4">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">Nome</span>
              <Input
                value={subForm.name}
                onChange={(e) => setSubForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Ex.: Spotify, OpenAI, academia"
                className="h-11 rounded-xl"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Valor mensal</span>
                <Input
                  type={hide.hidden ? "password" : "text"}
                  autoComplete="off"
                  inputMode="decimal"
                  value={subForm.amount}
                  onChange={(e) => setSubForm((f) => ({ ...f, amount: e.target.value.replace(/[^\d.,]/g, "") }))}
                  placeholder="49,90"
                  className="h-11 rounded-xl tabular-nums"
                />
              </label>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Dia da cobrança</span>
                <Input
                  inputMode="numeric"
                  value={subForm.charge_day}
                  onChange={(e) => setSubForm((f) => ({ ...f, charge_day: e.target.value.replace(/\D/g, "").slice(0, 2) }))}
                  placeholder="1 a 31"
                  className="h-11 rounded-xl tabular-nums"
                />
              </label>
            </div>
            <fieldset className="space-y-1.5 text-sm">
              <legend className="font-medium">Área</legend>
              <div className="flex gap-2">
                <ChoiceChip selected={subForm.lane === "personal"} onClick={() => setSubForm((f) => ({ ...f, lane: "personal" }))}>
                  Pessoal
                </ChoiceChip>
                <ChoiceChip selected={subForm.lane === "work"} onClick={() => setSubForm((f) => ({ ...f, lane: "work" }))}>
                  Trabalho
                </ChoiceChip>
              </div>
            </fieldset>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">Observação (opcional)</span>
              <Input
                value={subForm.note}
                onChange={(e) => setSubForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="Plano ou conta vinculada"
                className="h-11 rounded-xl"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <Button shape="pill" type="button" variant="ghost" onClick={() => setNewSubOpen(false)}>
                Cancelar
              </Button>
              <Button shape="pill" type="submit" className="px-5" disabled={createSubMutation.isPending}>
                {createSubMutation.isPending ? "Salvando…" : "Adicionar assinatura"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={caixaOpen} onOpenChange={setCaixaOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{balanceLabel} agora</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">O que o app mostra hoje. Esse número trava por cima da foto antiga.</p>
          <Input
            type={hide.hidden ? "password" : "text"}
            autoComplete="off"
            aria-label={balanceLabel}
            inputMode="decimal"
            value={caixaAmount}
            onChange={(e) => setCaixaAmount(e.target.value)}
            className="tabular-nums"
          />
          <div className="flex justify-end gap-2">
            <Button shape="pill" type="button" variant="ghost" className="rounded-full" onClick={() => setCaixaOpen(false)}>
              Cancelar
            </Button>
            <Button shape="pill"
              type="button"
              className="rounded-full"
              disabled={caixaMutation.isPending || !Number.isFinite(caixaValue)}
              onClick={() => caixaMutation.mutate(caixaValue)}
            >
              Salvar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
