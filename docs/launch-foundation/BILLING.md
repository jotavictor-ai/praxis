# Cobrança e planos (Fases 2 e 3)

Como ligar, testar e desligar a cobrança da Praxis pelo Asaas. Contrato: `docs/launch-foundation/FASE23-FROZEN.md` (a seção 12, revisão do Argos, vale sobre as anteriores).

## Princípio

Sem as chaves abaixo, nada muda em produção: nenhum portão barra, as compras respondem `503 billing_disabled`, o webhook responde `503` e nada sai para o Asaas. A conta principal (titular) e a `FORJA_API_KEY` dos agentes nunca recebem `402`, com ou sem cobrança.

## Chaves (só no ambiente do serviço; nunca no git, nunca em log)

| chave | para quê |
|---|---|
| `PRAXIS_BILLING=1` | liga checkout, troca, cancelamento, webhook, reprocesso e a fila de cancelamento de conta apagada |
| `PRAXIS_ASAAS_API_KEY` | chave da conta Asaas (sandbox começa com `$aact_hmlg_`, produção com `$aact_prod_`) |
| `PRAXIS_ASAAS_WEBHOOK_TOKEN` | o `authToken` do webhook (mais de 32 caracteres; nunca a própria chave da API) |
| `PRAXIS_ASAAS_ENV` | `sandbox` (padrão) ou `production` |
| `PRAXIS_PLAN_ENFORCEMENT=1` | liga os portões de plano (`402 plan_required`) e a cota diária da praxIA por plano; independe da cobrança |
| `PRAXIS_BILLING_GRACE_DAYS` | carência depois do vencimento (padrão 7) |
| `PRAXIS_PRICES_CONFIRMED=1` | mostra os preços em `GET /api/billing/plans` (hoje são hipótese do PRD) |

A cobrança só liga com as três primeiras juntas. Depois de mudar o ambiente, o serviço precisa ser reiniciado (passo do João, fora deste trabalho).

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

## Roteiro de teste no sandbox (o João faz, com a chave de sandbox dele)

1. Criar a conta de sandbox no Asaas e gerar a chave (`$aact_hmlg_…`). Cadastrar o webhook acima apontando para o ambiente de teste, com um token novo.
2. No ambiente de teste: `PRAXIS_BILLING=1`, `PRAXIS_ASAAS_ENV=sandbox`, a chave e o token. Deixar `PRAXIS_PLAN_ENFORCEMENT` desligado no primeiro passo.
3. Com uma conta convidada de teste: Configurações › Assinatura › Assinar Pro, CPF de teste, Pix. Conferir: a fatura abre; a conta segue Free (aguardando pagamento); um segundo clique em assinar responde "aguardando pagamento" com a mesma fatura.
4. No painel do sandbox, confirmar o pagamento da fatura. Conferir: o evento chega (`GET /api/billing/reconciliation`), a conta vira Pro, `paid_until` = vencimento + 1 mês.
5. Trocar para Business: a conta segue Pro até o pagamento da diferença; confirmar no painel; vira Business. Estornar esse pagamento pelo painel: volta para Pro com a data de antes.
6. Cancelar pela tela: segue liberado até `paid_until`, depois Free sem carência.
7. Ligar `PRAXIS_PLAN_ENFORCEMENT=1` e conferir: a conta Free vê o cartão "Disponível no Pro/Business" nas telas pagas; a conta principal e os agentes continuam abrindo tudo.
8. Apagar a conta de teste com assinatura ativa: a assinatura e o cliente somem do painel.
9. Limpeza: desligar as chaves do ambiente de teste.

## Desligar

Tirar `PRAXIS_BILLING` (ou qualquer uma das duas chaves do Asaas) e reiniciar: compras e webhook voltam a `503`, nada sai para o Asaas, os planos já pagos continuam valendo até `paid_until` pelas colunas da conta. Tirar `PRAXIS_PLAN_ENFORCEMENT` devolve o acesso de hoje a todo mundo na hora (sem migração).
