# Rotas da Praxis

Conferido em 06/12/2026 na base `275f043`. O gerador lê o código das rotas, o roteador React e o menu. Rode `node scripts/docs-gen.mjs --rotas` para imprimir o inventário. O comando `npm run docs:check` compara o Markdown com a geração e com as operações que o Express monta numa cópia descartável da API. [Gerador](../scripts/docs-gen.mjs) · [Conferência das montagens](tests/conferir-montagens.mjs)

## Telas

A raiz mostra a apresentação para quem chega e o Hoje para quem já entrou. As entradas antigas de treino e alimentação abrem o Jota Fit, que tem login próprio. [Roteador](../src/App.jsx) · [Redirecionamento para o Jota Fit](../src/components/jota-fit/JotaFitRedirect.jsx)

<!-- docs-gen:inicio telas -->

| Caminho | Tela ou destino | Quando aparece |
| --- | --- | --- |
| `/pedir-acesso` | `RequestAccess` | Aplicativo |
| `/convite/:token` | `AcceptInvite` | Aplicativo |
| `/termos` | `TermsPage` | Aplicativo |
| `/privacidade` | `PrivacyPage` | Aplicativo |
| `*` | `PageNotFound` | Aplicativo |
| `/` | `Landing` | Entrada pública |
| `/entrar` | `Login` | Entrada pública |
| `/entrar` | Redireciona para `/` | Após entrar |
| `/conectar-ia/autorizar` | `ConnectAiConsent` | Entrada pública |
| `/` | `Dashboard` | Aplicativo |
| `/habitos-tarefas` | `HabitsTasks` | Aplicativo |
| `/habitos` | `HabitsTasks` | Aplicativo |
| `/tarefas` | `HabitsTasks` | Aplicativo |
| `/praxis-ia` | `PraxisIa` | Aplicativo |
| `/conexoes` | `Conexoes` | Aplicativo |
| `/ideias` | `Ideas` | Aplicativo |
| `/compras` | `Compras` | Aplicativo |
| `/financas` | `Financas` | Aplicativo |
| `/frentes` | `Projects` | Aplicativo |
| `/projetos` | Redireciona para `/frentes` | Aplicativo |
| `/crm` | `Crm` | Aplicativo |
| `/conteudo` | `Conteudo` | Aplicativo |
| `/negocios` | `Negocios` | Aplicativo |
| `/jota-fit/*` | `JotaFitRedirect` | Aplicativo |
| `/treinos` | `JotaFitRedirect` | Aplicativo |
| `/nutricao` | `JotaFitRedirect` | Aplicativo |
| `/foco` | `Focus` | Aplicativo |
| `/metas` | `Goals` | Aplicativo |
| `/rituais` | Redireciona para `/habitos-tarefas?tab=habits` | Aplicativo |
| `/historico` | `History` | Aplicativo |
| `/configuracoes` | `Settings` | Aplicativo |
| `/assinatura` | `Subscription` | Aplicativo |
| `/captura` | `VoiceCapture` | Aplicativo |
| `/compartilhar` | `ShareCapture` | Aplicativo |
| `/capturas` | `CaptureInbox` | Aplicativo |
| `/conquistas` | `Achievements` | Aplicativo |
| `/revisao-semanal` | `WeeklyReview` | Aplicativo |
| `/mais` | Redireciona para `/` | Aplicativo |
| `/perfil` | `Profile` | Aplicativo |
| `/ajuda` | `Help` | Aplicativo |
| `*` | `PageNotFound` | Aplicativo |

<!-- docs-gen:fim telas -->

## Menu

O menu lateral junta as opções principais às ferramentas. O celular tem uma barra própria e abre o restante pelo cabeçalho. A rota de capturas também pode ser aberta por link direto. [Itens e condições](../src/lib/praxisNav.js) · [Menu lateral](../src/components/layout/Sidebar.jsx) · [Barra do celular](../src/components/layout/MobileBottomNav.jsx)

<!-- docs-gen:inicio menu -->

