# Praxis: Inventário de Capacidades e Roadmap de MCP Remoto

Documento de arquitetura técnica da plataforma Praxis, cobrindo o catálogo de capacidades por domínio, postura atual de segurança, alinhamento com a camada dual de persistência (`SQLite` + `Firestore`) e o desenho recomendado para o **servidor MCP remoto próprio da Praxis**.

---

## 1. Postura Atual de Autenticação e Limites Conhecidos

Atualmente a API da Praxis (`api/server.js` e `api/praxisAuth.js`) opera com dois modos de acesso:

1. **Sessão humana (navegador):** cookie `praxis_sid` (`HttpOnly`, `SameSite=Lax`, `Secure` em produção), resolvendo o escopo do usuário (`legacy_owner`, conta beta ou conta `is_demo` isolada em `<PRAXIS_DATA_DIR>/users/<id>.db`).
2. **Automação de agentes (`shared_key_declared_actor`):** chave compartilhada `FORJA_API_KEY` (sempre vinculada ao escopo `LEGACY_OWNER`) combinada com o cabeçalho declarativo `X-Praxis-Actor`.

### Fronteiras com aprovação humana obrigatória no servidor (`human_approval_enforced`)

Mesmo com a chave de agente válida, o servidor **bloqueia** operações sensíveis que exigem sessão humana real:

- **`content.review`:** aprovar, reprovar ou pedir ajuste em peças editoriais (`POST /api/content/cards/:id/{approve,reject,request-adjustment}`).
- **`crm.dispatch.real`:** iniciar ou retomar campanhas em modo real de WhatsApp (`POST /api/crm/campaigns/:id/{enqueue,resume}` com `mode='real'`) e reconciliar itens incertos (`reconcile`).
- **`business.deal.confirm`:** marcar `money_confirmed = 1` em negócios (`403 money_confirm_forbidden`).
- **`ops.export`:** exportar todos os dados da conta (`GET /api/export` exige `req.praxisAuth.type === 'session'`).
- **`finance.budgets.remove`:** remover limite de orçamento com `monthly_limit: null` exige sessão humana.

### Limitação estrutural assumida na fase atual

Com chave compartilhada (`shared_key_declared_actor`), a matriz `api/services/business/permissions.js` e `api/services/content/permissions.js` organiza a operação e previne erros acidentais entre agentes, mas **não constitui autenticação criptográfica individual por agente**. A migração para um MCP remoto próprio resolve exatamente essa lacuna.

---

## 2. Inventário Completo de Capacidades por Domínio

Legenda de elegibilidade MCP:
- **V1 (Pessoal controlado):** entra na primeira versão do MCP remoto da Praxis (leitura rica + escritas reversíveis de baixo risco + prévia/dry-run).
- **V2 (Comercial / Avançado):** entra após OAuth 2.1 multiusuário, auditoria por principal e fluxo explícito de confirmação humana.
- **Restrito (Sessão humana):** nunca exposto como escrita direta autônoma via MCP sem confirmação interativa fora da banda.

Coluna de permissão: os escopos (`routine:read/write`, `finance:read`, `insights:read` e afins) são a proposta para o MCP e não existem no código. Hoje a chave `FORJA_API_KEY` dá acesso total à conta do titular; só as matrizes de negócios, dinheiro, infra, CRM e conteúdo conferem o ator declarado.

