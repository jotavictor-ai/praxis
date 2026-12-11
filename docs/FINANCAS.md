# Finanças na Praxis: Guia Operacional

A aba **/financas** consolida o mês financeiro em poucos segundos: quanto existe de caixa disponível, o que vence nos próximos dias, o estado das faturas de cartão e o espaço seguro para gastar sem surpresas.

---

## 1. De onde vêm os números (Fontes atuais)

| Fonte | Papel | Como funciona |
|---|---|---|
| **App do banco** | **Juiz de pagamento** | É onde você confere o valor final antes de pagar qualquer boleto, Pix ou fatura. O aplicativo do banco sempre prevalece sobre qualquer painel. |
| **Pluggy via Argos / Midas (Open Finance)** | **Alimentação automática vigente** | Fluxo automatizado na VPS que coleta saldos, faturas e status de cartão no Pluggy e envia um pacote normalizado e idempotente para `POST /api/finance/ingest/pluggy` (autenticado com `X-Praxis-Actor: midas`, ou pela sessão do titular). Alimenta `finance_balances`, `finance_card_status`, `finance_pending_transactions` e, quando presentes no pacote, `finance_transactions`. |
| **Lançamento manual (Titular / Agentes)** | **Controle, ajustes e exceções** | Contas fora do Open Finance, dívidas parceladas, despesas fixas e correções manuais que você ou o Midas/A.N.A. registram diretamente na Praxis. |

### Legado aposentado: Pierre

O conector antigo **Pierre** (`api/pierreSync.js` e rota `POST /api/finance/sync`) está **aposentado** e não é mais usado pela interface. O código permanece apenas por compatibilidade histórica e continua bloqueado para contas não-titulares (e devolve `403 demo_blocked` na conta de demonstração).

---

## 2. Regra de ouro: Travamento (`locked=1` / `source=joao`)

Se você corrigir um saldo, despesa fixa, assinatura ou dívida manualmente (ou confirmar um pagamento):

- **Saldos travados ficam como estão.** O Pluggy grava o saldo em linha própria e não apaga dívidas manuais.
- **Exceção: dívida de cartão ligada à conta.** A cada pacote com fatura, `updateCardDebt` (`api/services/finance/ingest.js`) reescreve saldo, mínimo, vencimento, status e `source` da primeira dívida `card` com o `account_id` da conta, sem olhar `locked`. Essa dívida segue a fatura do banco, mesmo travada.
- Pagamentos manuais confirmados que o banco ainda não refletiu são preservados (`bill_paid_manual` em `finance_card_status` e `matched_tx_id` em `finance_transactions`), evitando contagem duplicada.

---

## 3. Saldo fresco não é o mesmo que extrato completo

A Praxis separa de forma explícita duas dimensões de frescor:

1. **Frescor de saldo e fatura (`bank_data_as_of` em `GET /api/finance/overview`):** indica quando o último pacote do Pluggy atualizou saldos, limites e status de cartão (`safe_to_spend` e `bills_due_7d`).
2. **Cobertura de extrato (`GET /api/finance/coverage`):** indica até que data existem lançamentos confirmados por conta e origem no período consultado. Se o pacote trouxe apenas saldos sem `transactions[]`, a Praxis sinaliza lacuna de extrato em vez de fingir gasto zerado.

---

## 4. Isolamento da conta demonstração e segurança

- **Somente leitura bancária:** a Praxis nunca inicia Pix, transferência ou pagamento. Serve exclusivamente para leitura, planejamento e conciliação.
- **Conta demonstração (`is_demo = true`):** roda em banco SQLite isolado com contas e transações fictícias. Chamadas para `POST /api/finance/ingest/pluggy` e `POST /api/finance/sync` são bloqueadas no servidor com `403` (`code: "demo_blocked"`).
- **Idempotência de escrita:** lançamentos e baixas aceitam `Idempotency-Key` (ou `intent_key`), impedindo duplicação em reenvios de rede.

---

## 5. Resumo em uma frase

> **Pluggy (via Argos/Midas) mantém o retrato atualizado; você manda no que está travado; o app do banco decide o pagamento.**
