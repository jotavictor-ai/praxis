# Praxis · Launch Foundation · Fases 2 e 3 · FROZEN

Versão 1 · 15/12/2026 · A.N.A. Base: `main 06daedb` (Fase 1 + promoção 1.9 no ar).
Fase 2 = Primeiro minuto (telas + preferências da conta). Fase 3 = Planos e cobrança (API + tela de assinatura).
Este contrato prevalece sobre qualquer outra instrução de executor. Mudou algo? Só a A.N.A. muda, com nova versão.

## 1. Princípios invioláveis

1. **Nada tranca a conta do João.** A conta `legacy_owner = 1` tem plano `interno` e todos os direitos, sempre, com ou sem cobrança ligada, com ou sem trava de plano ligada. A `FORJA_API_KEY` opera a conta legada e herda isso. Teste vermelho se o titular ou a chave receberem 402.
2. **Desligado por padrão.** Sem `PRAXIS_PLAN_ENFORCEMENT=1` o servidor NÃO barra nada por plano: toda conta continua com o acesso de hoje e `access.enforced = false`. Sem `PRAXIS_BILLING=1` + chave + token do webhook, as rotas que falam com o Asaas respondem 503 `billing_disabled`. Produção desta noite sobe com as duas desligadas.
3. **O plano só muda pelo servidor**, a partir do estado lido na API do Asaas (rebusca do pagamento/assinatura pelo id). O retorno do navegador, a query string, o corpo do webhook e qualquer campo vindo do cliente nunca liberam plano.
4. **Sem rede nos testes.** O cliente Asaas recebe `fetch` injetável; todo teste usa servidor falso em memória. Nenhum teste chama `asaas.com`.
5. **Dado pessoal mínimo.** CPF/CNPJ do comprador vai direto para o Asaas e não é gravado no banco nem em log. Eventos de cobrança guardam ids, tipo, valor em centavos, datas e status; nunca nome, e-mail, CPF, cartão.
6. **Aditivo e idempotente.** Migrações só acrescentam (ALTER ADD COLUMN, CREATE TABLE IF NOT EXISTS), rodam duas vezes sem erro, e o código antigo segue funcionando com o banco novo.
7. **Sem termo técnico na interface** (MCP, API, token, endpoint, webhook, preset, Firebase, Asaas, JSON, entitlement, 402).

## 2. Banco de controle (`praxis.db`)

### 2.1 `praxis_users` · colunas novas

| coluna | tipo | padrão | uso |
|---|---|---|---|
| `plan` | TEXT | NULL | `free`, `pro`, `business`, `interno`, `demo`. NULL = resolver: legado → `interno`; demo → `demo`; resto → `free` |
| `plan_status` | TEXT | NULL | `active`, `trialing`, `past_due`, `canceled`. NULL = `active` |
| `billing_cycle` | TEXT | NULL | `monthly`, `yearly` |
| `trial_ends_at` | TEXT ISO | NULL | |
| `paid_until` | TEXT ISO | NULL | fim do período pago |
| `overdue_since` | TEXT ISO | NULL | primeiro vencimento em aberto |
| `price_cents` | INTEGER | NULL | preço travado da conta (Founders na Fase 6) |
| `asaas_customer_id` | TEXT | NULL | |
| `asaas_subscription_id` | TEXT | NULL | |
| `pending_plan` | TEXT | NULL | troca agendada (downgrade no fim do período ou upgrade esperando pagamento) |
| `pending_plan_cycle` | TEXT | NULL | |
| `had_paid_plan` | INTEGER | 0 | 1 depois do primeiro pagamento confirmado (decide o "só leitura") |
| `plan_changed_at` | TEXT ISO | NULL | |
| `onboarding_modules_json` | TEXT | NULL | mapa de módulos escolhido no onboarding (Fase 2) |
| `onboarding_ai_mode` | TEXT | NULL | `own`, `praxia`, `manual` |
| `onboarding_goals_json` | TEXT | NULL | lista de objetivos marcados (ids da seção 7.2) |

Migração: na subida, conta `legacy_owner = 1` recebe `plan = 'interno'` se `plan` for NULL. Nenhuma outra conta é alterada.

### 2.2 `praxis_billing_events` (nova)

