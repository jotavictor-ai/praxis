import React, { useState } from 'react';
import {
  Barcode,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import {
  formatBrlCents,
  formatFortalezaDate,
  paymentMethodLabel,
  paymentStatusMeta,
  safeInvoiceUrl,
  safePixQrDataUrl,
} from '@/components/settings/subscriptionLogic';
import { cn } from '@/lib/utils';

async function copyTextSafe(text) {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Cai no plano B com execCommand abaixo.
  }
  try {
    if (typeof document !== 'undefined') {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand?.('copy');
      document.body.removeChild(area);
      return Boolean(ok);
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Caixa de pagamento em aberto para Pix (QR + copia e cola), Boleto (linha digitável + PDF)
 * ou Cartão de crédito (link em nova aba na página segura, sem nunca coletar número de cartão).
 */
export function PendingPaymentPanel({
  payment,
  fallbackInvoiceUrl = null,
  onAlreadyPaid,
  isRefreshing = false,
  refreshStatus = '',
  compact = false,
}) {
  const [copiedField, setCopiedField] = useState(null);

  const billingType = String(payment?.billing_type || '').toUpperCase();
  const valueText = formatBrlCents(payment?.value_cents);
  const dueText = formatFortalezaDate(payment?.due_date);
  const invoiceHref = safeInvoiceUrl(payment?.invoice_url || fallbackInvoiceUrl);
  const boletoHref = safeInvoiceUrl(payment?.boleto?.bank_slip_url) || invoiceHref;
  const pixQrSrc = safePixQrDataUrl(payment?.pix?.encoded_image);
  const pixPayload = typeof payment?.pix?.payload === 'string' && payment.pix.payload.trim()
    ? payment.pix.payload.trim()
    : null;
  const pixExpiresText = formatFortalezaDate(payment?.pix?.expiration_date);
  const boletoLine = typeof payment?.boleto?.identification_field === 'string' && payment.boleto.identification_field.trim()
    ? payment.boleto.identification_field.trim()
    : null;

  const isPix = billingType === 'PIX' || Boolean(pixQrSrc || pixPayload);
  const isBoleto = !isPix && (billingType === 'BOLETO' || Boolean(boletoLine));
  const isCard = !isPix && !isBoleto && billingType === 'CREDIT_CARD';

  const handleCopy = async (text, kind) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedField(kind);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === kind ? null : prev));
      }, 2600);
    }
  };

  return (
    <div
      data-testid="pending-payment-panel"
      data-billing-type={billingType || 'GENERIC'}
      className={cn(
        'min-w-0 space-y-3.5 rounded-2xl border border-white/[0.08] bg-background/55',
        compact ? 'p-3.5' : 'p-4 sm:p-5',
      )}
    >
      {/* Resumo da cobrança: forma, valor e vencimento */}
      {(valueText || dueText || billingType) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              tone="gold"
              icon={isPix ? QrCode : isBoleto ? Barcode : CreditCard}
            >
              {paymentMethodLabel(billingType || (isPix ? 'PIX' : isBoleto ? 'BOLETO' : 'CREDIT_CARD'))}
            </StatusBadge>
            {dueText ? (
              <span className="text-xs tabular-nums text-muted-foreground">
                Vence em {dueText}
              </span>
            ) : null}
          </div>
          {valueText ? (
            <span
              data-testid="pending-payment-value"
              className="font-display text-lg font-bold tracking-[-0.02em] tabular-nums text-foreground"
            >
              {valueText}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Pix: QR Code + copia e cola */}
      {isPix ? (
        <div
          data-testid="pix-payment-box"
          className="flex flex-col gap-4 sm:flex-row sm:items-start"
        >
          {pixQrSrc ? (
            <div className="flex shrink-0 flex-col items-center gap-1.5 self-center sm:self-start">
              <div className="rounded-2xl border border-white/15 bg-white p-2.5 shadow-sm">
                <img
                  src={pixQrSrc}
                  alt="QR Code para pagamento via Pix"
                  data-testid="pix-qr-image"
                  className="h-40 w-40 object-contain sm:h-44 sm:w-44"
                />
              </div>
              {pixExpiresText ? (
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  Válido até {pixExpiresText}
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="min-w-0 flex-1 space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                Pague com Pix no app do seu banco
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Escaneie o QR Code ou copie o código abaixo e cole na opção Pix copia e cola.
              </p>
            </div>

            {pixPayload ? (
              <div className="space-y-2">
                <input
                  type="text"
                  readOnly
                  aria-label="Código Pix copia e cola"
                  data-testid="pix-copy-payload"
                  value={pixPayload}
                  onFocus={(event) => event.target.select()}
                  className="h-11 w-full rounded-xl border border-white/[0.08] bg-card/80 px-3 font-mono text-xs text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    shape="pill"
                    data-testid="pix-copy-button"
                    onClick={() => handleCopy(pixPayload, 'pix')}
                    className="praxis-touch-target w-full px-5 font-semibold sm:w-auto"
                  >
                    {copiedField === 'pix' ? (
                      <>
                        <Check className="h-4 w-4" aria-hidden="true" />
                        <span>Código Pix copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        <span>Copiar código Pix</span>
                      </>
                    )}
                  </Button>
                  {invoiceHref ? (
                    <Button asChild variant="outline" shape="pill" className="praxis-touch-target w-full px-4 sm:w-auto">
                      <a href={invoiceHref} target="_blank" rel="noopener noreferrer" data-testid="subscription-invoice-link">
                        <span>Abrir fatura</span>
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : invoiceHref ? (
              <Button asChild shape="pill" className="praxis-touch-target w-full px-5 font-semibold sm:w-auto">
                <a href={invoiceHref} target="_blank" rel="noopener noreferrer" data-testid="subscription-invoice-link">
                  <span>Abrir fatura Pix</span>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Boleto: linha digitável + PDF/fatura */}
      {isBoleto ? (
        <div data-testid="boleto-payment-box" className="space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              Pague seu boleto bancário
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Copie a linha digitável ou abra o boleto completo para pagar no banco. A compensação leva até 2 dias úteis.
            </p>
          </div>

          {boletoLine ? (
            <div
              data-testid="boleto-line"
              className="rounded-xl border border-white/[0.08] bg-card/80 px-3.5 py-3 font-mono text-xs leading-relaxed break-all tabular-nums text-foreground select-all sm:text-sm"
            >
              {boletoLine}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            {boletoLine ? (
              <Button
                type="button"
                shape="pill"
                data-testid="boleto-copy-button"
                onClick={() => handleCopy(boletoLine, 'boleto')}
                className="praxis-touch-target w-full px-5 font-semibold sm:w-auto"
              >
                {copiedField === 'boleto' ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Linha digitável copiada</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copiar linha digitável</span>
                  </>
                )}
              </Button>
            ) : null}
            {boletoHref ? (
              <Button
                asChild
                variant={boletoLine ? 'outline' : 'default'}
                shape="pill"
                className="praxis-touch-target w-full px-4 sm:w-auto"
              >
                <a href={boletoHref} target="_blank" rel="noopener noreferrer" data-testid="boleto-pdf-link">
                  <span>Abrir boleto</span>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            ) : null}
            {invoiceHref && invoiceHref !== boletoHref ? (
              <Button asChild variant="ghost" shape="pill" className="praxis-touch-target w-full px-4 sm:w-auto">
                <a href={invoiceHref} target="_blank" rel="noopener noreferrer" data-testid="subscription-invoice-link">
                  <span>Abrir fatura</span>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            ) : invoiceHref && !boletoHref ? (
              <Button asChild variant="outline" shape="pill" className="praxis-touch-target w-full px-4 sm:w-auto">
                <a href={invoiceHref} target="_blank" rel="noopener noreferrer" data-testid="subscription-invoice-link">
                  <span>Abrir fatura</span>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Cartão de crédito: link seguro em nova aba, nunca coleta número na Praxis */}
      {isCard ? (
        <div data-testid="card-payment-box" className="space-y-3">
          <div className="flex items-start gap-2.5 rounded-xl border border-primary/20 bg-primary/[0.06] px-3.5 py-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p className="text-xs leading-relaxed text-secondary-foreground sm:text-sm">
              Você informa o cartão direto na página segura de pagamento. A Praxis não pede nem guarda dados do seu cartão.
            </p>
          </div>
          {invoiceHref ? (
            <Button asChild shape="pill" className="praxis-touch-target w-full px-5 font-semibold sm:w-auto">
              <a href={invoiceHref} target="_blank" rel="noopener noreferrer" data-testid="subscription-invoice-link">
                <span>Abrir página segura</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Fallback genérico quando só temos invoice_url */}
      {!isPix && !isBoleto && !isCard && invoiceHref ? (
        <div>
          <Button asChild shape="pill" className="praxis-touch-target w-full px-5 font-semibold sm:w-auto">
            <a href={invoiceHref} target="_blank" rel="noopener noreferrer" data-testid="subscription-invoice-link">
              <span>Abrir fatura</span>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </Button>
        </div>
      ) : null}

      {/* Rodapé de confirmação (só recarrega estado do servidor) */}
      {onAlreadyPaid ? (
        <div className="flex flex-wrap items-center gap-2.5 border-t border-white/[0.06] pt-3">
          <Button
            type="button"
            variant="outline"
            shape="pill"
            disabled={isRefreshing}
            onClick={onAlreadyPaid}
            className="praxis-touch-target w-full px-4 sm:w-auto"
          >
            <RefreshCw
              className={cn('h-4 w-4', isRefreshing && 'animate-spin motion-reduce:animate-none')}
              aria-hidden="true"
            />
            <span>{isRefreshing ? 'Conferindo…' : 'Já paguei'}</span>
          </Button>
          {refreshStatus ? (
            <p role="status" aria-live="polite" className="text-xs font-medium text-secondary-foreground">
              {refreshStatus}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Histórico de cobranças e recibos da própria conta (GET /api/billing/payments).
 */
export function PaymentsHistoryCard({ payments = [], isLoading = false, isError = false, onRetry }) {
  if (isLoading) {
    return <Skeleton className="h-28 w-full rounded-2xl" aria-label="Carregando pagamentos e recibos" />;
  }

  return (
    <Card
      role="region"
      aria-labelledby="titulo-pagamentos-recibos"
      data-testid="subscription-payments-card"
      className="praxis-panel min-w-0"
    >
      <CardHeader className="pb-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle id="titulo-pagamentos-recibos" className="flex items-center gap-2 text-base">
            <Receipt className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Pagamentos e recibos</span>
          </CardTitle>
          {payments.length > 0 ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              {payments.length} {payments.length === 1 ? 'registro' : 'registros'}
            </span>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 pt-1">
        {isError ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-warning/30 bg-warning/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-relaxed text-warning-foreground sm:text-sm">
              Não deu para carregar seus recibos agora.
            </p>
            {onRetry ? (
              <Button type="button" variant="outline" size="sm" shape="pill" onClick={onRetry} className="min-h-11 shrink-0">
                Tentar de novo
              </Button>
            ) : null}
          </div>
        ) : payments.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 bg-background/35 px-4 py-4 text-sm text-muted-foreground">
            Nenhum pagamento registrado nesta conta ainda.
          </p>
        ) : (
          <ul
            data-testid="subscription-payments-list"
            className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35"
          >
            {payments.map((item) => {
              const statusMeta = paymentStatusMeta(item.status);
              const dateText = formatFortalezaDate(item.paid_at || item.date || item.due_date);
              const valueText = formatBrlCents(item.value_cents);
              const methodText = paymentMethodLabel(item.billing_type);
              const href = safeInvoiceUrl(item.receipt_url || item.invoice_url);
              return (
                <li
                  key={item.id}
                  data-testid="subscription-payment-row"
                  className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-semibold tabular-nums text-foreground sm:text-base">
                        {valueText || 'Valor registrado'}
                      </span>
                      <StatusBadge tone={statusMeta.tone} dot={statusMeta.paid}>
                        {statusMeta.label}
                      </StatusBadge>
                    </div>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {[methodText, dateText ? `Em ${dateText}` : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  {href ? (
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      shape="pill"
                      className="min-h-11 w-full shrink-0 px-4 sm:w-auto"
                    >
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="payment-receipt-link"
                      >
                        <span>{statusMeta.paid ? 'Ver recibo' : 'Abrir fatura'}</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
