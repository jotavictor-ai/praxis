# Modelo de dados da Praxis

Conferido em 06/12/2026 na base `275f043`. Procure a tabela pelo que você precisa fazer. A coluna **Quem grava** leva ao código do fluxo. Cada grupo abre uma lista completa de colunas e tipos. O esquema, os índices, as chaves e o destino previsto no Firestore vêm do [manifesto de migração](migration/schema-manifest.json). As descrições de uso e os campos destacados ficam no [catálogo do gerador](modelo-tabelas.json).

## Dono e domínio

A sessão define a conta. O SQLite principal contém o usuário legado, seus dados e o controle de identidades. Os bancos de outras contas ficam em `data/users/<id>.db` sob a raiz de dados da API. No driver Firestore, os repositórios de produto trabalham abaixo de `users/{uid}`. O manifesto também descreve destinos de migração para identidades e acervo. [Bancos por dono](../api/lib/userDbs.js) · [Driver Firestore](../api/storage/firestore/driver.js) · [Arquitetura](ARQUITETURA.md)

**Acesso no código** identifica o repositório usado em `storage` ou na transação. As entradas “SQLite direto” e “Controle SQLite” indicam gravações feitas fora dessa fachada. As tabelas de treino e nutrição formam o acervo anterior à separação do Jota Fit. Alguns bancos podem não ter as tabelas legadas ou criadas sob demanda. [Registro de domínios](../api/storage/domains/index.js) · [Inicialização](../api/lib/dbInit.js) · [Leitura de bancos antigos](../api/storage/domains/dataExport.js)

- **Rotina e pessoal.** A conclusão de tarefa pode gerar XP e uma intenção na fila da agenda. A revisão semanal salva anotações em `weekly_reviews`. A comparação de períodos consulta dados já registrados nas áreas. [Serviço de tarefas](../api/services/routine/tasks.js) · [Revisão salva](../api/services/weeklyReviews.js) · [Resumo do período](../api/services/reviewSummary.js)
- **Finanças e Negócios.** Finanças pessoais têm contas, saldos, lançamentos e recibos. O dinheiro dos negócios usa centavos inteiros nos campos `*_cents`. O custo se liga ao negócio pelo rateio. [Serviços financeiros](../api/services/finance/) · [Regras de Negócios](MISSION-CONTROL-AGENTES.md)
- **CRM, Conteúdo e push.** `crm_accounts.biz_client_id` é o vínculo opcional com Negócios. No Conteúdo, o card guarda a revisão e o evento registra a mudança. No push, inscrição do aparelho, preferências do dono e recibos de entrega têm funções diferentes. [CRM](CRM.md) · [Conteúdo](CONTEUDO-AGENTES.md) · [Push](../api/services/push.js)

- **Planos e cobrança (Fases 2 e 3).** O plano mora em colunas de `praxis_users` (`plan`, `plan_status`, `billing_cycle`, `trial_ends_at`, `paid_until`, `overdue_since`, `price_cents`, `asaas_customer_id`, `asaas_subscription_id`, `pending_plan`, `pending_plan_cycle`, `had_paid_plan`, `plan_changed_at`) e as preferências do onboarding em `onboarding_modules_json`, `onboarding_ai_mode` e `onboarding_goals_json`. Os direitos saem de uma função pura das datas, nunca do último evento. `praxis_billing_events` é só de controle: fica fora do banco da conta e da exportação (a exportação leva só o resumo do plano), e na exclusão da conta o `user_id` vira NULL. Além das colunas do contrato, guarda `payment_status`, `due_date`, `extended_until` (qual pagamento estendeu o período, para o estorno) e `claimed_at`. Na subida, só o titular com plano nulo recebe `interno`. [Esquema](../api/lib/billing/schema.js) · [Planos](../api/lib/plans.js) · [Direitos](../api/lib/entitlements.js) · [Como ligar a cobrança](launch-foundation/BILLING.md)

Ao mudar o esquema, atualize o manifesto e a ficha da tabela. Rode `node scripts/docs-gen.mjs` e depois `npm run docs:check`. A checagem confere os campos destacados, o arquivo de quem grava, o registro dos repositórios e os testes de contrato do manifesto. [Gerador](../scripts/docs-gen.mjs) · [Contrato do manifesto](../api/contracts/schema-manifest.test.mjs)

## Tabelas do manifesto

<!-- docs-gen:inicio tabelas -->

O manifesto contém 104 tabelas e 1095 colunas. O registro de storage também oferece consultas sobre várias tabelas: `achievementFacts`, `dataExport`, `insightsRead`, `reviewFacts`, `supportRequests`.