```
event_id TEXT PRIMARY KEY          -- id do evento do Asaas (body.id); reivindicado antes de processar
provider TEXT NOT NULL DEFAULT 'asaas'
event_type TEXT NOT NULL
payment_id TEXT, subscription_id TEXT, customer_id TEXT
user_id TEXT                        -- conta resolvida, NULL se não achou
value_cents INTEGER                 -- do pagamento rebuscado
status TEXT NOT NULL                -- 'processing' | 'processed' | 'ignored' | 'failed'
reason TEXT                         -- curto, sem dado pessoal (ex.: 'payment_not_found', 'unknown_customer')
received_at TEXT NOT NULL, processed_at TEXT
```

Índices: `(user_id, received_at)`, `(payment_id)`. Entra em `CONTROL_ONLY_TABLES` (`api/lib/userDbs.js`), no `docs/migration/schema-manifest.json` (+ contagem em `api/contracts/schema-manifest.test.mjs`), na política de exportação (`api/lib/exportPolicy.js`: fora da exportação da conta; a conta exporta só o próprio resumo de plano) e em `docs/MODELO-DE-DADOS.md`.

### 2.3 Exclusão de conta (Fase 1)

A exclusão (`api/lib/accountDeletion.js` ou equivalente) passa a: cancelar a assinatura no Asaas quando cobrança ligada e houver `asaas_subscription_id` (falha de rede não impede a exclusão; registra `reason`), e anonimizar `praxis_billing_events.user_id` da conta (vira NULL). Recibo continua sem dado pessoal.

## 3. Chaves de ambiente (só `process.env`; funcionam com `PRAXIS_ENV_ONLY=1`)

| chave | padrão | efeito |
|---|---|---|
| `PRAXIS_PLAN_ENFORCEMENT` | ausente = 0 | 1 liga os portões de plano (seção 5) |
| `PRAXIS_BILLING` | ausente = 0 | 1 liga checkout, troca, cancelamento e webhook |
| `PRAXIS_ASAAS_ENV` | `sandbox` | `sandbox` → `https://api-sandbox.asaas.com/v3`; `production` → `https://api.asaas.com/v3` |
| `PRAXIS_ASAAS_API_KEY` | ausente | cabeçalho `access_token`; ausente = cobrança desligada |
| `PRAXIS_ASAAS_WEBHOOK_TOKEN` | ausente | comparado em tempo constante ao cabeçalho `asaas-access-token`; ausente = webhook 503 |
| `PRAXIS_BILLING_GRACE_DAYS` | 7 | carência depois do vencimento antes de cair para Free |
| `PRAXIS_PRICES_CONFIRMED` | ausente = 0 | 1 faz `GET /api/billing/plans` devolver `prices_visible: true` |

`billingEnabled = PRAXIS_BILLING=1 && API_KEY && WEBHOOK_TOKEN`. Nenhuma chave é impressa em log.

## 4. Catálogo de planos e direitos (`api/lib/plans.js`, função pura, sem I/O)

Direitos (ids estáveis): `core`, `praxia_basic`, `praxia_plus`, `voice`, `mcp`, `finance_full`, `reviews_smart`, `crm`, `content`, `business`, `governance`.

| plano | direitos | praxIA/dia | preço (hipótese PRD, `confirmed: false`) |
|---|---|---|---|
| `free` | core, praxia_basic | 10 | 0 |
| `pro` | free + praxia_plus, voice, mcp, finance_full, reviews_smart | 60 | mensal 2990 · anual 29900 |
| `business` | pro + crm, content, business, governance | 150 | mensal 4990 · anual 49900 |
| `interno` | todos | sem teto do plano (vale a cota de env de hoje) | — |
| `demo` | todos (a demo já é desarmada por outras travas) | a de hoje | — |

Exporte `PLAN_CATALOG`, `ENTITLEMENTS`, `planEntitlements(plan)`, `planRank(plan)` (free < pro < business), `priceFor(plan, cycle)`. O front recebe o catálogo pela API (seção 6.1); não copia preço.

### 4.1 `resolveAccess(account, { now, enforcement })` (`api/lib/entitlements.js`, pura)

Entrada: linha de `praxis_users` (colunas da 2.1). Saída:

