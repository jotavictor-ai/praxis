import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, CreditCard, Landmark, Palette } from "lucide-react";
import { toast } from "sonner";
import { praxisApi } from "@/api/praxisClient";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/StatusBadge";
import SourceChip from "@/components/finance/SourceChip";
import { accountBrand, brandOptionsFor, brandSurfaceStyle } from "@/lib/financeBrand";
import { CARD_SITUATION_LABELS, formatDay } from "@/lib/finance";
import { cn } from "@/lib/utils";

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Troca de cor/final com atualização otimista no overview (o cartão muda na hora). */
function useUpdateAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }) => praxisApi.finance.accounts.update(id, data),
    onMutate: async ({ id, data }) => {
      const key = ["finance", "overview"];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old) =>
        old
          ? { ...old, accounts: (old.accounts || []).map((a) => (a.id === id ? { ...a, ...data } : a)) }
          : old,
      );
      return { previous };
    },
    onError: (err, _vars, context) => {
      queryClient.setQueryData(["finance", "overview"], context?.previous);
      toast.error(err?.message || "Não deu para salvar o cartão");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

function BrandPicker({ card, onUpdate, busy, desktopDiscreet = false }) {
  const account = card.account;
  const options = brandOptionsFor(account);
  const current = account?.brand_color || null;
  const effective = accountBrand(account).id;
  const [last4, setLast4] = useState(account?.card_last4 || "");

  useEffect(() => {
    setLast4(account?.card_last4 || "");
  }, [account?.card_last4]);

  function saveLast4() {
    const clean = last4.replace(/\D/g, "");
    if (clean === (account?.card_last4 || "")) return;
    if (clean && clean.length !== 4) {
      toast.error("O final do cartão tem 4 dígitos");
      return;
    }
    onUpdate({ card_last4: clean || null });
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "pointer-events-auto relative z-10 -mr-1.5 -mt-1.5 flex h-9 w-9 items-center justify-center rounded-full transition-[background-color,opacity,transform] duration-150 ease-out hover:bg-black/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current active:scale-[0.96] motion-reduce:transition-none",
            desktopDiscreet && "lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 lg:focus-visible:opacity-100",
          )}
          aria-label={`Cor e final do cartão ${card.name}`}
          title="Cor e final do cartão"
        >
          <Palette className="h-4 w-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-4 rounded-xl p-4">
        <div className="space-y-2.5">
          <p className="text-sm font-medium">Cor do cartão</p>
          <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Cores">
            {options.map((option) => {
              const selected = effective === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={busy}
                  onClick={() => onUpdate({ brand_color: option.id })}
                  aria-pressed={selected}
                  aria-label={option.label}
                  title={option.label}
                  className="flex h-10 w-10 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-full shadow-[inset_0_0_0_1px_hsl(0_0%_100%/0.14)]",
                      option.neutral && "shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.6)]",
                      selected && "ring-2 ring-foreground ring-offset-2 ring-offset-popover",
                    )}
                    style={brandSurfaceStyle(option)}
                  >
                    {selected ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {current ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onUpdate({ brand_color: null })}
              className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Voltar para a cor do banco
            </button>
          ) : null}
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Final do cartão</span>
          <Input
            inputMode="numeric"
            maxLength={4}
            placeholder="4 dígitos"
            value={last4}
            onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
            onBlur={saveLast4}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveLast4();
            }}
            className="h-10 font-mono tabular-nums tracking-[0.2em]"
          />
        </label>
      </PopoverContent>
    </Popover>
  );
}

const CARD_SITUATION_SPOKEN = {
  paid: "Fatura paga",
  min_paid_rolled: "Mínimo pago, o resto rolou para o próximo mês",
  min_open: "Mínimo em aberto",
};

// Selo de alto contraste sobre qualquer cor de cartão usando tokens semânticos da Praxis.
const SEAL_CLASS = {
  paid: "border-success/45 bg-background/90 text-success-foreground",
  min_paid_rolled: "border-white/20 bg-background/90 text-secondary-foreground",
  min_open: "border-warning/50 bg-background/90 text-warning-foreground",
};

function SituationSeal({ situation }) {
  if (!situation || !CARD_SITUATION_LABELS[situation]) return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-none",
        SEAL_CLASS[situation],
      )}
    >
      {CARD_SITUATION_LABELS[situation]}
    </span>
  );
}

function isCreditCard(card) {
  return card?.typeLabel === "Crédito" || card?.account?.kind === "credit";
}