### Rotina

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `achievements` | Catálogo de conquistas e data de desbloqueio na conta. | [Inicialização do catálogo e serviço de gamificação ao desbloquear.](../api/services/routine/gamification.js) | `id`, `name`, `xp_reward`, `unlocked_date` | `achievements` |
| `day_rollover_runs` | Execuções da virada do dia e quantidade de itens fechados. | [Rotina de virada do dia da API.](../api/services/routine/dayRollover.js) | `day`, `closed`, `first_run_at`, `last_change_at` | `dayRolloverRuns` |
| `focus_sessions` | Sessões de foco e duração associada à tarefa. | [Serviço de foco.](../api/services/routine/focusWellness.js) | `id`, `task_id`, `date`, `duration_seconds` | `focusSessions` |
| `gamification` | Saldo de XP e nível da conta. | [Inicialização do banco e serviço de XP ao recalcular o saldo.](../api/services/routine/xp.js) | `id`, `xp_total`, `level`, `updated_date` | `gamification` |
| `goal_link_repairs` | Memória de vínculos reparados após uma meta desaparecer. | [Reparo de vínculos na inicialização do SQLite.](../api/lib/goalLinks.js) | `item_type`, `item_id`, `missing_goal_id`, `repaired_at` | SQLite direto |
| `goals` | Metas pessoais com prazo, situação e progresso manual. | [Serviço de metas.](../api/services/routine/goals.js) | `id`, `title`, `deadline`, `status`, `manual_progress` | `goals` |
| `habit_logs` | Marca diária, quantidade ou motivo de pular um hábito. | [Serviço de registros de hábitos.](../api/services/routine/habits.js) | `habit_id`, `date`, `outcome`, `value`, `skip_reason` | `habitLogs` |
| `habits` | Cadastro de hábitos simples, compostos e seus passos. | [Serviço de hábitos.](../api/services/routine/habits.js) | `id`, `title`, `kind`, `parent_id`, `frequency`, `target_value`, `preferred_time` | `habits` |
| `rituals` | Metadados dos rituais legados convertidos em hábitos compostos. | [Migração de rituais e serviço de hábitos ao ajustar a lista antiga.](../api/services/routine/habits.js) | `id`, `name`, `habits_order`, `status` | `rituals` |
| `task_calendar_queue` | Intenções pendentes de sincronizar tarefas com a agenda. | [Serviço de tarefas e processador da fila da agenda.](../api/services/routine/calendarQueue.js) | `task_id`, `status`, `attempts`, `next_attempt_at` | `taskCalendarQueue` |
| `task_checklist_items` | Passos marcáveis dentro de uma tarefa. | [Serviço de tarefas ao editar o checklist.](../api/services/routine/tasks.js) | `id`, `task_id`, `title`, `done`, `sort_order` | `taskChecklistItems` |
| `tasks` | Execução do dia, ideias e ocorrências de tarefas recorrentes. | [Serviço de tarefas, também chamado por integrações como o lembrete de Conteúdo.](../api/services/routine/tasks.js) | `id`, `title`, `date`, `status`, `recurrence`, `goal_id`, `day_outcome` | `tasks` |
| `weekly_reviews` | Anotações da revisão semanal que a pessoa salvou. | [Serviço de revisões semanais.](../api/services/weeklyReviews.js) | `week_start`, `highlights`, `blockers`, `learnings`, `next_week_focus` | `weeklyReviews` |
| `wellness_checks` | Registro diário de sono, humor, produtividade e água. | [Serviço de bem-estar.](../api/services/routine/focusWellness.js) | `date`, `sleep_hours`, `mood`, `productivity`, `water_ml` | `wellnessChecks` |
| `xp_events` | Créditos e estornos de XP por origem. | [Serviço de XP ao premiar ou reverter um evento.](../api/services/routine/xp.js) | `source_type`, `source_id`, `amount`, `created_date`, `reversed_date` | `xpEvents` |
| `gamification_profile` | Preferências de perfil da gamificação por conta: conquistas destacadas e tema, moldura e capa equipados. | [Serviço de gamificação ao destacar conquistas ou equipar itens da coleção.](../api/lib/gamificationSchema.js) | `id`, `featured_achievements_json`, `equipped_theme`, `equipped_frame`, `equipped_cover`, `updated_date` | `gamificationProfile` |
| `coin_events` | Registro de moedas por conta (ganho por XP líquido, estorno e compras na loja); o saldo sempre sai da soma dos registros ativos. | [Serviços de XP e loja de gamificação dentro da mesma transação.](../api/services/routine/coins.js) | `id`, `kind`, `source_type`, `source_id`, `amount`, `created_date`, `reversed_date` | `coinEvents` |
| `shop_inventory` | Coleção de itens da loja comprados pela conta (temas, molduras e capas). | [Serviço de gamificação na compra idempotente de itens da loja.](../api/services/routine/gamification.js) | `id`, `item_id`, `category`, `price_paid`, `acquired_at` | `shopInventory` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `achievements` | `id TEXT`, `name TEXT`, `description TEXT`, `emoji TEXT`, `xp_reward INTEGER`, `unlocked_date TEXT` |
| `day_rollover_runs` | `day TEXT`, `closed INTEGER`, `first_run_at TEXT`, `last_change_at TEXT` |
| `focus_sessions` | `id TEXT`, `task_id TEXT`, `task_title TEXT`, `date TEXT`, `duration_seconds INTEGER`, `created_date TEXT` |
| `gamification` | `id TEXT`, `xp_total INTEGER`, `level INTEGER`, `updated_date TEXT` |
| `goal_link_repairs` | `item_type TEXT`, `item_id TEXT`, `missing_goal_id TEXT`, `repaired_at TEXT` |
| `goals` | `id TEXT`, `title TEXT`, `description TEXT`, `deadline TEXT`, `timeframe TEXT`, `category TEXT`, `status TEXT`, `manual_progress INTEGER`, `created_date TEXT` |
| `habit_logs` | `id TEXT`, `habit_id TEXT`, `date TEXT`, `completed INTEGER`, `created_date TEXT`, `value REAL`, `outcome TEXT`, `skip_reason TEXT`, `note TEXT` |
| `habits` | `id TEXT`, `title TEXT`, `description TEXT`, `frequency TEXT`, `status TEXT`, `created_date TEXT`, `category TEXT`, `streak_target INTEGER`, `goal_id TEXT`, `source TEXT`, `sort_order INTEGER`, `recurrence_days TEXT`, `target_value REAL`, `unit TEXT`, `preferred_time TEXT`, `kind TEXT`, `parent_id TEXT`, `position_in_parent INTEGER`, `emoji TEXT`, `tracking_mode TEXT`, `since_date TEXT`, `quick_increment REAL` |
| `rituals` | `id TEXT`, `name TEXT`, `emoji TEXT`, `time_of_day TEXT`, `habits_order TEXT`, `status TEXT`, `created_date TEXT` |
| `task_calendar_queue` | `task_id TEXT`, `snapshot TEXT`, `status TEXT`, `attempts INTEGER`, `last_error TEXT`, `next_attempt_at TEXT`, `created_date TEXT`, `updated_date TEXT` |
| `task_checklist_items` | `id TEXT`, `task_id TEXT`, `title TEXT`, `done INTEGER`, `sort_order INTEGER`, `created_date TEXT`, `updated_date TEXT` |
| `tasks` | `id TEXT`, `title TEXT`, `description TEXT`, `date TEXT`, `time TEXT`, `status TEXT`, `priority TEXT`, `category TEXT`, `created_date TEXT`, `updated_date TEXT`, `calendar_event_id TEXT`, `recurrence TEXT`, `recurrence_days TEXT`, `recurrence_parent_id TEXT`, `goal_id TEXT`, `source TEXT`, `duration_minutes INTEGER`, `completed_date TEXT`, `completed_at TEXT`, `sort_order INTEGER`, `idea_status TEXT`, `source_idea_id TEXT`, `day_outcome TEXT`, `day_outcome_date TEXT`, `day_outcome_reason TEXT`, `previous_decision_dates TEXT` |
| `weekly_reviews` | `id TEXT`, `week_start TEXT`, `highlights TEXT`, `blockers TEXT`, `learnings TEXT`, `next_week_focus TEXT`, `overall_score INTEGER`, `created_date TEXT`, `updated_date TEXT` |
| `wellness_checks` | `id TEXT`, `date TEXT`, `sleep_hours REAL`, `sleep_quality INTEGER`, `mood INTEGER`, `productivity INTEGER`, `note TEXT`, `created_date TEXT`, `water_ml INTEGER` |
| `xp_events` | `id TEXT`, `source_type TEXT`, `source_id TEXT`, `amount INTEGER`, `reason TEXT`, `created_date TEXT`, `reversed_date TEXT` |
| `gamification_profile` | `id TEXT`, `featured_achievements_json TEXT`, `equipped_theme TEXT`, `equipped_frame TEXT`, `equipped_cover TEXT`, `updated_date TEXT` |
| `coin_events` | `id TEXT`, `kind TEXT`, `source_type TEXT`, `source_id TEXT`, `amount INTEGER`, `reason TEXT`, `created_date TEXT`, `reversed_date TEXT` |
| `shop_inventory` | `id TEXT`, `item_id TEXT`, `category TEXT`, `price_paid INTEGER`, `acquired_at TEXT` |

</details>