```
{ plan, effective_plan, status, enforced, entitlements: [...], read_only: [...], paid_until, trial_ends_at,
  overdue_since, grace_ends_at, pending_plan, cancel_at_period_end, reason }
```

Regras, nesta ordem:
1. `legacy_owner` → plan `interno`, todos os direitos, `read_only: []`, `enforced` igual ao flag (mas nada barra). Nunca muda por cobrança.
2. `is_demo` → plan `demo`, todos os direitos.
3. `enforcement = false` → `entitlements` = todos os direitos (o acesso de hoje), `enforced: false`; os demais campos descrevem o plano gravado normalmente.
4. `status = trialing` e `now < trial_ends_at` → direitos do `plan`.
5. Plano pago (`pro`/`business`) com `paid_until` no futuro → direitos do plano (vale também para `canceled`: cancelar mantém até o fim do período).
6. Plano pago com `paid_until` vencido: se `now < paid_until + GRACE_DAYS` → direitos do plano, `status: past_due`, `grace_ends_at` preenchido. Passou da carência → `effective_plan = free`, e `read_only` = direitos do plano pago que a conta perdeu (só se `had_paid_plan = 1`).
7. `pending_plan` de downgrade com `now >= paid_until` → efetivo = `pending_plan`.
8. Resto → `free`.

Relógio sempre injetado; teste com relógio congelado em cada borda (um segundo antes e depois de `paid_until`, de `paid_until + carência`, de `trial_ends_at`).

## 5. Portão de plano no servidor (`api/lib/planGate.js`)

Middleware montado em `api/server.js` logo depois de `createApiAuthMiddleware` (antes das rotas de domínio). Lê a conta da sessão/escopo atual, calcula `resolveAccess` e decide pelo mapa abaixo. Com `enforced = false` passa tudo (sem nem consultar o mapa além do necessário).

| prefixo de rota | direito |
|---|---|
| `/api/crm` | `crm` |
| `/api/content` | `content` |
| `/api/business` (inclui `/api/business/money`), `/api/infra` | `business` |
| `/api/ops/governance`, `/api/ops/agent-board` | `governance` |
| `/api/captures` (só o POST de áudio; `/api/captures/text` e as leituras ficam livres), `/api/transcribe`, `/api/parse-voice` | `voice` |
| `/api/finance/ingest` | `finance_full` |
| `/api/insights/weekly`, `/api/insights/avoidance` | `reviews_smart` |
| `/api/oauth/authorize` (consentimento de conta que não é titular), `/api/mcp` para portador de token de conta não titular | `mcp` |

Resposta sem direito: **402** `{ error: "Este recurso faz parte do plano <Nome>.", code: "plan_required", entitlement, required_plan }`. Conta com o direito em `read_only`: GET/HEAD passam; outros métodos 402 com `read_only: true`. A `praxIA` não é barrada pelo portão: a cota diária por plano (coluna praxIA/dia) entra no `modelRequestBudget` (M2) só quando `enforced`; sem enforcement vale a cota de env de hoje.

Testes exigidos: matriz plano × rota (cada linha da tabela, para free/pro/business/interno/demo/chave dos agentes) com enforcement ligado; a mesma matriz com enforcement desligado = nenhum 402; **teste de mutação**: tirar uma linha do mapa faz a matriz falhar (teste que confere o mapa contra uma lista fixa no próprio teste).

## 6. Rotas de cobrança (corpo JSON; erros `{ error, code }`; `Cache-Control: private, no-store`)

Todas exigem sessão web, exceto o webhook (público, entra em `PUBLIC_API_PATHS`) e a conciliação (titular: sessão do titular ou chave dos agentes). Conta demo: 403 `demo_account`. Conta legada nas rotas de compra: 409 `internal_plan` ("A conta principal não usa assinatura.").

### 6.1 `GET /api/billing/plans`
`{ plans: [{ id, name, tagline, entitlements, highlights: [string], prices: { monthly_cents, yearly_cents } | null }], prices_visible, billing_enabled }`. `prices` é null quando `prices_visible` é false.

### 6.2 `GET /api/billing/subscription`
`{ access: <resolveAccess>, billing_enabled, cycle, next_due_date, invoice_url, can_cancel, can_change }`. `next_due_date`/`invoice_url` vêm do último pagamento conhecido em `praxis_billing_events` ou de leitura no Asaas quando ligado (falha de rede → campos null, sem 500).

