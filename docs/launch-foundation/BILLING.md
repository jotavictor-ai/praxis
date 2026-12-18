# Cobrança e planos (Fases 2, 3 e Fase F)

Como ligar, testar e desligar a cobrança da Praxis pelo Asaas. Contrato base: `docs/launch-foundation/FASE23-FROZEN.md` (a seção 12, revisão do Argos, vale sobre as anteriores) ampliado pelo checkout completo da Fase F.

Para o roteiro pronto da **primeira compra real com estorno em produção**, veja [`CHECKOUT-PRIMEIRA-COMPRA.md`](./CHECKOUT-PRIMEIRA-COMPRA.md).

## Princípio

Sem as chaves abaixo, nada muda em produção: nenhum portão barra, as compras respondem `503 billing_disabled`, o webhook responde `503` e nada sai para o Asaas. A conta principal (titular), contas **Founders** e a `FORJA_API_KEY` dos agentes nunca recebem `402`, com ou sem cobrança.

## Chaves (só no ambiente do serviço; nunca no git, nunca em log)

| chave | para quê |
|---|---|
| `PRAXIS_BILLING=1` | liga checkout, troca, cancelamento, recibos, webhook, reprocesso e a fila de cancelamento de conta apagada |
| `PRAXIS_ASAAS_API_KEY` | chave da conta Asaas (sandbox começa com `$aact_hmlg_`, produção com `$aact_prod_`) |
| `PRAXIS_ASAAS_WEBHOOK_TOKEN` | o `authToken` do webhook (mais de 32 caracteres; nunca a própria chave da API) |
| `PRAXIS_ASAAS_ENV` | `sandbox` (padrão) ou `production` |
| `PRAXIS_PLAN_ENFORCEMENT=1` | liga os portões de plano (`402 plan_required`) e a cota diária da praxIA por plano; independe da cobrança |
| `PRAXIS_BILLING_GRACE_DAYS` | carência depois do vencimento (padrão 7) |
| `PRAXIS_PRICES_CONFIRMED=1` | compatibilidade com a fase anterior (os preços já estão confirmados no catálogo: Pro R$ 29,90/mês ou R$ 299,00 anual à vista; Business R$ 49,90/mês ou R$ 499,00 anual à vista) |

A cobrança só liga com as três primeiras juntas. Depois de mudar o ambiente, o serviço precisa ser reiniciado.

## Formas de pagamento e ciclos (Fase F)

- **Mensal (`cycle: 'monthly'`):** cria assinatura recorrente (`POST /subscriptions`, `cycle: 'MONTHLY'`).
- **Anual à vista (`cycle: 'yearly'`):** cria **cobrança única avulsa** (`POST /payments`, sem assinatura recorrente e **nunca** com parcelamento/`installmentCount`). O cliente Asaas e o servidor recusam qualquer campo de parcelamento (`400 installments_not_allowed`), e o webhook ignora pagamentos parcelados (`installment_not_allowed`). Ao confirmar o pagamento único, libera 12 meses em `paid_until`.
- **Pix (`billing_type: 'PIX'`):** busca `GET /payments/:id/pixQrCode` e devolve QR Code em PNG base64 (`pix.encoded_image`), copia e cola (`pix.payload`) e validade (`pix.expiration_date`) em `/checkout`, `/change` (upgrade) e `/subscription` (`pending_payment`).
- **Boleto (`billing_type: 'BOLETO'`):** busca `GET /payments/:id/identificationField` e devolve linha digitável (`boleto.identification_field`) e link do PDF (`boleto.bank_slip_url`).
- **Cartão de crédito (`billing_type: 'CREDIT_CARD'`):** devolve apenas o link hospedado e seguro do Asaas (`invoice_url`, aberto em nova aba via `<a>`). A Praxis nunca exibe campo de cartão e recusa qualquer payload com dados de cartão (`400 card_data_forbidden`).
- **Idempotência:** `/checkout` e `/change` aceitam o cabeçalho `Idempotency-Key` e mantêm serialização em voo por conta; cliques duplos simultâneos ou repetidos devolvem a mesma cobrança (`idempotent: true`) sem criar cobrança duplicada.
- **Troca de plano (`POST /api/billing/change`):**
  - **Upgrade** (ex.: Pro→Business ou Mensal→Anual): gera cobrança única da diferença proporcional (respeitando o mínimo de R$ 5,00 do Asaas) e **só libera o novo plano após confirmação do webhook**. Ao passar de mensal para anual à vista, o webhook cancela a assinatura mensal antiga (ou enfileira em `praxis_pending_billing_cancels`).
  - **Downgrade** (ex.: Business→Pro): agenda para `paid_until` (`updatePendingPayments: false`, nunca reduz fatura do período atual).
- **Cancelamento (`POST /api/billing/cancel`):** cobre assinatura mensal (`DELETE /subscriptions/:id`), plano anual à vista ativo (marca `plan_status = 'canceled'` mantendo `paid_until`) e cobrança pendente em aberto (`DELETE /payments/:id`).
- **Recibos (`GET /api/billing/payments`):** lista cobranças da própria conta (valor em centavos, data, forma, status e link seguro do recibo/fatura), com filtro estrito por `customer` + `externalReference` (fallback local filtrado por `user_id`) e cache de 30 s.
- **Descida de plano sem perda de dados:** `praxis_users.highest_paid_plan` guarda o maior plano pago que a conta já teve; ao descer `Business → Pro → Free` (ou após carência/cancelamento), os módulos acima do plano atual ficam em `read_only` (leitura `200`, escrita `402` com `read_only: true`), sem apagar dados e sem erro `500`.

## Founders grátis por convite