| Grupo | Item | Caminho | Destino externo ou condição |
| --- | --- | --- | --- |
| Menu principal | Hoje | `/` |  |
| Menu principal | Hábitos e tarefas | `/habitos-tarefas` |  |
| Menu principal | Modo Foco | `/foco` |  |
| Menu principal | Revisar | `/revisao-semanal` |  |
| Barra do celular | Hoje | `/` |  |
| Barra do celular | Hábitos | `/habitos` |  |
| Barra do celular | Tarefas | `/tarefas` |  |
| Barra do celular | Finanças | `/financas` |  |
| Ferramentas | Negócios | `/negocios` |  |
| Ferramentas | CRM | `/crm` |  |
| Ferramentas | Conteúdo | `/conteudo` |  |
| Ferramentas | Frentes | `/frentes` |  |
| Ferramentas | Finanças | `/financas` |  |
| Ferramentas | Metas | `/metas` |  |
| Ferramentas | Ideias | `/ideias` |  |
| Ferramentas | Compras | `/compras` |  |
| Ferramentas | Histórico | `/historico` |  |
| Ferramentas | PraxIA | `/praxis-ia` |  |
| Ferramentas | Jota Fit | `/jota-fit` | `https://jota-fit.web.app` |
| Ferramentas | Conquistas | `/conquistas` | Com conquista desbloqueada |
| Ferramentas | Configurações | `/configuracoes` |  |
| Ferramentas | Perfil | `/perfil` |  |
| Ferramentas | Ajuda | `/ajuda` |  |

<!-- docs-gen:fim menu -->

## API

Cada linha combina método e caminho registrados no Express. A coluna de acesso considera o login web ativo. A sessão vem do cookie do navegador. A chave de agente identifica o escopo do titular. Nas linhas com nomes entre parênteses, a chave exige também o autor em `X-Praxis-Actor`. Nas linhas de Conteúdo, “sessão do titular” é a conta legada do João. [Montagens](../api/server.js) · [Autenticação](../api/praxisAuth.js) · [Matriz de Negócios e CRM](../api/services/business/permissions.js) · [Permissões de Conteúdo](../api/services/content/permissions.js)

A sessão de outra conta recebe uma lista vazia em `GET /api/calendar/today`. O webhook de captura usa a credencial própria. Todas as rotas de push exigem sessão e a configuração VAPID do servidor. [Agenda por dono](../api/server.js) · [Webhook](../api/routes/captures.js) · [Push](../api/routes/push.js)

Nas integrações financeiras, `POST /api/finance/ingest/pluggy` aceita a sessão do titular ou a chave com `X-Praxis-Actor: midas`. `POST /api/finance/sync` aceita a sessão do titular ou a chave com `X-Praxis-Actor: pierre`; o corpo não define o autor.

<!-- docs-gen:inicio api -->