### 6.3 `POST /api/billing/checkout`  `{ plan: 'pro'|'business', cycle: 'monthly'|'yearly', billing_type: 'PIX'|'BOLETO'|'CREDIT_CARD'|'UNDEFINED', cpf_cnpj }`
- Sem cobrança ligada → 503 `billing_disabled`. Plano/ciclo inválido → 400 `invalid_plan`. CPF/CNPJ inválido (dígitos verificadores) → 400 `invalid_document`. Já tem assinatura ativa → 409 `already_subscribed` (use a troca).
- Cria o cliente no Asaas na primeira vez (`name` = display_name, `cpfCnpj`, `externalReference` = id da conta) e grava `asaas_customer_id` **na hora**; nova tentativa reaproveita. Cria a assinatura (`cycle` MONTHLY ou YEARLY, `value` = `price_cents` travado da conta ou `priceFor`, `nextDueDate` = hoje em Fortaleza, `externalReference` = id da conta) e grava `asaas_subscription_id` e `pending_plan`/`pending_plan_cycle` na hora. Não muda `plan`.
- Resposta `{ invoice_url, subscription_status: 'awaiting_payment' }` (link da primeira cobrança, lido do Asaas).
- Limite: 5 checkouts por conta por hora (memória).

### 6.4 `POST /api/billing/change`  `{ plan, cycle }`
- Upgrade (rank maior ou anual no lugar de mensal): atualiza a assinatura no Asaas (`value`, `cycle`, `updatePendingPayments: true`), grava `pending_plan`; o plano novo só vale quando o webhook confirmar pagamento com valor ≥ preço do plano novo.
- Downgrade: grava `pending_plan` para valer em `paid_until`; atualiza o valor no Asaas para a próxima cobrança.
- Para `free`: igual ao cancelamento.
- Resposta: `{ access, scheduled: 'now_after_payment' | 'at_period_end' }`.

### 6.5 `POST /api/billing/cancel`
Cancela a assinatura no Asaas (DELETE), grava `plan_status = 'canceled'`, mantém `paid_until`. Resposta `{ access }` com `cancel_at_period_end: true`. Sem assinatura → 409 `no_subscription`.

### 6.6 `POST /api/billing/webhook/asaas` (público)
1. Sem `billingEnabled` → 503 `billing_disabled`.
2. Cabeçalho `asaas-access-token` comparado em tempo constante (`crypto.timingSafeEqual` sobre hashes de tamanho fixo); errado ou ausente → 401 `invalid_token`.
3. Corpo sem `id` ou sem `event` → 400. Limite de corpo 64 KB.
4. Reivindica `event_id` com INSERT; já existe com `processed`/`ignored` → 200 `{ duplicate: true }`; existe com `processing` há menos de 5 min → 409; `failed` → reprocessa.
5. Rebusca no Asaas: `payment` (eventos `PAYMENT_*`) ou `subscription` (eventos `SUBSCRIPTION_*`) pelo id do corpo. 404 no Asaas → `ignored` + 200. Erro de rede/5xx → `failed` + **500** (o Asaas repete). Usa SÓ os campos rebuscados (status, value, dueDate, subscription, customer, externalReference); nada do corpo além dos ids.
6. Resolve a conta por `asaas_subscription_id`, depois `asaas_customer_id`; `externalReference` só confirma (divergência → `ignored`, reason `reference_mismatch`). Não achou → `ignored`.
7. Efeitos (pelo status rebuscado):
   - pagamento `CONFIRMED`/`RECEIVED`/`RECEIVED_IN_CASH`: `paid_until = max(paid_until, fimDoPeríodo)`, onde fimDoPeríodo = `dueDate` + 1 mês (MONTHLY) ou + 1 ano (YEARLY); `plan_status = 'active'`, `overdue_since = NULL`, `had_paid_plan = 1`; se `pending_plan` e valor ≥ preço do pendente → `plan = pending_plan`, limpa o pendente.
   - pagamento `OVERDUE`: `overdue_since = COALESCE(overdue_since, dueDate)`, `plan_status = 'past_due'`.
   - pagamento `REFUNDED`/`CHARGEBACK_*`/`REFUND_REQUESTED` concluído: recua `paid_until` para o `dueDate` daquele pagamento se ele for o que estendeu o período (guarde em `praxis_billing_events` qual pagamento estendeu); nunca para antes de agora se outro pagamento cobre.
   - assinatura `DELETED`/inativa: `plan_status = 'canceled'` (mantém `paid_until`).
   - Qualquer outro: `ignored`.