function BankCard({ card, money, active, onSelect, onUpdate, busy, className, desktopGrid = false }) {
  const { brand } = card;
  const muted = { color: brand.muted };
  const isCredit = isCreditCard(card);
  const billLine = card.bill ? `Fatura ${money(card.bill.total)} · pago ${money(card.bill.paid ?? 0)}` : null;
  const limitLine = card.limitAvailable != null ? `Limite livre ${money(card.limitAvailable)}` : null;
  const situation = card.situation || (card.bill?.paidOff ? "paid" : null);
  const spoken = [
    `${card.name}, ${card.typeLabel}. ${card.amountLabel} ${money(card.amount)}`,
    billLine,
    limitLine,
    card.dueLabel,
    situation ? CARD_SITUATION_SPOKEN[situation] : null,
  ]
    .filter(Boolean)
    .join(". ");

  const amountNum = Number(card.amount || 0);

  return (
    <div
      data-active={active ? "true" : "false"}
      className={cn(
        "praxis-bank-card group relative flex min-w-0 select-none flex-col justify-between overflow-hidden rounded-[20px] p-4",
        desktopGrid ? "min-h-[192px] w-full" : "h-[192px] w-full",
        brand.neutral && "praxis-bank-card-neutral",
        className,
      )}
      style={brandSurfaceStyle(brand)}
    >
      {onSelect ? (
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={active}
          aria-label={spoken}
          className="absolute inset-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current"
        />
      ) : null}

      <div className="pointer-events-none relative flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {card.bankLabel ? (
            <p className="truncate text-[11px] font-medium leading-tight" style={muted}>
              {card.bankLabel}
            </p>
          ) : null}
          <p className="praxis-card-title truncate text-[15px] leading-snug">{card.name}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-[11px] font-medium" style={muted}>
            {card.typeLabel}
          </span>
          {(active || desktopGrid) && onUpdate && card.accountId ? (
            <BrandPicker card={card} onUpdate={onUpdate} busy={busy} desktopDiscreet={desktopGrid} />
          ) : null}
        </div>
      </div>

      <div className="pointer-events-none relative my-2 space-y-1">
        <div className="flex min-h-[20px] flex-wrap items-center gap-1.5">
          <p className="praxis-stat-label" style={muted}>
            {card.amountLabel}
          </p>
          <SituationSeal situation={situation} />
        </div>
        <p className={cn("praxis-stat-value break-words text-2xl", amountNum === 0 && "opacity-70")}>
          {money(card.amount)}
        </p>
        {isCredit && (billLine || limitLine) ? (
          <div className="space-y-0.5 pt-0.5 text-[11px] font-medium leading-snug tabular-nums" style={muted}>
            {billLine ? <p className="break-words">{billLine}</p> : null}
            {limitLine ? <p className="break-words">{limitLine}</p> : null}
          </div>
        ) : null}
      </div>

      <div className="pointer-events-none relative flex min-h-4 flex-wrap items-center justify-between gap-2 text-xs">
        {card.last4 ? (
          <span className="font-mono tabular-nums tracking-[0.14em]" style={muted}>
            <span className="sr-only">Final </span>
            <span aria-hidden>•••• </span>
            {card.last4}
          </span>
        ) : (
          <span className="text-[11px] tabular-nums" style={muted}>
            {card.asOf ? `${card.asOfLabel} ${formatDay(card.asOf)}` : "Sem data do último saldo"}
          </span>
        )}
        {card.dueLabel ? <span className="font-medium tabular-nums">{card.dueLabel}</span> : null}
      </div>
    </div>
  );
}

/** Celular e tablet (< lg): carrossel com snap; o cartão mais centralizado vira o ativo. */
function CardCarousel({ cards, activeKey, onSelect, renderCard, className }) {
  const scroller = useRef(null);
  const frame = useRef(0);

  const handleScroll = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const center = el.scrollLeft + el.clientWidth / 2;
      let best = null;
      let bestDist = Infinity;
      for (const child of el.children) {
        const dist = Math.abs(child.offsetLeft + child.offsetWidth / 2 - center);
        if (dist < bestDist) {
          bestDist = dist;
          best = child.dataset.key;
        }
      }
      if (best && best !== activeKey) onSelect(best);
    });
  }, [activeKey, onSelect]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return (
    <div
      ref={scroller}
      onScroll={handleScroll}
      className={cn("praxis-scroll-x flex snap-x snap-mandatory gap-3 px-1 pb-2 pt-1 scroll-px-1", className)}
      aria-label="Cartões"
    >
      {cards.map((card) => (
        <div key={card.key} data-key={card.key} className="w-[min(86%,20rem)] shrink-0 snap-center">
          {renderCard(card, {
            active: card.key === activeKey,
            desktopGrid: false,
            onSelect: (event) => {
              onSelect(card.key);
              event?.currentTarget?.closest("[data-key]")?.scrollIntoView({
                behavior: prefersReducedMotion() ? "auto" : "smooth",
                inline: "center",
                block: "nearest",
              });
            },
          })}
        </div>
      ))}
    </div>
  );
}