| Método | Caminho | Acesso com login web ativo | Arquivo |
| --- | --- | --- | --- |
| GET | `/.well-known/oauth-authorization-server` | Sem sessão | [api/routes/wellKnown.js](../api/routes/wellKnown.js) |
| GET | `/.well-known/oauth-protected-resource` | Sem sessão | [api/routes/wellKnown.js](../api/routes/wellKnown.js) |
| GET | `/.well-known/oauth-protected-resource/api/mcp` | Sem sessão | [api/routes/wellKnown.js](../api/routes/wellKnown.js) |
| GET | `/.well-known/openid-configuration` | Sem sessão | [api/routes/wellKnown.js](../api/routes/wellKnown.js) |
| GET | `/api/access/founders` | Sessão obrigatória | [api/routes/access.js](../api/routes/access.js) |
| DELETE | `/api/access/founders/:id` | Sessão obrigatória | [api/routes/access.js](../api/routes/access.js) |
| GET | `/api/access/invites` | Sessão obrigatória | [api/routes/access.js](../api/routes/access.js) |
| POST | `/api/access/invites` | Sessão obrigatória | [api/routes/access.js](../api/routes/access.js) |
| DELETE | `/api/access/invites/:id` | Sessão obrigatória | [api/routes/access.js](../api/routes/access.js) |
| GET | `/api/access/requests` | Sessão obrigatória | [api/routes/access.js](../api/routes/access.js) |
| DELETE | `/api/access/requests/:id` | Sessão obrigatória | [api/routes/access.js](../api/routes/access.js) |
| POST | `/api/auth/access-request` | Sem sessão | [api/routes/portaPublic.js](../api/routes/portaPublic.js) |
| DELETE | `/api/auth/account` | Sessão ou chave de agente | [api/routes/account.js](../api/routes/account.js) |
| GET | `/api/auth/config` | Sem sessão | [api/praxisAuth.js](../api/praxisAuth.js) |
| POST | `/api/auth/demo` | Sem sessão | [api/routes/portaPublic.js](../api/routes/portaPublic.js) |
| POST | `/api/auth/firebase` | Sem sessão | [api/routes/account.js](../api/routes/account.js) |
| GET | `/api/auth/identities` | Sessão ou chave de agente | [api/routes/account.js](../api/routes/account.js) |
| DELETE | `/api/auth/identities/firebase` | Sessão ou chave de agente | [api/routes/account.js](../api/routes/account.js) |
| POST | `/api/auth/identities/firebase` | Sessão ou chave de agente | [api/routes/account.js](../api/routes/account.js) |
| GET | `/api/auth/invite/:token` | Sem sessão | [api/routes/portaPublic.js](../api/routes/portaPublic.js) |
| POST | `/api/auth/invite/:token/accept` | Sem sessão | [api/routes/portaPublic.js](../api/routes/portaPublic.js) |
| POST | `/api/auth/login` | Sem sessão prévia, exige senha | [api/praxisAuth.js](../api/praxisAuth.js) |
| POST | `/api/auth/logout` | Sem sessão | [api/praxisAuth.js](../api/praxisAuth.js) |
| GET | `/api/auth/me` | Sessão obrigatória | [api/praxisAuth.js](../api/praxisAuth.js) |
| POST | `/api/auth/onboarding` | Sessão obrigatória | [api/praxisAuth.js](../api/praxisAuth.js) |
| POST | `/api/auth/terms` | Sessão ou chave de agente | [api/routes/account.js](../api/routes/account.js) |
| POST | `/api/billing/cancel` | Sessão ou chave de agente | [api/routes/billing.js](../api/routes/billing.js) |
| POST | `/api/billing/change` | Sessão ou chave de agente | [api/routes/billing.js](../api/routes/billing.js) |
| POST | `/api/billing/checkout` | Sessão ou chave de agente | [api/routes/billing.js](../api/routes/billing.js) |
| GET | `/api/billing/payments` | Sessão ou chave de agente | [api/routes/billing.js](../api/routes/billing.js) |
| GET | `/api/billing/plans` | Sessão ou chave de agente | [api/routes/billing.js](../api/routes/billing.js) |
| GET | `/api/billing/reconciliation` | Sessão ou chave de agente | [api/routes/billing.js](../api/routes/billing.js) |
| GET | `/api/billing/subscription` | Sessão ou chave de agente | [api/routes/billing.js](../api/routes/billing.js) |
| POST | `/api/billing/webhook/asaas` | Sem sessão | [api/server.js](../api/server.js) |
| GET | `/api/business/activity` | Sessão ou chave de agente | [api/routes/business.js](../api/routes/business.js) |
| GET | `/api/business/clients` | Sessão ou chave de agente | [api/routes/business.js](../api/routes/business.js) |
| POST | `/api/business/clients` | Sessão ou chave de agente (ana, alfred) | [api/routes/business.js](../api/routes/business.js) |
| GET | `/api/business/clients/:id` | Sessão ou chave de agente | [api/routes/business.js](../api/routes/business.js) |
| PATCH | `/api/business/clients/:id` | Sessão ou chave de agente (ana, alfred) | [api/routes/business.js](../api/routes/business.js) |
| GET | `/api/business/deals` | Sessão ou chave de agente | [api/routes/business.js](../api/routes/business.js) |
| POST | `/api/business/deals` | Sessão ou chave de agente (ana, alfred) | [api/routes/business.js](../api/routes/business.js) |
| GET | `/api/business/deals/:id` | Sessão ou chave de agente | [api/routes/business.js](../api/routes/business.js) |
| PATCH | `/api/business/deals/:id` | Sessão ou chave de agente (ana, alfred, midas, seneca), conforme os campos | [api/routes/business.js](../api/routes/business.js) |
| POST | `/api/business/deals/:id/stage` | Sessão ou chave de agente (ana, alfred) | [api/routes/business.js](../api/routes/business.js) |
| GET | `/api/business/events` | Sessão ou chave de agente | [api/routes/business.js](../api/routes/business.js) |
| POST | `/api/business/events` | Sessão ou chave de agente (ana, alfred, midas, argos, seneca, athena), conforme o tipo e a categoria | [api/routes/business.js](../api/routes/business.js) |
| GET | `/api/business/money/costs` | Sessão ou chave de agente | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| PUT | `/api/business/money/costs/:id/allocations` | Sessão ou chave de agente (midas) | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| GET | `/api/business/money/goal` | Sessão ou chave de agente | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| PUT | `/api/business/money/goal` | Sessão | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| POST | `/api/business/money/ingest/midas` | Sessão ou chave de agente (midas) | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| GET | `/api/business/money/receivables` | Sessão ou chave de agente | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| POST | `/api/business/money/receivables` | Sessão | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| POST | `/api/business/money/receivables/:id/receive` | Sessão | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| GET | `/api/business/money/summary` | Sessão ou chave de agente | [api/routes/businessMoney.js](../api/routes/businessMoney.js) |
| GET | `/api/business/overview` | Sessão ou chave de agente | [api/routes/business.js](../api/routes/business.js) |
| GET | `/api/calendar/today` | Sessão ou chave de agente | [api/server.js](../api/server.js), [api/lib/calendarSync.js](../api/lib/calendarSync.js) |
| GET | `/api/captures` | Sessão ou chave de agente | [api/routes/captures.js](../api/routes/captures.js) |
| POST | `/api/captures` | Sessão ou chave de agente | [api/server.js](../api/server.js), [api/routes/captures.js](../api/routes/captures.js) |
| GET | `/api/captures/:id` | Sessão ou chave de agente | [api/routes/captures.js](../api/routes/captures.js) |
| PATCH | `/api/captures/:id` | Sessão ou chave de agente | [api/routes/captures.js](../api/routes/captures.js) |
| POST | `/api/captures/:id/retry` | Sessão ou chave de agente | [api/server.js](../api/server.js), [api/routes/captures.js](../api/routes/captures.js) |
| GET | `/api/captures/pending-count` | Sessão ou chave de agente | [api/routes/captures.js](../api/routes/captures.js) |
| POST | `/api/captures/text` | Sessão ou chave de agente | [api/routes/captures.js](../api/routes/captures.js) |
| GET | `/api/categories` | Sessão ou chave de agente | [api/routes/ops.js](../api/routes/ops.js) |
| GET | `/api/content/cards` | Sessão ou chave de agente | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards` | Sessão do titular ou chave de agente (iris, athena, ana, ia) | [api/routes/content.js](../api/routes/content.js) |
| GET | `/api/content/cards/:id` | Sessão ou chave de agente | [api/routes/content.js](../api/routes/content.js) |
| PATCH | `/api/content/cards/:id` | Sessão do titular ou chave de agente (iris, athena, ana, ia) | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/approve` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/draft` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/draft/accept` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/draft/discard` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/move` | Sessão do titular ou chave de agente (iris, athena, ana, ia). `produzido` exige chave de agente (athena). `publicado` exige sessão do titular ou chave de agente (iris, athena) | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/quick-result` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/reject` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/remind` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/request-adjustment` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/result` | Sessão do titular ou chave de agente (iris, athena) | [api/routes/content.js](../api/routes/content.js) |
| POST | `/api/content/cards/:id/simple-stage` | Sessão do titular | [api/routes/content.js](../api/routes/content.js) |
| GET | `/api/crm/accounts` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/accounts` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/accounts/:id` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| PATCH | `/api/crm/accounts/:id` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| PUT | `/api/crm/accounts/:id/biz-client` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/accounts/:id/contacts` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| PUT | `/api/crm/accounts/:id/next-action` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/accounts/:id/next-action/done` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/accounts/:id/notes` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/campaigns` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/campaigns` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/campaigns/:id` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| PATCH | `/api/crm/campaigns/:id` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/campaigns/:id/cancel` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/campaigns/:id/enqueue` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/campaigns/:id/items/:itemId/reconcile` | Sessão obrigatória | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/campaigns/:id/pause` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/campaigns/:id/preview` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/campaigns/:id/resume` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/campaigns/preview` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| DELETE | `/api/crm/contacts/:id` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| PATCH | `/api/crm/contacts/:id` | Sessão ou chave de agente (ana, alfred, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/counts` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/dispatch/health` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/goals` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/import` | Chave de agente (ana, atlas) | [api/routes/crm.js](../api/routes/crm.js) |
| POST | `/api/crm/inbound` | Chave Bearer de agente (whatsapp-control) | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/radar` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/crm/summary` | Sessão ou chave de agente | [api/routes/crm.js](../api/routes/crm.js) |
| GET | `/api/export` | Sessão obrigatória | [api/routes/ops.js](../api/routes/ops.js) |
| GET | `/api/finance/accounts` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/accounts` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/accounts/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/balances` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/balances` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/budgets` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PUT | `/api/finance/budgets` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/coverage` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/debts` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/debts` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/debts/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/debts/:id/pay` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/fixed` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/fixed` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/fixed-confirmations` | Sessão ou chave de agente | [api/finance.fixed-confirmation.candidate.mjs](../api/finance.fixed-confirmation.candidate.mjs) |
| POST | `/api/finance/fixed-confirmations` | Sessão ou chave de agente | [api/finance.fixed-confirmation.candidate.mjs](../api/finance.fixed-confirmation.candidate.mjs) |
| POST | `/api/finance/fixed-confirmations/preview` | Sessão ou chave de agente | [api/finance.fixed-confirmation.candidate.mjs](../api/finance.fixed-confirmation.candidate.mjs) |
| DELETE | `/api/finance/fixed/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/fixed/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| DELETE | `/api/finance/fixed/:id/paid` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/fixed/:id/paid` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/goals` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/goals` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/goals/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/ingest/pluggy` | Sessão ou chave de agente (midas) | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/insights` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/installments` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/installments` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| DELETE | `/api/finance/installments/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/installments/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/month` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/overview` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/pending` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/settings` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/settings` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/subscriptions` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/subscriptions` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| DELETE | `/api/finance/subscriptions/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/subscriptions/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/sync` | Sessão do titular ou chave de agente | [api/server.js](../api/server.js), [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/sync/last` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/finance/transactions` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| POST | `/api/finance/transactions` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| PATCH | `/api/finance/transactions/:id` | Sessão ou chave de agente | [api/routes/finance.js](../api/routes/finance.js) |
| GET | `/api/focus` | Sessão ou chave de agente | [api/routes/focus.js](../api/routes/focus.js) |
| POST | `/api/focus` | Sessão ou chave de agente | [api/routes/focus.js](../api/routes/focus.js) |
| DELETE | `/api/focus/:id` | Sessão ou chave de agente | [api/routes/focus.js](../api/routes/focus.js) |
| GET | `/api/focus/daily` | Sessão ou chave de agente | [api/routes/focus.js](../api/routes/focus.js) |
| GET | `/api/focus/stats` | Sessão ou chave de agente | [api/routes/focus.js](../api/routes/focus.js) |
| GET | `/api/gamification` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| POST | `/api/gamification/add-xp` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| POST | `/api/gamification/check-achievements` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| PUT | `/api/gamification/featured-achievements` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| DELETE | `/api/gamification/ranking` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| GET | `/api/gamification/ranking` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| POST | `/api/gamification/ranking/join` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| GET | `/api/gamification/shop` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| POST | `/api/gamification/shop/buy` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| POST | `/api/gamification/shop/equip` | Sessão ou chave de agente | [api/routes/gamification.js](../api/routes/gamification.js) |
| GET | `/api/goals` | Sessão ou chave de agente | [api/routes/goals.js](../api/routes/goals.js) |
| POST | `/api/goals` | Sessão ou chave de agente | [api/routes/goals.js](../api/routes/goals.js) |
| DELETE | `/api/goals/:id` | Sessão ou chave de agente | [api/routes/goals.js](../api/routes/goals.js) |
| GET | `/api/goals/:id` | Sessão ou chave de agente | [api/routes/goals.js](../api/routes/goals.js) |
| PUT | `/api/goals/:id` | Sessão ou chave de agente | [api/routes/goals.js](../api/routes/goals.js) |
| GET | `/api/habit-logs` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| POST | `/api/habit-logs` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| DELETE | `/api/habit-logs/:id` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| GET | `/api/habits` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| POST | `/api/habits` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| DELETE | `/api/habits/:id` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| PUT | `/api/habits/:id` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| PATCH | `/api/habits/:id/children` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| GET | `/api/habits/:id/streak` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| PATCH | `/api/habits/reorder` | Sessão ou chave de agente | [api/routes/habits.js](../api/routes/habits.js) |
| GET | `/api/health` | Sem sessão | [api/routes/ops.js](../api/routes/ops.js) |
| POST | `/api/ideas/:id/to-task` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| POST | `/api/infra/ingest/argos` | Sessão ou chave de agente (argos) | [api/routes/infra.js](../api/routes/infra.js) |
| GET | `/api/infra/monitors` | Sessão ou chave de agente | [api/routes/infra.js](../api/routes/infra.js) |
| PATCH | `/api/infra/monitors/:key` | Sessão ou chave de agente (ana, alfred) | [api/routes/infra.js](../api/routes/infra.js) |
| GET | `/api/infra/monitors/:key/readings` | Sessão ou chave de agente | [api/routes/infra.js](../api/routes/infra.js) |
| GET | `/api/infra/overview` | Sessão ou chave de agente | [api/routes/infra.js](../api/routes/infra.js) |
| GET | `/api/insights/avoidance` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| GET | `/api/insights/best-hours` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| GET | `/api/insights/correlation` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| GET | `/api/insights/day-streak` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| GET | `/api/insights/weekly` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| GET | `/api/insights/year-map` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| DELETE | `/api/mcp` | Sem sessão | [api/routes/mcp.js](../api/routes/mcp.js) |
| GET | `/api/mcp` | Sem sessão | [api/routes/mcp.js](../api/routes/mcp.js) |
| POST | `/api/mcp` | Token OAuth da IA conectada | [api/routes/mcp.js](../api/routes/mcp.js) |
| GET | `/api/oauth/authorize` | Sem sessão | [api/routes/oauth.js](../api/routes/oauth.js) |
| GET | `/api/oauth/connections` | Sessão obrigatória | [api/routes/oauth.js](../api/routes/oauth.js) |
| DELETE | `/api/oauth/connections/:clientId` | Sessão obrigatória | [api/routes/oauth.js](../api/routes/oauth.js) |
| GET | `/api/oauth/connections/test` | Sessão obrigatória | [api/routes/oauth.js](../api/routes/oauth.js) |
| POST | `/api/oauth/register` | Sem sessão | [api/routes/oauth.js](../api/routes/oauth.js) |
| GET | `/api/oauth/requests/:id` | Sessão obrigatória | [api/routes/oauth.js](../api/routes/oauth.js) |
| POST | `/api/oauth/requests/:id/decision` | Sessão obrigatória | [api/routes/oauth.js](../api/routes/oauth.js) |
| POST | `/api/oauth/revoke` | Sem sessão | [api/routes/oauth.js](../api/routes/oauth.js) |
| POST | `/api/oauth/token` | Sem sessão | [api/routes/oauth.js](../api/routes/oauth.js) |
| GET | `/api/ops/agent-board` | Sessão ou chave de agente | [api/routes/ops.js](../api/routes/ops.js) |
| GET | `/api/ops/backup-meta` | Sessão ou chave de agente | [api/routes/ops.js](../api/routes/ops.js) |
| GET | `/api/ops/governance` | Sessão ou chave de agente | [api/routes/ops.js](../api/routes/ops.js) |
| POST | `/api/parse-voice` | Sessão ou chave de agente | [api/routes/parseVoice.js](../api/routes/parseVoice.js) |
| POST | `/api/praxia/ask` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| POST | `/api/praxia/chat` | Sessão obrigatória | [api/routes/praxiaChat.js](../api/routes/praxiaChat.js) |
| POST | `/api/praxia/confront` | Sessão ou chave de agente | [api/routes/insights.js](../api/routes/insights.js) |
| GET | `/api/praxia/usage` | Sessão ou chave de agente | [api/routes/praxiaUsage.js](../api/routes/praxiaUsage.js) |
| GET | `/api/praxia/usage/owners` | Sessão ou chave de agente | [api/routes/praxiaUsage.js](../api/routes/praxiaUsage.js) |
| GET | `/api/projects` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| POST | `/api/projects` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| GET | `/api/projects/:id` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| PATCH | `/api/projects/:id` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| POST | `/api/projects/:id/complete-next-step` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| GET | `/api/projects/:id/updates` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| POST | `/api/projects/:id/updates` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| PUT | `/api/projects/guidance/:date` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| GET | `/api/projects/guidance/today` | Sessão ou chave de agente | [api/routes/projects.js](../api/routes/projects.js) |
| GET | `/api/purchases` | Sessão ou chave de agente | [api/routes/purchases.js](../api/routes/purchases.js) |
| POST | `/api/purchases` | Sessão ou chave de agente | [api/routes/purchases.js](../api/routes/purchases.js) |
| DELETE | `/api/purchases/:id` | Sessão ou chave de agente | [api/routes/purchases.js](../api/routes/purchases.js) |
| PATCH | `/api/purchases/:id` | Sessão ou chave de agente | [api/routes/purchases.js](../api/routes/purchases.js) |
| PUT | `/api/push/preferences` | Sessão obrigatória | [api/routes/push.js](../api/routes/push.js) |
| GET | `/api/push/public-key` | Sessão obrigatória | [api/routes/push.js](../api/routes/push.js) |
| GET | `/api/push/status` | Sessão obrigatória | [api/routes/push.js](../api/routes/push.js) |
| DELETE | `/api/push/subscriptions` | Sessão obrigatória | [api/routes/push.js](../api/routes/push.js) |
| POST | `/api/push/subscriptions` | Sessão obrigatória | [api/routes/push.js](../api/routes/push.js) |
| POST | `/api/push/test` | Sessão obrigatória | [api/routes/push.js](../api/routes/push.js) |
| GET | `/api/review/summary` | Sessão ou chave de agente | [api/routes/weeklyReviews.js](../api/routes/weeklyReviews.js) |
| GET | `/api/rituals` | Sessão ou chave de agente | [api/routes/rituals.js](../api/routes/rituals.js) |
| GET | `/api/rituals/:id` | Sessão ou chave de agente | [api/routes/rituals.js](../api/routes/rituals.js) |
| GET | `/api/rituals/:id/progress` | Sessão ou chave de agente | [api/routes/rituals.js](../api/routes/rituals.js) |
| GET | `/api/search` | Sessão ou chave de agente | [api/routes/search.js](../api/routes/search.js) |
| GET | `/api/support/config` | Sessão obrigatória | [api/routes/support.js](../api/routes/support.js) |
| GET | `/api/support/requests` | Sessão obrigatória | [api/routes/support.js](../api/routes/support.js) |
| POST | `/api/support/requests` | Sessão obrigatória | [api/routes/support.js](../api/routes/support.js) |
| POST | `/api/support/requests/:id/resolve` | Sessão obrigatória | [api/routes/support.js](../api/routes/support.js) |
| GET | `/api/tasks` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| POST | `/api/tasks` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| DELETE | `/api/tasks/:id` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| GET | `/api/tasks/:id` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| PUT | `/api/tasks/:id` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| GET | `/api/tasks/:id/checklist` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| POST | `/api/tasks/:id/checklist` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| DELETE | `/api/tasks/:id/checklist/:itemId` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| PATCH | `/api/tasks/:id/checklist/:itemId` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| PATCH | `/api/tasks/:id/checklist/reorder` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| POST | `/api/tasks/:id/not-today` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| PATCH | `/api/tasks/reorder` | Sessão ou chave de agente | [api/routes/tasks.js](../api/routes/tasks.js) |
| GET | `/api/today/summary` | Sessão ou chave de agente | [api/routes/today.js](../api/routes/today.js) |
| POST | `/api/transcribe` | Sessão ou chave de agente | [api/routes/captures.js](../api/routes/captures.js) |
| GET | `/api/user/settings` | Sessão ou chave de agente | [api/routes/settings.js](../api/routes/settings.js) |
| PUT | `/api/user/settings` | Sessão ou chave de agente | [api/routes/settings.js](../api/routes/settings.js) |
| POST | `/api/webhooks/capture-text` | Credencial do webhook | [api/routes/captures.js](../api/routes/captures.js) |
| GET | `/api/weekly-reviews` | Sessão ou chave de agente | [api/routes/weeklyReviews.js](../api/routes/weeklyReviews.js) |
| POST | `/api/weekly-reviews` | Sessão ou chave de agente | [api/routes/weeklyReviews.js](../api/routes/weeklyReviews.js) |
| DELETE | `/api/weekly-reviews/:id` | Sessão ou chave de agente | [api/routes/weeklyReviews.js](../api/routes/weeklyReviews.js) |
| GET | `/api/weekly-reviews/current` | Sessão ou chave de agente | [api/routes/weeklyReviews.js](../api/routes/weeklyReviews.js) |
| GET | `/api/wellness` | Sessão ou chave de agente | [api/routes/wellness.js](../api/routes/wellness.js) |
| POST | `/api/wellness` | Sessão ou chave de agente | [api/routes/wellness.js](../api/routes/wellness.js) |

<!-- docs-gen:fim api -->

## Contratos do sprint

- **Conteúdo.** `GET /api/content/cards` recebe os filtros opcionais `profile`, `stage`, `owner` e `format`. Devolve `cards` e `can_create`. A ficha inclui ações disponíveis e histórico. Criação e lembrete devolvem 201. As edições e decisões do fluxo recebem `expected_revision` e devolvem a peça atualizada. O lembrete recebe apenas data e hora e devolve a tarefa. Os corpos e códigos de cada operação estão no [guia dos agentes de Conteúdo](CONTEUDO-AGENTES.md#etapas-e-contrato-http).
- **Exportação.** `GET /api/export` recebe o cookie de sessão e devolve um anexo JSON com `format_version`, `exported_at`, `owner` e `tables`. O dono vem da sessão. A resposta leva `Cache-Control: private, no-store`. Sem sessão, a API responde 401. Com chave de agente, responde 403. [Rota](../api/routes/ops.js) · [Prova por conta](../e2e/backup-exportacao.spec.js)
- **Estado do backup.** `GET /api/ops/backup-meta` recebe uma consulta sem corpo. Devolve `daily_snapshots`, `cron_hint` e `last`, que pode ser nulo. O último registro traz data, verificação e motivo quando houve falha. A API calcula `stale` após 36 horas do último sucesso ou da data disponível. Contagens do principal e caminhos são restritos ao titular. [Leitura dos metadados](../api/routes/ops.js)
- **Revisão.** `GET /api/review/summary` aceita `period` (`week` ou `month`), `date` (AAAA-MM-DD) e `source` opcional (`habits`, `focus`, `tasks`, `wellness`, `xp`, `goals`, `crm`, `business`, `content`). O padrão é a semana da data atual em Fortaleza. Devolve `period`, os limites inclusivos `current` e `previous`, e `blocks`, por área. Um bloco sem dado traz valor nulo e motivo. Uma falha fica no bloco da resposta agregada. Se a consulta pedir só a área que falhou, recebe 503. Parâmetro inválido dá 400. [Rota](../api/routes/weeklyReviews.js) · [Resumo](../api/services/reviewSummary.js)