### Pessoal

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `continuity_guidance` | Orientação e prioridades datadas para retomar as frentes. | [Serviço de orientação diária das frentes.](../api/services/personal/guidance.js) | `date`, `summary`, `priorities_json`, `source`, `generated_at` | `continuityGuidance` |
| `project_updates` | Linha do tempo de uma frente. | [Serviço de frentes ao registrar atualização, movimento ou conclusão de passo.](../api/services/personal/projects.js) | `project_id`, `date`, `summary`, `source`, `created_by` | `projectUpdates` |
| `projects` | Frentes, etapa de trabalho, bloqueio e próximo passo. | [Serviço de frentes pelas rotas de projetos.](../api/services/personal/projects.js) | `id`, `slug`, `column`, `next_step`, `parent_slug`, `revision` | `projects` |
| `purchase_items` | Lista pessoal de compras por horizonte e situação. | [Serviço de compras.](../api/services/purchases.js) | `id`, `title`, `horizon`, `status`, `price_estimate` | `purchases` |
| `user_settings` | Preferências da conta para o app e para sessões de foco. | [Serviço de configurações pessoais.](../api/services/personal/settings.js) | `id`, `full_name`, `list_density`, `pomodoro_focus`, `focus_weekly_goal_minutes` | `userSettings` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `continuity_guidance` | `date TEXT`, `summary TEXT`, `priorities_json TEXT`, `source TEXT`, `generated_at TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `project_updates` | `id TEXT`, `project_id TEXT`, `date TEXT`, `summary TEXT`, `source TEXT`, `created_by TEXT`, `created_at TEXT` |
| `projects` | `id TEXT`, `slug TEXT`, `name TEXT`, `tagline TEXT`, `column TEXT`, `focus INTEGER`, `current_slice TEXT`, `last_move_at TEXT`, `last_move_note TEXT`, `notes TEXT`, `shipped_note TEXT`, `blocked_note TEXT`, `prod_url TEXT`, `repo_path TEXT`, `sort_order INTEGER`, `created_date TEXT`, `updated_date TEXT`, `kind TEXT`, `live INTEGER`, `objective TEXT`, `status_summary TEXT`, `next_step TEXT`, `last_reviewed_at TEXT`, `parent_slug TEXT`, `revision INTEGER` |
| `purchase_items` | `id TEXT`, `title TEXT`, `notes TEXT`, `horizon TEXT`, `status TEXT`, `price_estimate TEXT`, `url TEXT`, `sort_order INTEGER`, `created_date TEXT`, `updated_date TEXT` |
| `user_settings` | `id TEXT`, `full_name TEXT`, `avatar_url TEXT`, `pomodoro_focus INTEGER`, `pomodoro_break INTEGER`, `notif_habits INTEGER`, `notif_goals INTEGER`, `list_density TEXT`, `nutrition_enabled INTEGER`, `nutrition_show_on_today INTEGER`, `focus_weekly_goal_minutes INTEGER`, `business_monthly_goal_cents INTEGER` |

</details>

### Finanças

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `alfred_payment_receipts` | Recibos usados para preservar um pagamento ainda ausente do retorno bancário. | [Conector do Alfred. A ingestão consulta o piso pago.](../api/storage/sqlite/financeReceipts.js) | `request_hash`, `payment_id`, `transaction_id`, `expected_paid_floor` | `financeReceipts` |
| `finance_accounts` | Contas, instituição e classificação pessoal ou empresarial. | [Serviço de contas financeiras.](../api/services/finance/core.js) | `id`, `name`, `kind`, `institution`, `entity` | `financeAccounts` |
| `finance_balances` | Saldos observados por conta, data e origem. | [Serviço de contas e ingestão bancária.](../api/services/finance/core.js) | `account_id`, `as_of`, `amount`, `amount_kind`, `source` | `financeBalances` |
| `finance_budgets` | Teto mensal de gastos por categoria. | [Serviço de cadastros financeiros.](../api/services/finance/records.js) | `category`, `monthly_limit`, `updated_at` | `financeBudgets` |
| `finance_card_status` | Posição da fatura, limite e datas do cartão. | [Ingestão bancária informada pelo Midas.](../api/services/finance/ingest.js) | `account_id`, `bill_total`, `bill_paid`, `bill_due`, `limit_available`, `bank_updated_at` | `financeCardStatus` |
| `finance_debts` | Dívidas, saldo devido e situação. | [Serviço de dívidas e baixas, com atualizações da ingestão.](../api/services/finance/ledger.js) | `id`, `account_id`, `title`, `balance`, `due_date`, `status` | `financeDebts` |
| `finance_fixed_confirmation_requests` | Recibo de confirmação de uma despesa fixa em um mês. | [Tratador de confirmação de despesas fixas.](../api/finance.fixed-confirmation.candidate.mjs) | `request_id`, `fixed_id`, `period`, `reported_at` | SQLite direto |
| `finance_fixed_expenses` | Contas fixas e último mês marcado como pago. | [Serviço de despesas fixas e confirmação por período.](../api/services/finance/records.js) | `id`, `name`, `amount`, `due_day`, `last_paid_month` | `financeFixedExpenses` |
| `finance_goals` | Metas financeiras e progresso, inclusive o ligado a uma dívida. | [Serviço de metas financeiras e serviço de baixas.](../api/services/finance/records.js) | `id`, `target_amount`, `current_amount`, `due_date`, `debt_id` | `financeGoals` |
| `finance_installments` | Parcelamentos, valor mensal e prestações restantes. | [Serviço de cadastros financeiros.](../api/services/finance/records.js) | `id`, `account_id`, `monthly`, `remaining`, `paid_n`, `total_n` | `financeInstallments` |
| `finance_obligation_confirmations` | Confirmações de obrigação por dívida e período. | [Helper de confirmação de obrigações, exercitado em teste de HTTP.](../api/finance.obligation-confirmations.candidate.mjs) | `debt_id`, `period`, `reported_at`, `request_id` | SQLite direto |
| `finance_obligation_requests` | Pedidos de confirmação que permitem reconhecer uma repetição. | [Helper de confirmação de obrigações.](../api/finance.obligation-confirmations.candidate.mjs) | `request_id`, `debt_id`, `period` | SQLite direto |
| `finance_payments` | Baixas de dívidas com a data e a conta usadas. | [Serviço de baixas ao confirmar o pagamento.](../api/services/finance/ledger.js) | `id`, `debt_id`, `account_id`, `amount`, `paid_on`, `intent_key` | `financePayments` |
| `finance_pending_transactions` | Lançamentos bancários que aguardam conciliação. | [Ingestão bancária ao guardar ou resolver a pendência.](../api/services/finance/ingest.js) | `external_id`, `account_id`, `posted_on`, `amount`, `seen_at` | `financePendingTransactions` |
| `finance_settings` | Reservas, dia do salário e preferências financeiras. | [Serviço financeiro de configurações e ingestão bancária.](../api/services/finance/core.js) | `id`, `reserved_car`, `reserved_live`, `salary_day`, `hide_values` | `financeSettings` |
| `finance_statement_coverage` | Intervalos para os quais existe cobertura de extrato. | [Ingestão bancária.](../api/services/finance/ingest.js) | `account_id`, `source`, `covered_from`, `covered_to` | `financeStatementCoverage` |
| `finance_subscriptions` | Assinaturas, periodicidade e próxima cobrança. | [Serviço de cadastros financeiros.](../api/services/finance/records.js) | `id`, `name`, `amount`, `cadence`, `next_charge`, `account_id` | `financeSubscriptions` |
| `finance_sync_log` | Histórico de sincronizações bancárias. | [Ingestão bancária e sincronização legada.](../api/services/finance/ingest.js) | `id`, `started_at`, `finished_at`, `ok`, `tx_n`, `actor` | `financeSyncLog` |
| `finance_transactions` | Lançamentos do extrato e vínculos com baixa ou conciliação. | [Serviço de lançamentos e ingestão bancária.](../api/services/finance/ledger.js) | `id`, `account_id`, `posted_on`, `amount`, `direction`, `source`, `payment_id` | `financeTransactions` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `alfred_payment_receipts` | `request_hash TEXT`, `digest TEXT`, `payment_id TEXT`, `transaction_id TEXT`, `result_json TEXT`, `expected_paid_floor REAL`, `cycle_closing TEXT`, `cycle_due TEXT` |
| `finance_accounts` | `id TEXT`, `name TEXT`, `kind TEXT`, `institution TEXT`, `mask TEXT`, `pierre_account_id TEXT`, `is_operational INTEGER`, `status TEXT`, `sort_order INTEGER`, `created_at TEXT`, `updated_at TEXT`, `brand_color TEXT`, `card_last4 TEXT`, `entity TEXT` |
| `finance_balances` | `id TEXT`, `account_id TEXT`, `as_of TEXT`, `amount REAL`, `amount_kind TEXT`, `source TEXT`, `locked INTEGER`, `note TEXT`, `created_at TEXT` |
| `finance_budgets` | `category TEXT`, `monthly_limit REAL`, `updated_at TEXT` |
| `finance_card_status` | `account_id TEXT`, `institution TEXT`, `last4 TEXT`, `brand TEXT`, `used REAL`, `limit_total REAL`, `limit_available REAL`, `bill_total REAL`, `bill_minimum REAL`, `bill_paid REAL`, `bill_remaining REAL`, `bill_due TEXT`, `bill_closing TEXT`, `bank_updated_at TEXT`, `updated_at TEXT`, `source TEXT`, `bill_paid_manual REAL` |
| `finance_debts` | `id TEXT`, `title TEXT`, `account_id TEXT`, `kind TEXT`, `balance REAL`, `min_payment REAL`, `apr_label TEXT`, `due_day INTEGER`, `due_date TEXT`, `status TEXT`, `queue INTEGER`, `source TEXT`, `locked INTEGER`, `note TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `finance_fixed_confirmation_requests` | `request_id TEXT`, `payload_hash TEXT`, `fixed_id TEXT`, `period TEXT`, `reported_at TEXT`, `previous_last_paid_month TEXT` |
| `finance_fixed_expenses` | `id TEXT`, `name TEXT`, `amount REAL`, `due_day INTEGER`, `category TEXT`, `lane TEXT`, `active INTEGER`, `last_paid_month TEXT`, `note TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `finance_goals` | `id TEXT`, `title TEXT`, `target_amount REAL`, `current_amount REAL`, `due_date TEXT`, `debt_id TEXT`, `status TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `finance_installments` | `id TEXT`, `title TEXT`, `account_id TEXT`, `monthly REAL`, `remaining REAL`, `paid_n INTEGER`, `total_n INTEGER`, `last_due TEXT`, `status TEXT`, `source TEXT`, `locked INTEGER`, `note TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `finance_obligation_confirmations` | `debt_id TEXT`, `period TEXT`, `reported_at TEXT`, `request_id TEXT`, `payload_hash TEXT` |
| `finance_obligation_requests` | `request_id TEXT`, `payload_hash TEXT`, `debt_id TEXT`, `period TEXT` |
| `finance_payments` | `id TEXT`, `debt_id TEXT`, `account_id TEXT`, `amount REAL`, `paid_on TEXT`, `method TEXT`, `confirmed INTEGER`, `note TEXT`, `created_at TEXT`, `intent_key TEXT` |
| `finance_pending_transactions` | `external_id TEXT`, `institution TEXT`, `account_id TEXT`, `posted_on TEXT`, `amount REAL`, `raw_description TEXT`, `merchant TEXT`, `category TEXT`, `seen_at TEXT` |
| `finance_settings` | `id TEXT`, `reserved_car REAL`, `reserved_live REAL`, `snapshot_label TEXT`, `updated_at TEXT`, `hide_values INTEGER`, `salary_day INTEGER` |
| `finance_statement_coverage` | `id TEXT`, `account_id TEXT`, `source TEXT`, `covered_from TEXT`, `covered_to TEXT`, `recorded_at TEXT` |
| `finance_subscriptions` | `id TEXT`, `name TEXT`, `lane TEXT`, `amount REAL`, `cadence TEXT`, `charge_day INTEGER`, `account_id TEXT`, `status TEXT`, `next_charge TEXT`, `vendor_hint TEXT`, `source TEXT`, `locked INTEGER`, `note TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `finance_sync_log` | `id TEXT`, `started_at TEXT`, `finished_at TEXT`, `ok INTEGER`, `accounts_n INTEGER`, `tx_n INTEGER`, `error TEXT`, `actor TEXT` |
| `finance_transactions` | `id TEXT`, `pierre_tx_id TEXT`, `account_id TEXT`, `posted_on TEXT`, `amount REAL`, `direction TEXT`, `raw_description TEXT`, `merchant TEXT`, `category TEXT`, `subscription_id TEXT`, `debt_id TEXT`, `source TEXT`, `created_at TEXT`, `external_id TEXT`, `matched_tx_id TEXT`, `note TEXT`, `payment_id TEXT`, `intent_key TEXT` |

