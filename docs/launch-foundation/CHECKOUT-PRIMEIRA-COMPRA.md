# Primeira compra real com estorno (passo a passo do João)

Guia direto para validar a cobrança real da Praxis no Asaas de manhã, fazendo **uma compra real de R$ 29,90 por Pix e estornando em seguida**, antes de abrir assinatura para clientes.

> Regra de ouro: **faça todo o teste em uma conta convidada comum de teste**, nunca na sua conta principal (a conta principal é sempre `Conta principal · tudo liberado` e nunca entra em cobrança).

---

## 0. Antes de começar (o que fica pronto antes da sua compra)

1. **A.N.A. configura o ambiente de produção** (fora do git, só no serviço da API) e reinicia a API:
   - `PRAXIS_BILLING=1`
   - `PRAXIS_ASAAS_ENV=production`
   - `PRAXIS_ASAAS_API_KEY=<chave de produção $aact_prod_...>`
   - `PRAXIS_ASAAS_WEBHOOK_TOKEN=<segredo aleatório com 32+ caracteres, diferente da chave da API>`
   - Deixar **`PRAXIS_PLAN_ENFORCEMENT` desligado** no início da manhã (assim ninguém do beta perde acesso enquanto você testa).
2. **Você (ou A.N.A. com você) confere o webhook no painel de produção do Asaas:**
   - **URL:** `https://onepraxis.app/api/billing/webhook/asaas` (sempre pelo domínio `onepraxis.app`, nunca pelo IP direto da VPS).
   - **Versão da API:** `3`
   - **Envio:** `Sequencial` (fila ligada, não interrompida)
   - **Token de autenticação:** exatamente o mesmo valor de `PRAXIS_ASAAS_WEBHOOK_TOKEN`.
   - **Eventos marcados:**
     - `PAYMENT_CONFIRMED`
     - `PAYMENT_RECEIVED`
     - `PAYMENT_OVERDUE`
     - `PAYMENT_REFUNDED`
     - `PAYMENT_CHARGEBACK_REQUESTED`
     - `PAYMENT_CHARGEBACK_DISPUTE`
     - `PAYMENT_AWAITING_CHARGEBACK_REVERSAL`
     - `SUBSCRIPTION_DELETED`
     - `SUBSCRIPTION_INACTIVATED`

---

## 1. Preparar uma conta comum de teste

1. Entre na sua conta principal da Praxis e abra **Configurações › Convites**.
2. Gere um convite comum (**não** marque "Convite Founders").
3. Em uma aba anônima, aceite o convite criando uma conta de teste (ex.: `teste.compra`) e conclua o onboarding.
4. Abra `/assinatura` nessa conta de teste.
5. Confira na tela:
   - Os 3 planos aparecem (**Free**, **Pro R$ 29,90/mês**, **Business R$ 49,90/mês**).
   - Ao tocar em **Anual**, aparece **R$ 299,00/ano, à vista** (`Economize R$ 59,80`) e **R$ 499,00/ano, à vista** (`Economize R$ 99,80`), sempre **pagamento único**, sem menção a 12x ou parcelamento.
   - Volte para **Mensal**.

---

## 2. Fazer a compra real (Pro mensal por Pix · R$ 29,90)

1. Toque em **Assinar Pro**.
2. Informe um CPF válido e escolha **Pix**.
3. Toque em **Gerar cobrança**.
4. Confira na tela de **Aguardando pagamento**:
   - O **QR Code** aparece limpo e legível.
   - O campo **Pix copia e cola** e o botão **Copiar código Pix** funcionam.
   - A conta continua no plano **Free** enquanto o pagamento não cai (tocar em **Já paguei** antes de pagar não libera o plano).
5. Pague os **R$ 29,90** via Pix no app do seu banco.

---

## 3. Conferir que o pagamento liberou tudo certo

Aguarde alguns segundos e toque em **Já paguei** (ou recarregue `/assinatura`):