| Domínio | Capacidade | Módulo de Serviço / Rota | Objetivo | Entrada / Saída Principal | Permissão necessária (escopo proposto para o MCP) | Risco | Aprovação Humana | Estratégia de Idempotência | Elegibilidade MCP |
|---|---|---|---|---|---|---|---|---|---|
| **Rotina / Tarefas** | Listar, criar, concluir e reabrir tarefas | `api/services/routine/tasks.js` · `api/routes/tasks.js` | Gestão do dia, bloco Agora, recorrência e desfecho honesto | Query de data/status ou payload de tarefa -> tarefa + `xp_sync` + `next_occurrence` | Sessão ou chave (`routine:read/write`) | Baixo | Não | Transação atômica; dedupe de título/data na criação (`409`); estorno reversível de XP | **V1** |
| **Rotina / Tarefas** | Desfecho do dia (`day_outcome`) e virada automática | `api/services/routine/dayRollover.js` | Marcar tarefa como "não hoje" ou fechar recorrentes vencidas | `id`, `outcome` -> tarefa atualizada sem XP | Sessão ou chave (`routine:write`) | Baixo | Não | Idempotente por `(task_id, day_outcome_date)` | **V1** |
| **Hábitos** | Listar hábitos, rotinas compostas e registrar marcação/quantidade | `api/services/routine/habits.js` · `api/routes/habits.js` | Acompanhar consistência diária, streaks, quantitativos e contadores `since` | `habit_id`, `date`, `outcome`, `value` -> log + streak recalculado | Sessão ou chave (`routine:read/write`) | Baixo | Não | Upsert por chave natural `(habit_id, date)` | **V1** |
| **Foco** | Registrar e consultar sessões de foco e estatísticas | `api/services/routine/focusWellness.js` · `api/routes/focus.js` | Medir blocos de concentração profunda e meta semanal | `task_id`, `duration_seconds`, `date` -> sessão + totais | Sessão ou chave (`routine:read/write`) | Baixo | Não | ID determinístico ou `request_id` na camada MCP | **V1** |
| **Metas** | Gerenciar metas e vínculos com tarefas/hábitos | `api/services/routine/goals.js` · `api/routes/goals.js` | Acompanhar objetivos de curto/médio/longo prazo com progresso real | Título, prazo, `manual_progress` -> meta com progresso calculado | Sessão ou chave (`routine:read/write`) | Baixo | Não | Patch idempotente por `id` | **V1** |
| **Ideias** | Capturar ideias e promover para tarefa | `api/services/routine/tasks.js` (`POST /api/ideas/:id/to-task`) | Caixa de ideias separada da execução diária | `id`, data/horário -> nova tarefa + `idea_status='virou_tarefa'` | Sessão ou chave (`routine:write`) | Baixo | Não | Bloqueia promoção dupla (`409 Idea already promoted`) | **V1** |
| **Compras** | Gerenciar lista de desejos e compras por horizonte | `api/services/purchases.js` · `api/routes/purchases.js` | Organizar compras de curto, médio e longo prazo | Título, horizonte, status, estimativa -> item persistido | Sessão ou chave (`routine:read/write`) | Baixo | Não | Patch idempotente por `id` | **V1** |
| **Finanças** | Consultar visão geral, mês, insights e cobertura de extrato | `api/services/finance/reads.js` · `api/routes/finance.js` | Ler saldo disponível, `safe_to_spend`, faturas, vencimentos e frescor | `month`, `entity` (`pf`/`pj`) -> retrato financeiro consolidado | Sessão ou chave (`finance:read`) | Médio (privacidade) | Não | Leitura pura idempotente | **V1 (leitura)** |
| **Finanças** | Lançar gasto/receita, confirmar fixa e baixar dívida | `api/services/finance/ledger.js` · `api/services/finance/records.js` | Registrar movimentações manuais e baixas conciliadas | Payload + `Idempotency-Key`/`intent_key` -> lançamento/baixa único | Sessão ou chave (`finance:write`) | Alto | Sim para confirmação de fatura (`preview_hash` + `confirmed_by_user`) | Chave `intent_key` única em `finance_transactions` e `finance_payments` | **V1 (com preview)** / **V2** |
| **Finanças** | Ingestão bancária Pluggy | `api/services/finance/ingest.js` (`POST /api/finance/ingest/pluggy`) | Atualizar saldos, cartões e pendentes via Open Finance | Pacote JSON normalizado -> contagens atualizadas | Sessão do titular ou `midas` (`403 demo_blocked` em demo) | Alto | Não (fonte técnica confiável; respeita `locked=1`) | Dedupe por `external_id` e upsert por conta | **V2 (conector dedicado)** |
| **Negócios (Controle de Missão)** | Consultar overview, clientes, negócios, dinheiro e atividade | `api/services/business/index.js` · `api/services/business/money.js` | Visão executiva de contratos, MRR, custos, recebíveis e linha do tempo | Filtros de estágio, cliente, cursor `before` -> listas e agregados em centavos | Sessão ou chave (`business:read`) | Médio | Não | Leitura pura com paginação por cursor estável | **V1 (leitura)** |
| **Negócios (Controle de Missão)** | Criar/editar clientes, negócios, mudar estágio e registrar eventos | `api/services/business/index.js` · `api/routes/business.js` | Manter memória comercial e operacional sem conflito | Payload + `expected_revision` + `X-Praxis-Actor` -> entidade atualizada | Matriz `PERMISSIONS` (`joao`, `ana`, `alfred`, escopos `midas`/`seneca`/`argos`/`athena`) | Médio/Alto | Sim para `money_confirmed` (somente `joao` sessão) | Concorrência otimista obrigatória (`expected_revision` -> `409 REVISION_CHANGED`) | **V1 (parcial)** / **V2** |
| **Negócios (Infra)** | Consultar monitores e ingerir leituras de saúde | `api/services/infra/index.js` · `api/routes/infra.js` | Acompanhar servidores, sites, agentes e backups | Lote de monitores/leituras (`argos`) ou `GET /api/infra/overview` | `argos` (ingest) / `joao`, `ana`, `alfred` (config) | Médio | Não | ID determinístico por `(monitor_id, checked_at)` | **V1 (leitura)** / **V2 (ingest)** |
| **CRM** | Consultar contas, Radar Quem Esfriou, metas e resumo | `api/services/crm/read.js` · `api/routes/crm.js` | Identificar contas esfriando, positivação e próximas ações | Filtros de carteira/estado -> contas com frescor e risco em centavos | Sessão ou chave (`crm:read`) | Médio | Não | Leitura pura determinística | **V1 (leitura)** |
| **CRM** | Editar contas/contatos, importar carteira e criar campanhas simuladas | `api/services/crm/write.js` · `import.js` · `campaigns.js` | Atualizar carteira, importar demanda/faturado e testar campanhas | Payload/JSON + `X-Praxis-Actor` -> conta/recibo/campanha | `crm.write` (`joao`, `ana`, `alfred`, `atlas`), `crm.import` (`ana`, `atlas`) | Médio/Alto | Não para simulado; **Sim** para disparo real (`mode='real'`) | Hash SHA-256 + cursor retomável em `crm_imports`; `preview_hash` em campanhas | **V2** |
| **CRM** | Enfileirar/retomar disparo real de WhatsApp e reconciliar incerto | `api/services/crm/campaigns.js` · `dispatchChannel.js` | Enviar mensagens reais via Uazapi em janela controlada | `campaign_id`, `revision`, `preview_hash` -> fila controlada | **Exclusivo sessão humana do titular** (`403 demo_blocked` em demo) | Crítico (efeito externo irreversível) | **Sim (obrigatória)** | `run_slot` único + `open_account_id` único + janela seg-sáb 8h-18h | **Restrito (somente aprovação humana)** |
| **Conteúdo** | Listar peças, criar pauta, editar roteiro, mover preparo e registrar métricas | `api/services/content/index.js` · `api/routes/content.js` | Gerir pipeline editorial (`ideia -> pauta -> roteiro -> aprovacao -> produzido -> publicado -> medido`) | Payload + `expected_revision` -> peça + `approved_revision` + `approval_invalidated` | `CONTENT_PERMISSIONS` (`iris`, `athena`, `ana`, `joao`) | Médio | **Sim** para `approve`/`reject`/`request-adjustment` | `expected_revision` obrigatório (`409 REVISION_CHANGED`); edição invalida aprovação anterior | **V1 (leitura e preparo)** / **Restrito (aprovação)** |
| **Frentes** | Consultar/atualizar frentes, timeline e orientação diária (`continuity_guidance`) | `api/services/personal/projects.js` · `guidance.js` | Memória operacional de longo prazo e recomendação diária de foco | Slug/campos + `expected_revision` ou `expected_generated_at` | Sessão ou chave (`routine:read/write`) | Baixo/Médio | Não | CAS (`expected_revision` e `expected_generated_at`) + troca transacional | **V1** |
| **Revisão** | Ler resumo semanal/mensal e salvar reflexões | `api/services/reviewSummary.js` · `weeklyReviews.js` | Consolidar 9 blocos de leitura honesta (sem inventar zeros) | `period=week|month`, `date` -> métricas + revisão salva | Sessão ou chave (`routine:read/write`) | Baixo | Não | Upsert único por `week_start` | **V1** |
| **PraxIA** | Perguntas guiadas e confronto de evitação | `api/routes/insights.js` · `api/services/personal/insights.js` | Análise contextual com dados reais do dia/semana (Gemini) | `question_id` ou contexto de tarefas adiadas -> resposta estruturada | Sessão ou chave (`insights:read`) | Baixo | Não | Leitura/inferência sem mutação de estado | **V1** |
| **Capturas** | Capturar texto/áudio, consultar fila e arquivar | `api/routes/captures.js` · `api/captureQueue.js` | Inbox de voz/texto e webhook autenticado (timing-safe) | Texto ou áudio multipart -> captura transcrita/enfileirada | Sessão, chave ou `PRAXIS_CAPTURE_WEBHOOK_SECRET` | Baixo/Médio | Não | ID único por captura; rate limiting no webhook | **V1 (texto)** |
| **Governança / Ops** | Ler saúde, backup-meta, quadro de agentes, governança e exportação | `api/routes/ops.js` · `api/services/governance.js` | Visibilidade de segurança, atores, aprovações pendentes e auditoria | `GET /api/ops/governance`, `/agent-board`, `/backup-meta`, `/api/export` | Sessão ou chave (exceto `/api/export`: sessão obrigatória) | Médio/Alto | **Sim** para `/api/export` | Leitura pura com `Cache-Control: private, no-store` | **V1 (`/ops/governance` leitura)** / **Restrito (`/export`)** |