</details>

### Negócios

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `biz_clients` | Cadastro de clientes de Negócios e canais de contato. | [João, A.N.A. ou Alfred pela API de Negócios.](../api/services/business/index.js) | `id`, `slug`, `name`, `kind`, `status`, `revision` | `bizClients` |
| `biz_deals` | Negócios, estágio, condições comerciais e vínculo com uma frente. | [API de Negócios conforme os campos e lote financeiro do Midas.](../api/services/business/permissions.js) | `id`, `slug`, `client_id`, `stage`, `frente_slug`, `money_confirmed`, `revision` | `bizDeals` |
| `biz_events` | Histórico de ações em clientes e negócios com o autor. | [Serviços de Negócios, dinheiro e infra, conforme o tipo de evento.](../api/services/business/index.js) | `entity_type`, `entity_id`, `kind`, `actor`, `date` | `bizEvents` |
| `biz_receivables` | Parcelas a receber ou recebidas de um negócio. | [Lote de dinheiro do Midas ou da sessão.](../api/services/business/money.js) | `deal_id`, `amount_cents`, `due_on`, `status`, `received_on` | `bizReceivables` |
| `biz_costs` | Custos próprios e de estrutura, recorrentes ou avulsos. | [Lote de dinheiro do Midas ou da sessão.](../api/services/business/money.js) | `id`, `key`, `amount_cents`, `cadence`, `active` | `bizCosts` |
| `biz_cost_allocations` | Rateio de um custo entre negócios em pontos-base. | [Lote financeiro e operação de rateio do Midas ou da sessão.](../api/services/business/money.js) | `cost_id`, `deal_id`, `share_bps` | `bizCostAllocations` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `biz_clients` | `id TEXT`, `slug TEXT`, `name TEXT`, `kind TEXT`, `status TEXT`, `contact_name TEXT`, `contact_channel TEXT`, `asaas_name TEXT`, `origin TEXT`, `notes TEXT`, `revision INTEGER`, `created_date TEXT`, `updated_date TEXT` |
| `biz_deals` | `id TEXT`, `slug TEXT`, `client_id TEXT`, `title TEXT`, `type TEXT`, `category TEXT`, `stage TEXT`, `frente_slug TEXT`, `scope_summary TEXT`, `next_step TEXT`, `next_step_due TEXT`, `est_value_cents INTEGER`, `setup_total_cents INTEGER`, `monthly_cents INTEGER`, `contract_start TEXT`, `contract_months INTEGER`, `terms_note TEXT`, `contract_ref TEXT`, `money_confirmed INTEGER`, `money_source TEXT`, `hours_setup REAL`, `hours_support_month REAL`, `stack TEXT`, `prod_url TEXT`, `repo_path TEXT`, `doc_url TEXT`, `lost_reason TEXT`, `started_on TEXT`, `closed_on TEXT`, `sort_order INTEGER`, `revision INTEGER`, `created_date TEXT`, `updated_date TEXT` |
| `biz_events` | `id TEXT`, `entity_type TEXT`, `entity_id TEXT`, `kind TEXT`, `summary TEXT`, `actor TEXT`, `payload_json TEXT`, `date TEXT`, `created_at TEXT` |
| `biz_receivables` | `id TEXT`, `deal_id TEXT`, `kind TEXT`, `description TEXT`, `amount_cents INTEGER`, `due_on TEXT`, `status TEXT`, `received_on TEXT`, `method TEXT`, `external_ref TEXT`, `source TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `biz_costs` | `id TEXT`, `key TEXT`, `name TEXT`, `amount_cents INTEGER`, `cadence TEXT`, `incurred_on TEXT`, `category TEXT`, `paid_by TEXT`, `active INTEGER`, `note TEXT`, `source TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `biz_cost_allocations` | `id TEXT`, `cost_id TEXT`, `deal_id TEXT`, `share_bps INTEGER`, `created_at TEXT` |

</details>

### Infraestrutura

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `ops_monitors` | Monitores de infraestrutura e intervalo esperado de leitura. | [Lote do Argos ou da sessão e edição autorizada de monitor.](../api/services/infra/index.js) | `id`, `key`, `kind`, `expected_every_minutes`, `active` | `opsMonitors` |
| `ops_monitor_links` | Vínculos entre monitores e negócios. | [Importação de infra e edição dos vínculos do monitor.](../api/services/infra/index.js) | `monitor_id`, `deal_id`, `created_at` | `opsMonitorLinks` |
| `ops_readings` | Leituras datadas de estado e métricas de um monitor. | [Lote de infra do Argos ou da sessão.](../api/services/infra/ingest.js) | `monitor_id`, `status`, `checked_at`, `received_at`, `metrics_json` | `opsReadings` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `ops_monitors` | `id TEXT`, `key TEXT`, `kind TEXT`, `name TEXT`, `host_label TEXT`, `parent_key TEXT`, `expected_every_minutes INTEGER`, `active INTEGER`, `sort_order INTEGER`, `created_at TEXT`, `updated_at TEXT` |
| `ops_monitor_links` | `id TEXT`, `monitor_id TEXT`, `deal_id TEXT`, `created_at TEXT` |
| `ops_readings` | `id TEXT`, `monitor_id TEXT`, `status TEXT`, `summary TEXT`, `metrics_json TEXT`, `checked_at TEXT`, `received_at TEXT`, `source TEXT` |