8. Tudo da conta numa transação; marca `processed`.

### 6.7 `GET /api/billing/reconciliation?from=YYYY-MM-DD&to=YYYY-MM-DD` (titular)
`{ events: [{ event_id, event_type, payment_id, subscription_id, account_ref, value_cents, status, received_at }], totals: { confirmed_cents, refunded_cents, count } }`. `account_ref` = hash curto do id da conta (não o id nem nome). Convidado → 403 `owner_only`. Para o Midas conferir contra o painel.

### 6.8 `GET /api/auth/me` · campo novo
`user.access` = `resolveAccess` resumido `{ plan, effective_plan, status, enforced, entitlements, read_only }` e `user.onboarding.preferences` = `{ modules: {...} | null, ai_mode, goals: [...] }`.

## 7. Fase 2 · Primeiro minuto

### 7.1 API: preferências do onboarding
`POST /api/auth/onboarding` ganha a ação `save_preferences` com `{ modules: { <id>: boolean }, ai_mode, goals: [ids] }`:
- ids de módulo validados contra a lista do catálogo (seção 7.3), core sempre true, desconhecido ignorado; `ai_mode` em `own|praxia|manual`; `goals` só ids da 7.2, no máximo 8. Inválido → 400 `invalid_preferences`.
- Vale para conta `pending` e `done` (a pessoa pode refazer em Configurações). Legado e demo → 409 `not_applicable` (como hoje).
- Grava nas colunas da 2.1. `GET /api/auth/me` devolve em `user.onboarding.preferences`.
- O front usa `preferences.modules` como fonte do menu quando existir (servidor vence o localStorage, e o localStorage passa a ser só cache).

### 7.2 Objetivos (etapa 2) → módulos

| goal id | texto na tela | liga |
|---|---|---|
| `rotina` | Rotina e hábitos | habitos-tarefas, foco |
| `tarefas` | Tarefas do dia a dia | habitos-tarefas |
| `estudos` | Estudos | foco, metas, revisao |
| `metas` | Metas e projetos pessoais | metas, revisao |
| `dinheiro` | Meu dinheiro | financas, compras |
| `ideias` | Ideias e anotações | ideias |
| `trabalho` | Trabalho e clientes | negocios, crm |
| `conteudo` | Criar conteúdo | conteudo, ideias |

Hoje, Hábitos e tarefas, Configurações, Histórico e praxIA ficam sempre. Frentes e Jota Fit nunca entram por onboarding. Mapa como função pura em `src/lib/onboardingGoals.js` com teste.

### 7.3 As 5 etapas (só conta `pending`; `src/components/onboarding/`)

1. **Boas-vindas da praxIA**: avatar da praxIA com movimento de entrada, nome da pessoa, uma frase do que vem ("Em dois minutos sua Praxis fica com a sua cara."), botão Começar. Pular disponível discreto.
2. **O que você quer organizar**: cartões de múltipla escolha da 7.2 com ícone, toque grande (44 px+), estado marcado animado. Com plano barrando (`access.enforced` e direito ausente), o cartão mostra selo "no Pro" / "no Business" e continua marcável (o módulo aparece com aviso, não some). Sem marcar nada → padrão `rotina`.
3. **Como quer usar IA**: três cartões: "Com a minha IA" (ChatGPT, Claude ou outra que você já usa; explica em uma linha que a ligação fica em Configurações › Conexões), "Com a praxIA" (a IA que já vem dentro), "Sem IA, eu mesmo organizo". Grava `ai_mode`. Nenhuma promessa de conexão pronta.
4. **Primeira conquista**: campo "O que você quer fazer hoje?" com exemplo; o separador de reserva sem IA (`src/lib/onboarding.js`, `splitFallbackTasks`) vira 1 a 3 tarefas (ou hábito, se a pessoa marcar "todo dia"); a pessoa toca no check de uma delas ali mesmo → conclui pela API real (`useTaskStatus` ou o mesmo caminho) → XP aparece com animação e confete leve (import dinâmico, respeita `prefers-reduced-motion`). Sem IA nesta etapa (rápido e sem custo).
5. **Praxis pronta**: resumo do que ficou ligado (módulos), o modo de IA, a tarefa de hoje, botão "Abrir minha Praxis". Ao entrar: `save_preferences` + `complete`, aplica o mapa no menu, abre o Hoje.