---

## 3. Arquitetura Recomendada do MCP Remoto Próprio da Praxis

O MCP remoto da Praxis deve nascer como **um adaptador fino de protocolo (Streamable HTTP + JSON-RPC 2.0)** montado sobre os mesmos serviços de domínio em `api/services/*`, nunca como um segundo backend com regras duplicadas nem como um proxy que reutiliza `FORJA_API_KEY`.

```mermaid
flowchart LR
  Client["Cliente MCP (ChatGPT, Claude, IDE, Agente)"] -->|"OAuth 2.1 + PKCE (Bearer JWT curto)"| Gateway["Praxis MCP Endpoint (/mcp)"]
  Gateway -->|"Verifica sub, client_id, scopes, rate limit"| Policy["Camada de Escopo e Governança"]
  Policy -->|"runAs(owner) + actor = principal autenticado"| Services["api/services/* (Regras Únicas)"]
  Services -->|"Camada assíncrona dual"| Storage["api/storage (SQLite / Firestore)"]
  Policy -->|"Auditoria estruturada"| Audit["Log de Auditoria + Governance Feed"]
```

### 3.1 Autenticação OAuth 2.1 por Usuário (fim da chave compartilhada)

1. **Nunca reutilizar `FORJA_API_KEY`:** cada cliente MCP autentica via **OAuth 2.1 Authorization Code + PKCE (`S256`)** com descoberta padrão RFC 9728 (`/.well-known/oauth-protected-resource`) e RFC 8414 (`/.well-known/oauth-authorization-server`).
2. **Identidade dupla verificada:** cada token de acesso carrega criptograficamente:
   - `sub`: ID do usuário dono do escopo de dados (isolando 100% conta titular, beta e demo).
   - `client_id` / `agent_id`: identidade real do agente/cliente conectado, eliminando a limitação `shared_key_declared_actor`.
   - `scope`: lista explícita de permissões concedidas pelo usuário na tela de consentimento.