1. **Na tela de Assinatura da conta de teste:**
   - Selo verde **Ativo**, **Plano atual: Pro**, **Ciclo: Mensal**, **Próxima cobrança** com data de hoje + 1 mês (`dd/MM/yyyy`).
   - Na seção **Pagamentos e recibos** logo abaixo, aparece o pagamento de **R$ 29,90**, **Pix**, selo **Pago**, e o botão **Ver recibo** abre o comprovante em nova aba.
2. **No painel de produção do Asaas:**
   - Cobrança aparece como recebida/confirmada.
   - Em **Integrações › Webhooks**, a entrega de `PAYMENT_RECEIVED` / `PAYMENT_CONFIRMED` mostra status `200` e a fila segue ativa.
3. **Na conciliação (pela sua conta principal ou pedindo à A.N.A.):**
   - Consultar `GET /api/billing/reconciliation?from=AAAA-MM-DD&to=AAAA-MM-DD` (com a data de hoje).
   - Conferir que o evento aparece como `processed` e `totals.confirmed_cents` bate com `2990`.

---

## 4. Fazer o estorno real e conferir a volta para o Free

1. No painel de produção do Asaas, abra a cobrança de R$ 29,90 recém-paga e faça o **estorno total** do Pix.
2. Aproveite e **cancele a assinatura de teste** (pelo botão **Cancelar assinatura** na tela ou no painel do Asaas) para não gerar cobrança no mês seguinte.
3. Aguarde alguns segundos e recarregue `/assinatura` na conta de teste:
   - A conta volta para o **Free** na hora, sem período de carência (estorno não dá carência).
   - Em **Pagamentos e recibos**, o status do lançamento aparece como **Estornado**.
4. Confira novamente `GET /api/billing/reconciliation`:
   - `totals.refunded_cents` mostra `2990` e `totals.confirmed_cents` volta para `0`.
5. Confira no app do seu banco que os R$ 29,90 voltaram.

---

## 5. (Opcional) Conferir Convite Founders antes de abrir

1. Na sua conta principal, em **Configurações › Convites**, clique em **Novo convite** e marque **Convite Founders**.
2. Aceite o link em outra conta de teste e abra `/assinatura`: deve aparecer **"Founders · tudo liberado"** sem nenhum botão de pagar.
3. Volte na sua conta principal em **Configurações › Convites › Contas Founders** e teste **Tirar selo** na conta de teste: ela volta para o Free com os dados guardados em só leitura.

---

## 6. Decisão de deixar ligado

Só deixe ligado depois que **todos** os itens dos passos 2, 3 e 4 estiverem verdes:

- **Deixar só a assinatura aberta (sem barrar quem já está no beta):** mantenha `PRAXIS_BILLING=1` e deixe `PRAXIS_PLAN_ENFORCEMENT` desligado até avisar os convidados do beta (e marcar quem você quiser como Founders).
- **Ligar a separação de planos (Free / Pro / Business):** peça à A.N.A. para ligar `PRAXIS_PLAN_ENFORCEMENT=1` e reiniciar a API. Contas que já estavam em uso não perdem nenhum dado: o que ficar fora do plano abre em modo só leitura.

---

## 7. Como voltar atrás na hora (rollback)

Se notar qualquer comportamento estranho, o desligamento é imediato e não apaga nada:

1. Peça à A.N.A. para remover `PRAXIS_BILLING` (ou colocar `PRAXIS_BILLING=0`) e, se tiver ligado, remover `PRAXIS_PLAN_ENFORCEMENT`, e reiniciar o serviço da API.
2. Efeito imediato:
   - Compras, trocas, cancelamentos e webhook voltam a responder `503` (nada sai para o Asaas).
   - A tela de Assinatura volta para o modo beta (`A assinatura abre em breve; no beta, quem tem convite usa tudo sem pagar`), sem nenhum botão de pagar.
   - Se `PRAXIS_PLAN_ENFORCEMENT` for desligado, todas as contas voltam imediatamente a ter todos os módulos abertos.
   - Nenhum dado salvo em Finanças, Negócios, CRM, Conteúdo ou histórico de cobrança é apagado; qualquer assinatura já paga continua registrada na conta até `paid_until`.
3. Se tiver sobrado alguma assinatura ativa no Asaas durante o teste, cancele-a diretamente no painel do Asaas.