</details>

### CRM

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `crm_accounts` | Contas da carteira e leads com a próxima ação comercial. | [Edição pelo CRM e importação da A.N.A.](../api/services/crm/write.js) | `id`, `name`, `in_portfolio`, `next_action_due`, `biz_client_id`, `revision` | `crmAccounts` |
| `crm_contacts` | Contatos de uma conta, preferência e bloqueio de telefone. | [Edição e importação do CRM, além de bloqueios por resposta.](../api/services/crm/write.js) | `id`, `account_id`, `phone`, `is_primary`, `blocked` | `crmContacts` |
| `crm_purchases` | Demanda ou faturamento por conta e mês. | [Importação de carteira pela A.N.A.](../api/services/crm/import.js) | `account_id`, `period`, `amount_cents`, `source` | `crmPurchases` |
| `crm_goals` | Meta, supermeta e realizado do setor em cada mês. | [Importação de carteira pela A.N.A.](../api/services/crm/import.js) | `period`, `target_cents`, `stretch_cents`, `achieved_cents` | `crmGoals` |
| `crm_events` | Histórico da ficha da conta, com ação, nota ou retorno. | [Serviços do CRM ao alterar a ficha ou registrar uma resposta.](../api/services/crm/write.js) | `account_id`, `kind`, `summary`, `actor`, `created_at` | `crmEvents` |
| `crm_imports` | Recibo e cursor para retomar a importação de um arquivo. | [Importador do CRM ao aplicar a carga.](../api/services/crm/import.js) | `source`, `file_hash`, `counts_json`, `cursor`, `applied_at` | `crmImports` |
| `crm_campaigns` | Rascunho, público, modo e estado de uma campanha. | [Serviço de campanhas e processador da fila.](../api/services/crm/campaigns.js) | `id`, `name`, `mode`, `status`, `audience_json`, `revision` | `crmCampaigns` |
| `crm_campaign_items` | Texto e destinatário congelados, tentativas e resultado por conta. | [Serviço de campanhas ao enfileirar e processador de disparos.](../api/services/crm/dispatchQueue.js) | `campaign_id`, `account_id`, `contact_id`, `status`, `attempts`, `sent_at` | `crmCampaignItems` |
| `crm_send_days` | Consumo do teto diário e próximo horário de disparo por dono. | [Processador da fila ao registrar o envio ou simulação.](../api/services/crm/dispatchQueue.js) | `local_date`, `sent_count`, `next_send_at` | `crmSendDays` |
| `crm_inbound` | Recibo de resposta, bloqueio ou retorno sem conta correspondente. | [Rota de retorno com o autor whatsapp-control.](../api/services/crm/inbound.js) | `external_id`, `received_at`, `account_id`, `campaign_item_id`, `outcome` | `crmInbound` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `crm_accounts` | `id TEXT`, `name TEXT`, `legal_name TEXT`, `cnpj TEXT`, `city TEXT`, `state TEXT`, `district TEXT`, `phone TEXT`, `email TEXT`, `kind TEXT`, `in_portfolio INTEGER`, `portfolio TEXT`, `buyer_name TEXT`, `support_name TEXT`, `support_status TEXT`, `opella_status TEXT`, `caution_note TEXT`, `next_action_title TEXT`, `next_action_due TEXT`, `tags_json TEXT`, `notes TEXT`, `biz_client_id TEXT`, `source TEXT`, `source_ref TEXT`, `import_values_json TEXT`, `revision INTEGER`, `created_date TEXT`, `updated_date TEXT` |
| `crm_contacts` | `id TEXT`, `account_id TEXT`, `name TEXT`, `phone TEXT`, `role TEXT`, `is_primary INTEGER`, `blocked INTEGER`, `source TEXT`, `source_ref TEXT`, `import_values_json TEXT`, `created_date TEXT`, `updated_date TEXT` |
| `crm_purchases` | `id TEXT`, `account_id TEXT`, `period TEXT`, `amount_cents INTEGER`, `source TEXT`, `created_date TEXT` |
| `crm_goals` | `id TEXT`, `period TEXT`, `target_cents INTEGER`, `stretch_cents INTEGER`, `achieved_cents INTEGER`, `source_note TEXT`, `updated_date TEXT` |
| `crm_events` | `id TEXT`, `account_id TEXT`, `kind TEXT`, `summary TEXT`, `actor TEXT`, `payload_json TEXT`, `created_at TEXT` |
| `crm_imports` | `id TEXT`, `source TEXT`, `file_hash TEXT`, `counts_json TEXT`, `applied_at TEXT`, `actor TEXT`, `cursor INTEGER` |
| `crm_campaigns` | `id TEXT`, `name TEXT`, `audience_json TEXT`, `template TEXT`, `status TEXT`, `mode TEXT`, `created_by TEXT`, `created_date TEXT`, `updated_date TEXT`, `started_at TEXT`, `finished_at TEXT`, `run_slot TEXT`, `preview_nonce TEXT`, `revision INTEGER` |
| `crm_campaign_items` | `id TEXT`, `campaign_id TEXT`, `account_id TEXT`, `account_name TEXT`, `contact_id TEXT`, `phone TEXT`, `rendered_text TEXT`, `status TEXT`, `attempts INTEGER`, `next_attempt_at TEXT`, `sent_at TEXT`, `result_code TEXT`, `external_id TEXT`, `open_account_id TEXT`, `send_slot TEXT` |
| `crm_send_days` | `id TEXT`, `local_date TEXT`, `sent_count INTEGER`, `next_send_at TEXT` |
| `crm_inbound` | `id TEXT`, `external_id TEXT`, `phone TEXT`, `text TEXT`, `received_at TEXT`, `account_id TEXT`, `campaign_item_id TEXT`, `outcome TEXT` |

</details>

### Conteúdo

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `content_cards` | Peça editorial no quadro, com material, etapa e resultado. | [Serviço de Conteúdo conforme o autor e a etapa.](../api/services/content/index.js) | `id`, `title`, `profile`, `stage`, `owner`, `revision`, `published_at`, `result` | `contentCards` |
| `content_events` | Histórico de mudanças, decisões e comentários da peça. | [Serviço de Conteúdo na mesma transação que muda o card.](../api/services/content/index.js) | `card_id`, `actor`, `kind`, `from_stage`, `to_stage`, `created_at` | `contentEvents` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `content_cards` | `id TEXT`, `title TEXT`, `profile TEXT`, `format TEXT`, `origin TEXT`, `reference_url TEXT`, `stage TEXT`, `owner TEXT`, `target_date TEXT`, `script_text TEXT`, `script_url TEXT`, `produced_url TEXT`, `published_url TEXT`, `published_at TEXT`, `result TEXT`, `learning TEXT`, `ai_draft TEXT`, `revision INTEGER`, `created_at TEXT`, `updated_at TEXT` |
| `content_events` | `id TEXT`, `card_id TEXT`, `actor TEXT`, `kind TEXT`, `from_stage TEXT`, `to_stage TEXT`, `comment TEXT`, `created_at TEXT` |

</details>

### Push

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `push_deliveries` | Recibos de lembretes por item, dia e horário. | [Relógio de lembretes ao reservar e concluir entregas.](../api/services/routine/pushClock.js) | `kind`, `item_id`, `local_date`, `item_time`, `sent_at`, `result` | `pushDeliveries` |
| `push_preferences` | Avisos habilitados, antecedência e intervalo de silêncio da conta. | [Serviço de push nas configurações e no teste de aviso.](../api/services/push.js) | `tasks_enabled`, `lead_minutes`, `habits_enabled`, `closing_time`, `quiet_start`, `quiet_end` | `pushPreferences` |
| `push_subscriptions` | Inscrições dos aparelhos e estado de cada destino Web Push. | [Serviço de push ao inscrever, desinscrever ou tratar uma entrega.](../api/services/push.js) | `id`, `device_label`, `generation`, `last_success_at`, `disabled_at` | `pushSubscriptions` |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `push_deliveries` | `id TEXT`, `kind TEXT`, `item_id TEXT`, `local_date TEXT`, `item_time TEXT`, `sent_at TEXT`, `result TEXT`, `devices_json TEXT` |
| `push_preferences` | `id TEXT`, `tasks_enabled INTEGER`, `lead_minutes INTEGER`, `habits_enabled INTEGER`, `closing_enabled INTEGER`, `closing_time TEXT`, `quiet_start TEXT`, `quiet_end TEXT`, `last_test_at TEXT` |
| `push_subscriptions` | `id TEXT`, `endpoint TEXT`, `p256dh TEXT`, `auth TEXT`, `device_label TEXT`, `generation TEXT`, `created_at TEXT`, `last_success_at TEXT`, `failure_count INTEGER`, `disabled_at TEXT` |