3. **Ciclo de vida seguro:**
   - Access tokens curtos (10 a 15 minutos), assinados com chaves assimétricas rotacionáveis (`JWKS`).
   - Refresh tokens opacos armazenados como hash SHA-256, com rotação a cada uso e detecção de reuso (revogando toda a família em caso de comprometimento).
   - Revogação imediata por sessão/cliente na Central de Governança (`/configuracoes` -> Governança).

### 3.2 Escopos Granulares e Fronteiras Invioláveis

| Escopo OAuth | Acesso permitido |
|---|---|
| `routine:read` | Ler tarefas, hábitos, foco, metas, ideias, compras, frentes e revisão |
| `routine:write` | Criar/atualizar/concluir tarefas, hábitos, foco, metas, compras e capturas de texto |
| `finance:read` | Ler resumo, mês, cobertura e metas financeiras |
| `finance:write` | Criar prévia e lançar movimentações com `Idempotency-Key` |
| `business:read` | Ler visão geral de negócios, clientes, contratos, infra e atividade |
| `business:write` | Atualizar frentes comerciais e registrar eventos (exige `expected_revision`) |
| `crm:read` | Ler carteira, Radar Quem Esfriou, metas e resumo |
| `crm:write` | Atualizar notas/próximas ações e criar campanhas em modo `simulado` |
| `content:read` | Ler quadro editorial e histórico de versões |
| `content:write` | Criar pautas, editar roteiros e mover até `aprovacao` |
| `governance:read` | Ler `/api/ops/governance` (aprovações pendentes, postura e trilha recente) |