- O titular (sessão web `legacy_owner`) pode marcar um convite como **Founders** (`is_founder: true` em `POST /api/access/invites`).
- Quem aceita o convite (por senha ou Firebase) nasce com `is_founder = 1`, plano `business` ativo **sem prazo** (`paid_until = NULL`, `reason = 'founder'`) e vê **"Founders · tudo liberado"** em Assinatura sem nenhum botão de pagar.
- Compras, trocas e cancelamentos para contas Founders respondem `409 founder_plan` sem chamar o Asaas; webhooks de cobrança ignoram contas Founders.
- O titular consulta contas Founders em `GET /api/access/founders` e pode remover o selo em `DELETE /api/access/founders/:id` (também pela tela Configurações › Convites); ao tirar o selo, a conta volta para o Free mantendo todos os módulos anteriores em modo só leitura.

## Webhook no painel do Asaas

- URL: `https://onepraxis.app/api/billing/webhook/asaas`. Sempre pelo domínio da Vercel: com a trava de origem (B4, `PRAXIS_ORIGIN_SECRET`) ligada, o host direto da VPS responde `403 origin_locked`.
- Token de autenticação: o mesmo valor de `PRAXIS_ASAAS_WEBHOOK_TOKEN` (o Asaas mostra só na criação).
- Envio sequencial, versão da API 3.
- Eventos a marcar: `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `PAYMENT_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED`, `PAYMENT_CHARGEBACK_DISPUTE`, `PAYMENT_AWAITING_CHARGEBACK_REVERSAL`, `SUBSCRIPTION_DELETED`, `SUBSCRIPTION_INACTIVATED`. Outros eventos não fazem mal: ficam registrados como `ignored`. Só `REFUNDED` e `CHARGEBACK_REQUESTED` desfazem o período; disputa em aberto ou ganha pela loja não mexe na conta. Se a assinatura segue ativa depois do estorno, o próximo pagamento confirmado devolve o plano.

O webhook nunca confia no corpo: ele só usa os ids e rebusca o pagamento e a assinatura no Asaas. O plano só muda pelo estado rebuscado.

## Conferir a fila

- **Fila do Asaas:** na área de webhooks do painel, confira se o webhook está ativo e se a fila não está interrompida (pela API, `GET /webhooks` mostra `enabled` e `interrupted`). A Praxis responde `200` mesmo quando a rebusca falha, para a fila nunca parar; o evento fica `failed` e a própria Praxis tenta de novo.
- **Eventos que falharam:** a limpeza de 10 em 10 minutos (`runPortaCleanup`) reprocessa os `failed` com intervalo crescente (1, 2, 4, 8 minutos… até 6 h). Depois de 5 falhas seguidas o log do serviço mostra `[billing] ALERTA: evento … falhou 5 vezes`.
- **Conciliação (Midas):** `GET /api/billing/reconciliation?from=AAAA-MM-DD&to=AAAA-MM-DD` com a `FORJA_API_KEY` (ou sessão do titular) lista os eventos com `account_ref` (hash curto da conta, sem nome nem id) e os totais confirmados e estornados, sem repetir pagamento. Compare com o extrato do painel.
- **Conta apagada:** a assinatura e o cliente vão para `praxis_pending_billing_cancels`; a exclusão pede o cancelamento na hora e a limpeza repete até o Asaas responder 200 ou 404 (alerta no log depois de 5 falhas). Um pagamento confirmado de assinatura dessa fila vira evento `failed` com reason `deleted_account` e alerta `reembolso manual` no log: estorne pelo painel.

## Roteiro de teste no sandbox (com chave de sandbox)

1. Criar a conta de sandbox no Asaas e gerar a chave (`$aact_hmlg_…`). Cadastrar o webhook acima apontando para o ambiente de teste, com um token novo.
2. No ambiente de teste: `PRAXIS_BILLING=1`, `PRAXIS_ASAAS_ENV=sandbox`, a chave e o token. Deixar `PRAXIS_PLAN_ENFORCEMENT` desligado no primeiro passo.
3. Com uma conta convidada de teste: Configurações › Assinatura › Assinar Pro, CPF de teste, Pix. Conferir: QR Code e copia e cola aparecem; a conta segue Free (aguardando pagamento); um segundo clique em assinar devolve a mesma cobrança sem duplicar.
4. No painel do sandbox, confirmar o pagamento da fatura. Conferir: o evento chega (`GET /api/billing/reconciliation`), a conta vira Pro, `paid_until` = vencimento + 1 mês e o recibo aparece em **Pagamentos e recibos**.
5. Trocar para Business: a conta segue Pro até o pagamento da diferença; confirmar no painel; vira Business. Estornar esse pagamento pelo painel: volta para Pro com a data de antes.
6. Testar anual à vista (cobrança única sem parcelamento) e confirmar liberação de 12 meses.
7. Cancelar pela tela: segue liberado até `paid_until`, depois Free em modo só leitura sem carência.
8. Ligar `PRAXIS_PLAN_ENFORCEMENT=1` e conferir: a conta Free vê o cartão "Disponível no Pro/Business" (ou "Só leitura" nos dados anteriores); a conta principal, contas Founders e os agentes continuam abrindo tudo.
9. Apagar a conta de teste com assinatura ativa: a assinatura e o cliente somem do painel.
10. Limpeza: desligar as chaves do ambiente de teste.

## Desligar

Tirar `PRAXIS_BILLING` (ou qualquer uma das duas chaves do Asaas) e reiniciar: compras e webhook voltam a `503`, nada sai para o Asaas, os planos já pagos continuam valendo até `paid_until` pelas colunas da conta. Tirar `PRAXIS_PLAN_ENFORCEMENT` devolve o acesso de hoje a todo mundo na hora (sem migração).