Regras: progresso de 1 a 5 visível; voltar funciona; recarregar a página no meio volta para a etapa certa (estado em sessionStorage da conta); foco gerenciado entre etapas (já existe armadilha de foco no `OnboardingGate`); 360, 390 e 1440 sem rolagem lateral; motion com `framer-motion` e `motionTransition` existentes; cores do tema (obsidian, dourado, roxo `--ai` só para praxIA). Meta: roteiro de pessoa comum em até 2 minutos (spec cronometrado com ritmo humano simulado: espera de 1,5 s por leitura de etapa).

### 7.4 Menu enxuto
Menu (Sidebar, MobileBottomNav, drawer) = módulos ligados (preferências do servidor, senão localStorage, senão padrão) ∩ (direitos quando `access.enforced`). Módulo ligado sem direito aparece com selo do plano e leva à tela de Assinatura; nunca 402 cru na cara da pessoa. Rotas diretas continuam abrindo (agentes e links salvos); com 402 a tela mostra o cartão "Disponível no <Plano>" com botão "Ver planos". Conta legada: menu idêntico ao de hoje (teste).

### 7.5 Atrito
- Varredura de termo técnico: teste que percorre o texto visível das telas novas e de Login, Configurações, Onboarding e Assinatura e falha se achar: MCP, API, token, endpoint, webhook, preset, Firebase, Asaas, JSON, OAuth, 402, entitlement (case-insensitive, palavra inteira). Exceção documentada só para nome próprio de produto de terceiro (ChatGPT, Claude, Gemini, Google).
- Mensagens de erro de cobrança e de plano em `src/lib/apiFailure.js` (402 `plan_required` vira texto humano com o nome do plano).

## 8. Fase 3 · Tela de assinatura (Configurações › Assinatura)

Componente novo `src/components/settings/SubscriptionCard.jsx` (+ uma linha em `Settings.jsx`), e página/rota `/assinatura` reaproveitando o mesmo componente em tela cheia (deep link do selo de plano). Estados, todos com spec:

| estado | o que a pessoa vê |
|---|---|
| titular (`interno`) | "Conta principal · tudo liberado", sem botões de compra |
| `billing_enabled: false` (beta) | plano atual, "Os planos pagos abrem em breve. No beta sua conta segue com tudo liberado.", comparação dos planos sem preço (ou com preço se `prices_visible`), nenhum botão de pagar |
| free com cobrança | comparação, escolha mensal/anual, botão "Assinar Pro"/"Assinar Business" → passo com CPF/CNPJ (máscara, validação local) e forma de pagamento → `checkout` → abre `invoice_url` em nova aba (link, não form: CSP `form-action 'self'`) e mostra "Assim que o pagamento cair, seu plano liga sozinho" |
| aguardando pagamento | selo "Aguardando pagamento", link da fatura, "já paguei" só recarrega o estado (não libera nada) |
| ativo | plano, ciclo, próxima cobrança (data Fortaleza), link da fatura, Trocar plano, Cancelar (confirmação em 2 passos dizendo até quando segue liberado) |
| `past_due` em carência | aviso âmbar com data do fim da carência e link da fatura |
| caiu para Free (`read_only`) | aviso: "Seus dados de <módulos> estão guardados e visíveis; para editar de novo, reative o <Plano>." |
| cancelado com período | "Cancelado · liberado até <data>", botão Reativar (= checkout) |

Visual "brilhar os olhos": cartões de plano com o recomendado em destaque dourado, transição suave entre mensal e anual (valor anima), estados com ícone e cor coerentes, skeleton na carga (`buildSectionRead`), 360/390/1440 sem rolagem lateral.

## 9. Testes e provas exigidos