**Regra absoluta:** nenhum escopo MCP pode conceder `content.review`, `crm.dispatch.real`, `business.deal.confirm` (`money_confirmed`) ou `ops.export`. Quando um agente solicitar essas ações, a ferramenta retorna um link estruturado de revisão (`pending_approval` + `href`) para o humano decidir na sessão web da Praxis.

### 3.3 Camada Fina sobre `api/services/*`, Rate Limit e Auditoria

- **Zero duplicação de regra de negócio:** cada tool MCP apenas valida o JSON Schema de entrada, resolve o tenant (`runAs(token.sub)`), chama o serviço correspondente em `api/services/*` e traduz erros (`BusinessError`, `StorageError`) em erros MCP padronizados (`isError: true` com código acionável).
- **Rate limiting por camada:**
  - Leitura: 120 req/min por `(sub, client_id)`.
  - Escrita: 30 req/min por `(sub, client_id)`.
  - Operações com LLM (`praxia.*`): 10 req/min por `(sub, client_id)`.
- **Auditoria vinculada à identidade:** toda chamada grava no log estruturado `[req]` (`rid`, `scope`, `auth: 'oauth_mcp'`, `actor: client_id`, `tool`, `status`, `ms`) e escreve o `actor` real nos eventos de domínio (`biz_events`, `crm_events`, `content_events`), sem jamais logar tokens, corpos ou PII.
- **Proteção contra contas demo:** tokens emitidos para contas com `is_demo = true` herdam automaticamente o kill-switch do servidor (bloqueio de integrações externas, push, calendário e disparo real).

---

## 4. Lista Fechada de Ferramentas: V1 vs V2

### V1: Pessoal Controlado (menor risco, máximo ganho diário)

Total fechado de **16 ferramentas** (10 leituras + 6 escritas reversíveis/seguras):