</details>

### Captura

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `capture_queue` | Entradas de voz e texto, tentativas e itens aguardando revisão. | [Fluxo de captura ao receber, processar e revisar uma entrada.](../api/captureQueue.js) | `id`, `status`, `source`, `attempt_count`, `transcription_id` | SQLite direto |
| `transcriptions` | Texto reconhecido e referência ao áudio da captura. | [Transcrição da API e processamento da fila.](../api/captureQueue.js) | `id`, `audio_path`, `text`, `language`, `duration_ms` | SQLite direto |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `capture_queue` | `id TEXT`, `status TEXT`, `audio_path TEXT`, `audio_mime TEXT`, `audio_bytes INTEGER`, `transcription_id TEXT`, `transcript TEXT`, `parsed_items_json TEXT`, `error_message TEXT`, `attempt_count INTEGER`, `max_attempts INTEGER`, `created_date TEXT`, `updated_date TEXT`, `source TEXT` |
| `transcriptions` | `id TEXT`, `audio_path TEXT`, `text TEXT`, `language TEXT`, `duration_ms INTEGER`, `created_date TEXT` |

</details>

### Identidade

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `praxis_access_requests` | Fila pública de pedidos de acesso com deduplicação por contato normalizado e vínculo ao convite gerado. | [Recepção pública de pedidos de acesso, gestão do titular e limpeza periódica.](../api/lib/accessRequests.js) | `id`, `name`, `contact`, `contact_key`, `interests`, `created_at`, `status`, `invite_id` | Controle SQLite |
| `praxis_account_deletions` | Recibo de exclusão de conta sem dado pessoal: só o sha256 do id, a data e quantos arquivos e backups saíram. | [Exclusão de conta.](../api/praxisAuth.js) | `id`, `account_hash`, `deleted_at`, `backup_policy` | Controle SQLite |
| `praxis_billing_events` | Eventos de cobrança do Asaas reivindicados pelo id antes de processar (idempotência); guardam só ids, tipo, valor em centavos, datas e estado, nunca nome, e-mail, documento ou cartão. | [Webhook de cobrança e conciliação do titular; o user_id vira NULL na exclusão da conta.](../api/lib/billing/schema.js) | `event_id`, `event_type`, `payment_id`, `subscription_id`, `user_id`, `value_cents`, `status`, `received_at` | Controle SQLite |
| `praxis_pending_billing_cancels` | Fila de cancelamento no Asaas de conta apagada: guarda só o id da assinatura e do cliente, tentativas e o último código de erro, até o Asaas responder 200 ou 404. | [Exclusão da conta (antes de apagar) e a rotina de limpeza, que tenta de novo com intervalo crescente.](../api/lib/billing/schema.js) | `subscription_id`, `customer_id`, `created_at`, `attempts`, `last_error_code` | Controle SQLite |
| `praxis_ai_usage` | Franquia e medidor de custo da praxIA: por conta, dia, rota e modelo, guarda só contagens de pedidos e de tokens e o custo estimado (sem texto da conversa). | [Rotas da praxIA (conversa, perguntas prontas, confronto e voz) a cada pedido ao modelo; a exclusão de conta apaga as linhas da conta.](../api/lib/aiUsage.js) | `owner_ref`, `day`, `route`, `model`, `calls`, `input_tokens`, `output_tokens`, `est_cost_micros` | Controle SQLite |
| `praxis_devices` | Aparelho onde a conta já entrou com a senha certa (cookie praxis_dev, 180 dias); guarda só o hash do cookie e libera o login desse aparelho dos baldes conta e global. | [Login por senha certo; apagada na exclusão da conta.](../api/praxisAuth.js) | `id`, `user_id`, `token_hash`, `expires_at` | Controle SQLite |
| `praxis_identities` | Identidade Firebase (Google ou e-mail) ligada a uma conta, achada só por provedor e uid; o e-mail aparece só mascarado, para exibição. | [Login e vínculo Firebase, desvínculo e exclusão de conta.](../api/praxisAuth.js) | `id`, `provider`, `subject`, `user_id`, `email_hint`, `sign_in_provider` | Controle SQLite |
| `praxis_invites` | Convites de uso único emitidos pelo titular, armazenados apenas pelo hash SHA-256 do token. | [Gestão de convites do titular e aceite atômico de convite.](../api/lib/invites.js) | `id`, `token_hash`, `name_hint`, `expires_at`, `used_at`, `used_by`, `revoked_at`, `request_id` | Controle SQLite |
| `praxis_mcp_audit` | Registro enxuto de chamadas de ferramentas MCP por 90 dias, sem corpo, token ou dado pessoal. | [Camada MCP ao executar chamadas autenticadas.](../api/lib/oauth/schema.js) | `id`, `ts`, `user_id`, `client_id`, `tool`, `status`, `ms`, `rid` | Controle SQLite |
| `praxis_oauth_clients` | Cadastro de clientes OAuth/MCP descobertos por CIMD ou registrados por DCR, com segredo apenas em hash. | [Fluxo de descoberta e registro de clientes OAuth.](../api/lib/oauth/schema.js) | `client_id`, `kind`, `name`, `redirect_uris`, `token_endpoint_auth_method`, `created_at`, `last_used_at` | Controle SQLite |
| `praxis_oauth_codes` | Códigos de autorização OAuth de uso único e curta duração, armazenados apenas pelo hash SHA-256. | [Decisão de consentimento e troca no endpoint de token OAuth.](../api/lib/oauth/schema.js) | `code_hash`, `client_id`, `user_id`, `scope`, `resource`, `family_id`, `expires_at`, `used_at` | Controle SQLite |
| `praxis_oauth_grants` | Concessões ativas por conta e cliente MCP, usadas para listar e desconectar IAs em Configurações. | [Aprovação de consentimento e desconexão de IA na conta.](../api/lib/oauth/schema.js) | `user_id`, `client_id`, `scope`, `created_at`, `updated_at` | Controle SQLite |
| `praxis_oauth_requests` | Pedidos temporários de autorização OAuth pendentes de consentimento, vinculados à sessão e ao CSRF. | [Rotas de autorização e consentimento OAuth.](../api/lib/oauth/schema.js) | `id`, `client_id`, `user_id`, `redirect_uri`, `scope`, `resource`, `status`, `expires_at` | Controle SQLite |
| `praxis_oauth_tokens` | Tokens opacos de acesso e refresh agrupados por família, armazenados apenas pelo hash SHA-256. | [Emissão, verificação, rotação e revogação de tokens OAuth.](../api/lib/oauth/schema.js) | `token_hash`, `kind`, `family_id`, `client_id`, `user_id`, `scope`, `resource`, `expires_at`, `revoked_at` | Controle SQLite |
| `praxis_pending_purges` | Fila de purga de arquivos de conta já apagada que não pegou a trava do backup a tempo; só o id e quando entrou, a linha some quando a purga termina. | [Exclusão de conta e limpeza periódica (runPortaCleanup).](../api/praxisAuth.js) | `id`, `queued_at` | Controle SQLite |
| `praxis_sessions` | Associação das sessões do navegador a uma conta e a uma validade. | [Autenticação ao abrir ou revogar a sessão.](../api/praxisAuth.js) | `id`, `user_id`, `expires_at`, `created_date` | Controle SQLite |
| `praxis_users` | Identidade, nome de entrada, vínculo com o titular legado, marca de demonstração, validade de visitante e estado de onboarding. | [Inicialização do titular, criação de contas por convite, demonstração por visitante, onboarding e semente da demo.](../api/praxisAuth.js) | `id`, `username`, `display_name`, `legacy_owner`, `is_demo`, `onboarding_status`, `demo_expires_at` | Controle SQLite |
| `praxis_mcp_daily_writes` | Contador diário de escritas por conta no servidor MCP (sobrevive a reinício, padrão 500/dia em America/Fortaleza). | [Limitador diário de escritas em /api/mcp; a exclusão da conta apaga as linhas da conta e linhas com mais de 90 dias são removidas.](../api/lib/mcp/auth.js) | `user_id`, `day`, `writes`, `updated_at` | Controle SQLite |
| `praxis_ranking_entries` | Participação opt-in no ranking mensal por temporada (apenas apelido único, nível, moldura equipada e XP da temporada). | [Serviço de ranking mensal no banco de controle, sob entrada explícita e removido ao sair ou excluir a conta.](../api/lib/seasonRanking.js) | `owner_ref`, `nickname`, `season_key`, `season_xp`, `level`, `frame_id` | Controle SQLite |
| `praxis_support_requests` | Pedidos de suporte enviados pelo app (limite de 5 por conta por dia, acompanhamento pelo titular e remoção na exclusão da conta). | [Serviço de suporte via domínio supportRequests no banco de controle; exportação leva apenas os pedidos da própria conta.](../api/lib/support.js) | `id`, `owner_ref`, `subject`, `status`, `created_day`, `created_at`, `resolved_at` | Controle SQLite |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `praxis_access_requests` | `id TEXT`, `name TEXT`, `contact TEXT`, `contact_key TEXT`, `interests TEXT`, `created_at TEXT`, `status TEXT`, `invite_id TEXT` |
| `praxis_account_deletions` | `id TEXT`, `account_hash TEXT`, `deleted_at TEXT`, `files_removed INTEGER`, `backups_removed INTEGER`, `backup_policy TEXT` |
| `praxis_billing_events` | `event_id TEXT`, `provider TEXT`, `event_type TEXT`, `payment_id TEXT`, `subscription_id TEXT`, `customer_id TEXT`, `user_id TEXT`, `value_cents INTEGER`, `status TEXT`, `reason TEXT`, `received_at TEXT`, `processed_at TEXT`, `payment_status TEXT`, `due_date TEXT`, `extended_until TEXT`, `claimed_at TEXT`, `paid_until_before TEXT`, `plan_before TEXT`, `attempts INTEGER`, `next_retry_at TEXT`, `billing_type TEXT`, `invoice_url TEXT`, `receipt_url TEXT`, `cycle_before TEXT` |
| `praxis_pending_billing_cancels` | `subscription_id TEXT`, `customer_id TEXT`, `created_at TEXT`, `attempts INTEGER`, `last_error_code TEXT`, `last_attempt_at TEXT`, `done_at TEXT` |
| `praxis_ai_usage` | `owner_ref TEXT`, `day TEXT`, `route TEXT`, `model TEXT`, `calls INTEGER`, `input_tokens INTEGER`, `output_tokens INTEGER`, `est_cost_micros INTEGER` |
| `praxis_devices` | `id TEXT`, `user_id TEXT`, `token_hash TEXT`, `created_at TEXT`, `expires_at TEXT` |
| `praxis_identities` | `id TEXT`, `provider TEXT`, `subject TEXT`, `user_id TEXT`, `email_hint TEXT`, `email_verified INTEGER`, `sign_in_provider TEXT`, `created_at TEXT`, `last_login_at TEXT` |
| `praxis_invites` | `id TEXT`, `token_hash TEXT`, `name_hint TEXT`, `created_by TEXT`, `created_at TEXT`, `expires_at TEXT`, `used_at TEXT`, `used_by TEXT`, `revoked_at TEXT`, `request_id TEXT`, `is_founder INTEGER` |
| `praxis_mcp_audit` | `id TEXT`, `ts TEXT`, `user_id TEXT`, `client_id TEXT`, `tool TEXT`, `status TEXT`, `ms INTEGER`, `rid TEXT` |
| `praxis_oauth_clients` | `client_id TEXT`, `kind TEXT`, `name TEXT`, `uri TEXT`, `logo_uri TEXT`, `redirect_uris TEXT`, `token_endpoint_auth_method TEXT`, `client_secret_hash TEXT`, `metadata_json TEXT`, `fetched_at TEXT`, `created_at TEXT`, `last_used_at TEXT` |
| `praxis_oauth_codes` | `code_hash TEXT`, `client_id TEXT`, `user_id TEXT`, `redirect_uri TEXT`, `scope TEXT`, `code_challenge TEXT`, `resource TEXT`, `family_id TEXT`, `expires_at TEXT`, `used_at TEXT` |
| `praxis_oauth_grants` | `user_id TEXT`, `client_id TEXT`, `scope TEXT`, `redirect_uri TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `praxis_oauth_requests` | `id TEXT`, `client_id TEXT`, `user_id TEXT`, `redirect_uri TEXT`, `scope TEXT`, `state TEXT`, `code_challenge TEXT`, `resource TEXT`, `csrf TEXT`, `status TEXT`, `created_at TEXT`, `expires_at TEXT` |
| `praxis_oauth_tokens` | `token_hash TEXT`, `kind TEXT`, `family_id TEXT`, `client_id TEXT`, `user_id TEXT`, `scope TEXT`, `resource TEXT`, `created_at TEXT`, `expires_at TEXT`, `last_used_at TEXT`, `rotated_at TEXT`, `revoked_at TEXT` |
| `praxis_pending_purges` | `id TEXT`, `queued_at TEXT` |
| `praxis_sessions` | `id TEXT`, `user_id TEXT`, `token TEXT`, `expires_at TEXT`, `created_date TEXT`, `token_hash TEXT` |
| `praxis_users` | `id TEXT`, `username TEXT`, `password_hash TEXT`, `display_name TEXT`, `created_date TEXT`, `legacy_owner INTEGER`, `is_demo INTEGER`, `onboarding_status TEXT`, `onboarding_completed_at TEXT`, `first_steps_dismissed_at TEXT`, `demo_expires_at TEXT`, `terms_version TEXT`, `terms_accepted_at TEXT`, `password_login INTEGER`, `plan TEXT`, `plan_status TEXT`, `billing_cycle TEXT`, `trial_ends_at TEXT`, `paid_until TEXT`, `overdue_since TEXT`, `price_cents INTEGER`, `asaas_customer_id TEXT`, `asaas_subscription_id TEXT`, `pending_plan TEXT`, `pending_plan_cycle TEXT`, `had_paid_plan INTEGER`, `plan_changed_at TEXT`, `onboarding_modules_json TEXT`, `onboarding_ai_mode TEXT`, `onboarding_goals_json TEXT`, `asaas_pending_payment_id TEXT`, `pending_payment_cents INTEGER`, `pending_payment_kind TEXT`, `pending_billing_type TEXT`, `pending_checkout_ref TEXT`, `highest_paid_plan TEXT`, `is_founder INTEGER` |
| `praxis_mcp_daily_writes` | `user_id TEXT`, `day TEXT`, `writes INTEGER`, `updated_at TEXT` |
| `praxis_ranking_entries` | `owner_ref TEXT`, `nickname TEXT`, `nickname_norm TEXT`, `season_key TEXT`, `season_xp INTEGER`, `level INTEGER`, `frame_id TEXT`, `joined_at TEXT`, `updated_at TEXT` |
| `praxis_support_requests` | `id TEXT`, `user_id TEXT`, `owner_ref TEXT`, `account_username TEXT`, `account_name TEXT`, `account_email TEXT`, `subject TEXT`, `message TEXT`, `status TEXT`, `created_day TEXT`, `created_at TEXT`, `resolved_at TEXT` |

</details>

### Histórico

| Tabela | Para que serve | Quem grava | Campos principais | Acesso no código |
| --- | --- | --- | --- | --- |
| `body_weight_logs` | Peso corporal por data. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `date`, `weight_kg`, `note` | Acervo |
| `food_items` | Catálogo de alimentos e nutrientes por porção. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `name`, `serving_grams`, `kcal` | Acervo |
| `food_logs` | Consumo alimentar registrado por dia e refeição. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `date`, `meal_slot`, `food_item_id`, `servings`, `kcal` | Acervo |
| `food_meal_items` | Alimentos, porções e ordem de uma refeição. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `meal_id`, `food_item_id`, `servings`, `sort_order` | Acervo |
| `food_meals` | Refeições salvas no catálogo pessoal. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `name`, `is_favorite`, `status` | Acervo |
| `nutrition_profile` | Perfil nutricional e metas diárias de ingestão. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `weight_kg`, `activity`, `goal`, `target_kcal` | Acervo |
| `nutrition_regimen_items` | Itens e horários da rotina de suplementos ou medicamentos. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `kind`, `name`, `dose_label`, `timing` | Acervo |
| `nutrition_regimen_logs` | Tomadas de cada item por dia. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `item_id`, `date`, `taken`, `note` | Acervo |
| `nutrition_water_logs` | Água registrada por data no módulo de nutrição. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `date`, `amount_ml`, `revision` | Acervo |
| `workout_day_exercises` | Prescrição dos exercícios que compõem um dia do programa. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `workout_day_id`, `exercise_id`, `position`, `target_sets` | Acervo |
| `workout_days` | Dias de treino e sua ordem no programa. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `program_id`, `name`, `day_type`, `position` | Acervo |
| `workout_exercises` | Catálogo de exercícios e sua forma de medição. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `name`, `muscle_group`, `equipment`, `tracking_type` | Acervo |
| `workout_programs` | Programas de treino e dia selecionado. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `name`, `is_active`, `current_day_id` | Acervo |
| `workout_session_exercises` | Exercícios efetivamente incluídos em uma sessão. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `session_id`, `exercise_id`, `position`, `target_sets` | Acervo |
| `workout_session_sets` | Séries realizadas, repetições, peso e duração. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `session_id`, `session_exercise_id`, `set_number`, `reps`, `weight_kg` | Acervo |
| `workout_sessions` | Sessões de treino com início, término e estado. | [Acervo do antigo módulo da Praxis, sem gravação pelas telas atuais.](../src/components/jota-fit/JotaFitRedirect.jsx) | `id`, `workout_program_id`, `status`, `started_at`, `completed_at` | Acervo |

<details>
<summary>Todas as colunas e tipos SQLite deste grupo</summary>

| Tabela | Colunas e tipos |
| --- | --- |
| `body_weight_logs` | `id TEXT`, `date TEXT`, `weight_kg REAL`, `note TEXT`, `created_at TEXT` |
| `food_items` | `id TEXT`, `name TEXT`, `brand TEXT`, `serving_label TEXT`, `serving_grams REAL`, `kcal REAL`, `protein_g REAL`, `carbs_g REAL`, `fat_g REAL`, `fiber_g REAL`, `is_favorite INTEGER`, `source TEXT`, `status TEXT`, `created_at TEXT`, `updated_at TEXT`, `barcode TEXT` |
| `food_logs` | `id TEXT`, `date TEXT`, `meal_slot TEXT`, `food_item_id TEXT`, `meal_id TEXT`, `name_snapshot TEXT`, `servings REAL`, `grams REAL`, `kcal REAL`, `protein_g REAL`, `carbs_g REAL`, `fat_g REAL`, `fiber_g REAL`, `note TEXT`, `source TEXT`, `created_at TEXT`, `quantity_basis_json TEXT` |
| `food_meal_items` | `id TEXT`, `meal_id TEXT`, `food_item_id TEXT`, `servings REAL`, `sort_order INTEGER` |
| `food_meals` | `id TEXT`, `name TEXT`, `notes TEXT`, `is_favorite INTEGER`, `status TEXT`, `created_at TEXT` |
| `nutrition_profile` | `id TEXT`, `sex TEXT`, `birth_year INTEGER`, `height_cm REAL`, `weight_kg REAL`, `activity TEXT`, `goal TEXT`, `target_kcal INTEGER`, `target_protein_g REAL`, `target_carbs_g REAL`, `target_fat_g REAL`, `target_fiber_g REAL`, `use_net_carbs INTEGER`, `updated_at TEXT`, `onboarding_done INTEGER` |
| `nutrition_regimen_items` | `id TEXT`, `kind TEXT`, `name TEXT`, `dose_label TEXT`, `timing TEXT`, `frequency TEXT`, `notes TEXT`, `sort_order INTEGER`, `status TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `nutrition_regimen_logs` | `id TEXT`, `item_id TEXT`, `date TEXT`, `taken INTEGER`, `note TEXT`, `created_at TEXT` |
| `nutrition_water_logs` | `date TEXT`, `amount_ml INTEGER`, `revision INTEGER`, `updated_at TEXT` |
| `workout_day_exercises` | `id TEXT`, `workout_day_id TEXT`, `exercise_id TEXT`, `position INTEGER`, `target_sets INTEGER`, `rep_min INTEGER`, `rep_max INTEGER`, `target_duration_seconds INTEGER`, `rest_seconds INTEGER`, `notes TEXT`, `created_at TEXT`, `updated_at TEXT`, `purpose TEXT`, `target_rir_min INTEGER`, `target_rir_max INTEGER`, `superset_group TEXT` |
| `workout_days` | `id TEXT`, `program_id TEXT`, `name TEXT`, `day_type TEXT`, `position INTEGER`, `estimated_duration_minutes INTEGER`, `notes TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `workout_exercises` | `id TEXT`, `name TEXT`, `category TEXT`, `muscle_group TEXT`, `equipment TEXT`, `tracking_type TEXT`, `instructions TEXT`, `is_custom INTEGER`, `status TEXT`, `created_at TEXT`, `updated_at TEXT`, `catalog_external_id TEXT`, `source TEXT`, `body_part TEXT`, `target_muscle TEXT`, `secondary_muscles_json TEXT`, `media_id TEXT`, `thumb_path TEXT`, `gif_path TEXT`, `attribution TEXT`, `instructions_json TEXT`, `equipment_key TEXT`, `is_bodyweight_default INTEGER`, `name_pt TEXT` |
| `workout_programs` | `id TEXT`, `name TEXT`, `description TEXT`, `is_active INTEGER`, `current_day_id TEXT`, `created_at TEXT`, `updated_at TEXT` |
| `workout_session_exercises` | `id TEXT`, `session_id TEXT`, `workout_day_exercise_id TEXT`, `exercise_id TEXT`, `exercise_name_snapshot TEXT`, `tracking_type TEXT`, `position INTEGER`, `target_sets INTEGER`, `rep_min INTEGER`, `rep_max INTEGER`, `target_duration_seconds INTEGER`, `rest_seconds INTEGER`, `notes TEXT`, `purpose TEXT`, `target_rir_min INTEGER`, `target_rir_max INTEGER`, `superset_group TEXT` |
| `workout_session_sets` | `id TEXT`, `session_id TEXT`, `session_exercise_id TEXT`, `set_number INTEGER`, `weight_kg REAL`, `reps INTEGER`, `duration_seconds INTEGER`, `distance_m REAL`, `notes TEXT`, `completed_at TEXT`, `created_at TEXT`, `updated_at TEXT`, `band_level TEXT`, `set_role TEXT`, `rir INTEGER`, `technical_quality TEXT`, `is_pr INTEGER`, `pr_type TEXT` |
| `workout_sessions` | `id TEXT`, `workout_program_id TEXT`, `workout_day_id TEXT`, `program_name_snapshot TEXT`, `workout_day_name_snapshot TEXT`, `status TEXT`, `started_at TEXT`, `completed_at TEXT`, `duration_seconds INTEGER`, `notes TEXT`, `created_at TEXT`, `updated_at TEXT`, `kind TEXT` |

</details>

<!-- docs-gen:fim tabelas -->