API (`api/*.test.mjs`, `/usr/bin/node --test`, emulador para paridade quando tocar `api/storage`; estas tabelas são só de controle, SQLite):
- `api/plans.entitlements.test.mjs`: todas as regras da 4.1 com relógio congelado nas bordas.
- `api/planGate.test.mjs`: matriz da seção 5 com enforcement ligado e desligado; titular e chave dos agentes nunca 402; mutação do mapa.
- `api/billing.webhook.test.mjs` com Asaas falso: token errado/ausente (401), sem token configurado (503), duplicado (200 duplicate), dois webhooks simultâneos do mesmo evento (só um processa), fora de ordem (OVERDUE chegando depois do RECEIVED do mesmo pagamento não rebaixa, porque o status rebuscado é RECEIVED), forjado (corpo diz RECEIVED, Asaas diz PENDING → nada muda), pagamento inexistente (200 ignored), erro de rede (500 e evento `failed`, reenvio processa), estorno recua, assinatura apagada cancela, divergência de `externalReference` ignorada, corpo > 64 KB recusado.
- `api/billing.routes.test.mjs`: checkout grava cliente e assinatura na hora e reaproveita na nova tentativa (Asaas falso conta chamadas), CPF inválido, já assinante, cancelamento, upgrade só vale depois do pagamento, downgrade no fim do período, billing desligado = 503 em tudo que fala com Asaas, demo 403, legado 409, conciliação só titular e sem dado pessoal.
- `api/onboarding.preferences.test.mjs`: validação, gravação, leitura no `me`, legado 409.
- Regressão: senha do João entra, `FORJA_API_KEY` lê `/api/tasks`, `/api/crm/summary`, `/api/business/...` com 200, com enforcement LIGADO.
- Exclusão de conta com assinatura (Asaas falso recebe o DELETE; rede falhando não impede).

Telas (Playwright, pilha local, stubs em `e2e/f23-stubs.js` seguindo as formas das seções 6 e 7 ao pé da letra):
- `e2e/onboarding5.spec.js`: as 5 etapas, voltar, recarregar no meio, combinações de objetivos → menu certo, modo de IA gravado, primeira conquista conclui tarefa e mostra XP, cronometrado ≤ 2 min, 360/390/1440 sem rolagem lateral.
- `e2e/assinatura.spec.js`: cada estado da tabela da seção 8, pedidos enviados (corpo), nenhum botão de pagar no beta.
- `e2e/menu-plano.spec.js`: menu = escolha ∩ direito com enforcement; sem enforcement = escolha; legado = menu de hoje; rota direta com 402 mostra o cartão de plano.
- `e2e/termos-tecnicos.spec.js`: varredura da 7.5.
- Regra pura do front: `src/lib/onboardingGoals.test.mjs`, `src/lib/planAccess.test.mjs` (interseção menu × direito).

## 10. Donos de arquivo

| frente | executor | pode editar |
|---|---|---|
| API (F3 + 7.1) | Claude Opus | `api/**` (exceto node_modules), `docs/MODELO-DE-DADOS.md`, `docs/ACESSO.md`, `docs/migration/schema-manifest.json`, `docs/launch-foundation/BILLING.md` (novo: como ligar, chaves, webhook no painel do Asaas, roteiro de sandbox para o João) |
| Telas (F2 + 8) | Gemini (agy) | `src/**`, `e2e/onboarding5.spec.js`, `e2e/assinatura.spec.js`, `e2e/menu-plano.spec.js`, `e2e/termos-tecnicos.spec.js`, `e2e/f23-stubs.js`, specs existentes de telas tocadas (só para seguir o contrato novo, nunca afrouxar), `public/` se precisar de ilustração |
| Junção | A.N.A. | `package.json` (cadeia `test:e2e:local`), `src/data/changelog.js`, `docs/` gerados (`scripts/docs-gen.mjs`), `vercel.json` se precisar |

Ninguém mais toca `api/` além da frente API; ninguém mais toca `src/` além da frente telas.

## 11. Fora destas fases

Chave real ou de sandbox do Asaas, conta Asaas, cobrança real, parcelamento 12x do anual (decisão pendente do João: só com preço maior), Founders (Fase 6), preço confirmado, nota fiscal, roteador da praxIA e franquia em tela (Fase 5; aqui só os números do catálogo e o gancho no `modelRequestBudget`), Landing (Fase 4), virada de banco.