**Leituras (10):**
1. `praxis.today.summary` (tarefas do dia, bloco Agora, hábitos pendentes, agenda/foco)
2. `praxis.tasks.list`
3. `praxis.habits.list`
4. `praxis.goals.list`
5. `praxis.projects.list`
6. `praxis.review.summary`
7. `praxis.finance.overview` (somente leitura)
8. `praxis.business.overview` (somente leitura)
9. `praxis.crm.radar` (somente leitura: contas esfriando + metas)
10. `praxis.governance.status` (aprovações pendentes + atividade recente)

**Escritas controladas (6):**
11. `praxis.tasks.create` (idempotente com dedupe)
12. `praxis.tasks.set_status` (concluir/reabrir/não hoje, transacional com XP)
13. `praxis.habits.log` (upsert por `habit_id` + `date`)
14. `praxis.captures.add_text` (enfileirar captura rápida)
15. `praxis.purchases.add` (adicionar item na lista de compras)
16. `praxis.business.events.create` (registrar nota/entrega/decisão com ator verificado)

### V2: Comercial e Multiusuário (após OAuth 2.1 + Firebase/Firestore cutover)

Expansão controlada após estabilização da V1 e migração de identidade:
- `praxis.finance.transactions.create` (com `Idempotency-Key` obrigatório)
- `praxis.finance.obligations.preview` + confirmação via link assinado de sessão humana
- `praxis.business.deals.create` / `update` / `change_stage` (com `expected_revision` e lista `clear`, seguindo o contrato já validado em `api/contracts/alfred.json`, nunca aceitando `money_confirmed`)
- `praxis.crm.accounts.update` / `next_action.set` / `campaigns.create_simulated`
- `praxis.content.cards.create` / `edit` / `submit_for_approval` (sempre parando em `aprovacao` para revisão humana)
- `praxis.projects.guidance.set` (com `expected_generated_at`)
- Suporte a **multi-workspace / beta comercial** com Firebase Auth (`authUsers/{uid}`), isolamento por `uid` no Firestore (`users/{uid}/...`, conforme `docs/migration/schema-manifest.json`) e revogação por dispositivo/agente.

---

## 5. Prontidão para Migração Firebase / Firestore

A camada `api/storage` mantém paridade automatizada entre SQLite e Firestore nos domínios de produto registrados em `api/storage/domains`.

O manifesto `docs/migration/schema-manifest.json` mapeia 83 tabelas e declara a coluna `praxis_users.is_demo`, mas a paridade não cobre identidade: usuários e sessões ficam só no banco de controle SQLite, o storage não conhece `is_demo` e `server.js` lê a flag por SQL direto.

O que falta para a conta demo ter paridade no Firestore:
- repositório `authUsers` no storage com `is_demo` e `legacy_owner`;
- `isDemoOwner` lendo esse repositório em vez do SQL direto;
- regra de segurança que negue ao cliente escrita em `is_demo`;
- semente da demo gravando pelo storage (hoje é SQL cru em `api/scripts/seed-demo-user.mjs`);
- teste no emulador cobrindo o bloqueio da demo.

Para o corte futuro para Firebase:

1. **Identidade:** substituir `praxis_users` / `praxis_sessions` por Firebase Auth com custom claims (`legacy_owner`, `is_demo`), mantendo o endpoint `/api/auth/me` com o mesmo contrato `{ id, username, display_name, legacy_owner, is_demo }`.
2. **Isolamento:** cada conta grava sob `users/{uid}/...`; regras de segurança negam acesso cruzado e bloqueiam escrita direta do cliente em coleções governadas pelo servidor (`authUsers`, `authSessions`, `crmSendDays`, `xpEvents`).
3. **Demo isolada na nuvem:** conta `demo` roda sob um `uid` dedicado com `is_demo: true` e job agendado de reset limpo, mantendo exatamente o mesmo kill-switch no backend Express/Cloud Run.