export default function WalletCards({ cards, money }) {
  const [activeKey, setActiveKey] = useState(cards[0]?.key);
  const updateAccount = useUpdateAccount();
  const foundIndex = cards.findIndex((c) => c.key === activeKey);
  const activeIndex = foundIndex >= 0 ? foundIndex : 0;
  const active = cards[activeIndex];

  const select = useCallback((key) => setActiveKey(key), []);

  const { bankAccounts, creditCards } = useMemo(() => {
    const bank = [];
    const credit = [];
    for (const card of cards) {
      if (isCreditCard(card)) credit.push(card);
      else bank.push(card);
    }
    return { bankAccounts: bank, creditCards: credit };
  }, [cards]);

  if (!active) return null;

  const renderCard = (card, { active: isActive, onSelect, className, desktopGrid }) => (
    <BankCard
      card={card}
      money={money}
      active={isActive}
      desktopGrid={desktopGrid}
      onSelect={onSelect}
      className={className}
      busy={updateAccount.isPending}
      onUpdate={(data) => updateAccount.mutate({ id: card.accountId, data })}
    />
  );

  return (
    <div className="min-w-0 space-y-4">
      {/* Desktop (lg+): dois grupos limpos e escaneáveis sem sobreposição nem truncamento */}
      <div className="hidden space-y-5 lg:block">
        {bankAccounts.length ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="h-4 w-4 text-success-foreground" aria-hidden />
                <h3 className="text-sm font-semibold text-foreground">Contas</h3>
                <StatusBadge tone="success">Saldo disponível</StatusBadge>
              </div>
              <span className="text-xs tabular-nums text-muted-foreground">
                {bankAccounts.length} {bankAccounts.length === 1 ? "conta" : "contas"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 xl:grid-cols-3">
              {bankAccounts.map((card) => (
                <div key={card.key} className="min-w-0 space-y-1.5">
                  {renderCard(card, { active: card.key === active.key, desktopGrid: true })}
                  <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      {card.asOf ? `${card.asOfLabel} ${formatDay(card.asOf)}` : "Sem data"}
                    </span>
                    <SourceChip source={card.source} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {creditCards.length ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-info-foreground" aria-hidden />
                <h3 className="text-sm font-semibold text-foreground">Cartões de crédito</h3>
                <StatusBadge tone="warning">Fatura</StatusBadge>
                <StatusBadge tone="info">Limite livre</StatusBadge>
              </div>
              <span className="text-xs tabular-nums text-muted-foreground">
                {creditCards.length} {creditCards.length === 1 ? "cartão" : "cartões"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 xl:grid-cols-3">
              {creditCards.map((card) => (
                <div key={card.key} className="min-w-0 space-y-1.5">
                  {renderCard(card, { active: card.key === active.key, desktopGrid: true })}
                  <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      {card.asOf ? `${card.asOfLabel} ${formatDay(card.asOf)}` : "Sem data"}
                    </span>
                    <SourceChip source={card.source} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Mobile e tablet (< lg): carrossel com snap suave e indicador 1/N */}
      <div className="space-y-2 lg:hidden">
        <CardCarousel
          cards={cards}
          activeKey={active.key}
          onSelect={select}
          renderCard={renderCard}
        />
        <div
          className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-muted-foreground"
          aria-live="polite"
        >
          <span className="font-medium text-foreground">{active.name}</span>
          <span aria-hidden>·</span>
          <span className="tabular-nums">
            {active.asOf ? `${active.asOfLabel} ${formatDay(active.asOf)}` : "Sem data do último saldo"}
          </span>
          <SourceChip source={active.source} />
          {cards.length > 1 ? (
            <span className="ml-auto font-mono text-xs tabular-nums text-foreground/80">
              <span className="sr-only">Cartão </span>
              {activeIndex + 1}/{cards.length}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
