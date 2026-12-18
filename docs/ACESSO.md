# Acesso, demonstração, convites e onboarding

Este documento descreve o comportamento atual do servidor da Praxis (`api/`) para entrada de visitantes, pedidos de acesso, convites criados pelo titular e estado de onboarding por conta.

Todas as rotas novas respondem com `Cache-Control: no-store`. Tokens de convite, senhas, nomes e contatos nunca entram nos logs da API.

## Fluxos

### 1. Demonstração por visitante
- Um visitante sem sessão chama `POST /api/auth/demo`.
- O servidor cria uma conta descartável `visita-<8 hex aleatórios>` com `is_demo = 1`, `legacy_owner = 0`, `onboarding_status = 'demo'`, `display_name = 'Alex Mendes'` e `demo_expires_at` definido para `agora + PRAXIS_DEMO_TTL_MINUTES` (padrão 180 minutos).
- A senha gravada é um hash bcrypt de 32 bytes aleatórios e o login por senha (`POST /api/auth/login`) recusa contas de demonstração por visitante com `401` (mesma resposta de senha errada).
- O banco isolado `<PRAXIS_DATA_DIR>/users/<id>.db` recebe a mesma semente fictícia da conta demo (`api/lib/demoSeed.js`), com `user_settings.full_name = 'Alex Mendes'`.
- A sessão (`praxis_sid`) nasce com validade igual a `demo_expires_at`.
- Se o navegador já envia sessão válida de demonstração por visitante, a rota responde `200` com a mesma conta sem criar outra. Se envia sessão de outra conta, responde `409 already_signed_in`.
- Se a semente falhar, a conta, as sessões e os arquivos do banco são removidos e a rota responde `503 demo_unavailable` sem emitir cookie.
- Todas as travas de conta demo valem para o visitante: WhatsApp real, push, Google Agenda, Pierre, Pluggy e áudio ficam bloqueados (`403 demo_blocked`), e `praxIA` e `parse-voice` respondem por regra local.

### 2. Pedido de acesso público
- Um visitante envia `POST /api/auth/access-request` com `name` (2 a 80 caracteres), `contact` (5 a 120 caracteres), `interests` opcionais (`rotina`, `trabalho`, `dinheiro`, `estudos`, `negocio`, até 5; valores desconhecidos são ignorados) e o campo armadilha `website`.
- Se `website` vier preenchido, a rota responde `201 { "ok": true }` e não grava nada.
- O contato é normalizado em `contact_key` (minúsculo sem espaços; telefone apenas com dígitos). Um pedido aberto (`status = 'new'`) para o mesmo `contact_key` nos últimos 30 dias responde `201 { "ok": true }` sem duplicar.
- Acima de 500 pedidos abertos (`status = 'new'`), a rota responde `503 requests_full`.

### 3. Convites criados pelo titular
- Somente a sessão web da conta legada acessa `/api/access/*`. Chave de agente recebe `403 needs_session`; qualquer outra conta (inclusive demonstração) recebe `403 owner_only`; requisição sem autenticação recebe `401 auth_required`.
- `POST /api/access/invites` gera token aleatório de 32 bytes em `base64url` e grava em `praxis_invites` apenas `token_hash` (SHA-256). O token em claro aparece exclusivamente na resposta `201` junto de `path: "/convite/<token>"`. Validade padrão: 7 dias (aceita 1 a 30). Quando recebe `request_id`, marca o pedido correspondente em `praxis_access_requests` como `'invited'` com `invite_id`.
- `GET /api/auth/invite/:token` consulta convite aberto; desconhecido, usado, vencido ou revogado respondem igualmente `404 invite_invalid`.
- `POST /api/auth/invite/:token/accept` valida `display_name` (1 a 60), `username` (3 a 32 em `a-z`, `0-9`, `.`, `-`, `_`, minúsculo), `password` (mínimo 10 caracteres) e disponibilidade de `username` antes de consumir o convite.
- Em transação `IMMEDIATE`, o servidor revalida o convite e o usuário, cria a conta com `onboarding_status = 'pending'`, marca `used_at` e `used_by`, cria a sessão e abre o banco próprio com `user_settings.full_name = display_name`. Falha em qualquer etapa desfaz tudo e mantém o convite aberto. Dois aceites simultâneos resultam em um `201` e um `404 invite_invalid`.
- Em `POST /api/parse-voice`, contas não legadas usam apenas categorias neutras (`pessoal`, `rotina`, `estudo`, `treino`, `ideias`) e não recebem no prompt categorias nem termos pessoais do titular.

### 4. Onboarding por conta
- `praxis_users` mantém `onboarding_status` (`NOT NULL DEFAULT 'legacy'`), `onboarding_completed_at`, `first_steps_dismissed_at` e `demo_expires_at`. Contas pré-existentes (titular, conta demo fixa e contas antigas do beta) permanecem como `'legacy'`.
- `GET /api/auth/me` e `POST /api/auth/login` incluem `onboarding: { status, first_steps }` em todo usuário e `demo_expires_at` (ISO ou `null`) nas contas de demonstração.
- `first_steps` fica `'show'` somente quando `status === 'done'`, `first_steps_dismissed_at` é nulo e `onboarding_completed_at` tem menos de 14 dias.
- `POST /api/auth/onboarding` exige sessão web (`401` sem sessão): `complete` e `skip` levam `'pending'` para `'done'` gravando `onboarding_completed_at`; `dismiss_first_steps` grava `first_steps_dismissed_at`; contas `'legacy'` e `'demo'` recebem `409 not_applicable`; ação desconhecida recebe `400 invalid_action`.

## Rotas

| Método | Caminho | Acesso | Resposta principal |
| --- | --- | --- | --- |
| GET | `/api/auth/config` | Sem sessão | `200` com `webAuthEnabled`, `loginAvailable`, `publicDemo`, `accessRequests`, `signupMode`, `termsVersion` e `firebase` (`null` quando desligado) |
| POST | `/api/auth/firebase` | Sem sessão | `200` login de identidade ligada, `201` conta nova por convite (`invite_token` + `accept_terms`), `404 identity_not_linked`, `503 firebase_disabled` |
| GET | `/api/auth/identities` | Sessão web | `200 { "identities": [...] }` (e-mail mascarado) |
| POST | `/api/auth/identities/firebase` | Sessão web + senha | `201 { "identity" }`; `409 identity_in_use`/`already_linked`; derruba as outras sessões da conta |
| DELETE | `/api/auth/identities/firebase` | Sessão web + senha | `200 { "unlinked": true }`; `409 last_login_method` se for o único jeito de entrar |
| POST | `/api/auth/terms` | Sessão web | `200 { "terms" }`; `400 terms_version_mismatch` |
| DELETE | `/api/auth/account` | Sessão web de conta convidada + senha ou `id_token` recente | `200 { "deleted": true, ... }`; titular `403 owner_cannot_delete`; exige `confirm: "EXCLUIR"` |
| POST | `/api/auth/demo` | Sem sessão | `201` conta nova ou `200` mesma demo; cookie `praxis_sid` |
| POST | `/api/auth/access-request` | Sem sessão | `201 { "ok": true }` |
| GET | `/api/auth/invite/:token` | Sem sessão | `200 { "valid": true, "name_hint", "expires_at" }` ou `404 invite_invalid` |
| POST | `/api/auth/invite/:token/accept` | Sem sessão | `201 { "user", "auth": "session", "terms" }` e cookie `praxis_sid`; exige `accept_terms: { version }` |
| POST | `/api/auth/onboarding` | Sessão web | `200 { "onboarding": { "status", "first_steps" } }`; ação `save_preferences` (`modules`, `ai_mode`, `goals`) devolve também `preferences`, `400 invalid_preferences`, titular e demo `409 not_applicable` |
| GET | `/api/auth/me` | Sessão web | `user.access` (`plan`, `effective_plan`, `status`, `enforced`, `entitlements`, `read_only`) e `user.onboarding.preferences` (`modules` ou `null`, `ai_mode`, `goals`) |
| GET | `/api/billing/plans`, `/api/billing/subscription` | Sessão web (demo `403 demo_account`) | catálogo de planos (preço só com `PRAXIS_PRICES_CONFIRMED=1`) e estado da assinatura (a fatura em aberto é lida no Asaas no máximo 1 vez por minuto por conta, ou quando a conta muda); ver `docs/launch-foundation/BILLING.md` |
| POST | `/api/billing/checkout`, `/change`, `/cancel` | Sessão web de conta convidada | titular `409 internal_plan`; cobrança desligada `503 billing_disabled` |
| GET | `/api/billing/reconciliation` | Titular (sessão ou `FORJA_API_KEY`) | eventos com `account_ref` (hash curto) e totais; convidado `403 owner_only` |
| POST | `/api/billing/webhook/asaas` | Público, token `asaas-access-token` | `200` sempre que o token confere (duplicado `{ duplicate: true }`); `401 invalid_token`; `503 billing_disabled`; corpo até 64 KB |
| POST | `/api/praxia/chat` | Sessão web ou `FORJA_API_KEY` (escopo do titular) | `200 { reply, route, actions[], usage, facts? }` com `Cache-Control: private, no-store`; `400 invalid_message`; `404 action_not_found`; `503 ai_unavailable` só quando precisaria do modelo; `confirm` pela chave `403 needs_session`; limite do dia `200` com `route: "limit"` |
| GET | `/api/praxia/usage` | Sessão web ou `FORJA_API_KEY` | `200 { used_today, limit_today, resets_at, by_route }` (`limit_today: null` para o titular) |
| GET | `/api/praxia/usage/owners?from&to` | Titular (sessão ou `FORJA_API_KEY`) | chamadas, tokens e custo estimado por dia, modelo e `account_ref` (hash curto); convidado `403 owner_only`; `400 invalid_range` (até 366 dias) |
| GET | `/api/access/requests` | Sessão web do titular | `200 { "requests": [...] }` (mais novo primeiro) |
| DELETE | `/api/access/requests/:id` | Sessão web do titular | `200 { "ok": true }` ou `404 not_found` |
| GET | `/api/access/invites` | Sessão web do titular | `200 { "invites": [...] }` sem token (mais novo primeiro) |
| POST | `/api/access/invites` | Sessão web do titular | `201 { "invite", "token", "path" }` |
| DELETE | `/api/access/invites/:id` | Sessão web do titular | `200 { "ok": true }` (revoga) ou `404 not_found` |

## Variáveis de ambiente

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `PRAXIS_PUBLIC_DEMO` | ativo (`!= "0"`) | Quando `"0"`, `publicDemo` vira `false` e `POST /api/auth/demo` responde `403 demo_disabled` (também exige `PRAXIS_WEB_AUTH` ligado). |
| `PRAXIS_DEMO_TTL_MINUTES` | `180` | Validade em minutos de cada demonstração por visitante e de sua sessão. |
| `PRAXIS_DEMO_MAX_ACTIVE` | `40` | Máximo de demonstrações por visitante ativas ao mesmo tempo; acima disso responde `429 demo_busy`. |
| `PRAXIS_ACCESS_REQUESTS` | ativo (`!= "0"`) | Quando `"0"`, `accessRequests` vira `false` e `POST /api/auth/access-request` responde `403 requests_disabled`. |
| `PRAXIS_SUPPORT_EMAIL` | vazio (sem e-mail) | E-mail de contato mostrado em `/ajuda` como link `mailto:` (validado em `api/lib/support.js`; inválido conta como vazio). Produção: `suporte@onepraxis.app`, que entrega na caixa do João. |
| `PRAXIS_FIREBASE_PROJECT_ID` | ausente | Ausente = login Firebase desligado (`firebase: null` no config, rotas Firebase `503 firebase_disabled`). |
| `PRAXIS_FIREBASE_API_KEY` | ausente | Chave web pública do Firebase, só repassada ao front em `/api/auth/config`. |
| `PRAXIS_FIREBASE_AUTH_DOMAIN` | `<projeto>.firebaseapp.com` | Repassada ao front. |
| `PRAXIS_FIREBASE_AUTH_EMULATOR` | ausente | `host:porta` do Auth Emulator. Só vale com `PRAXIS_ENV_ONLY=1` (servidor que lê só o ambiente do processo), host `127.0.0.1`/`localhost` E projeto começando com `demo-`; fora disso a API loga erro e trata o Firebase como desligado. Só nesse modo aceita token sem assinatura. |
| `PRAXIS_SIGNUP_MODE` | `invite` | `invite` = conta nova só por convite; `closed` = nenhuma conta nova (`403 signup_closed`). Outro valor = `invite`. |
| `PRAXIS_DELETED_BACKUP_POLICY` | `purge` | `purge` apaga os backups da conta na exclusão (`users/`, `users/weekly`, `users/monthly` e `user_counts` do `last-backup.json`); `retain` mantém (decisão pendente). |
| `PRAXIS_MODEL_DAILY_QUOTA` | `60` | `0` fecha; vazio ou inválido volta ao padrão. Pedidos ao modelo por dia por conta não titular sem `PRAXIS_PLAN_ENFORCEMENT` (com ele, vale a coluna praxIA/dia do plano). Contador único em `praxis_ai_usage` (sobrevive a reinício) para `/api/praxia/chat`, `/api/praxia/ask`, `/api/praxia/confront` e `/api/parse-voice`; um pedido de conversa gasta 1. Acima: conversa `200 route: "limit"`; as outras `429 model_rate_limited` com `retry_after`. |
| `PRAXIS_OWNER_AI_DAILY_CAP` | `500` | Teto de segurança diário de pedidos ao modelo do titular (sessão dele e `FORJA_API_KEY`), no mesmo contador. Aviso no log ao passar de 80%. Acima: igual ao da conta convidada. |
| `PRAXIS_PRAXIA_MODEL` | `gemini-3.5-flash-lite` | Modelo da conversa e do registro na praxIA (`reasoning_effort` por `modelReasoning.js`). |
| `PRAXIS_PRAXIA_PLAN_MODEL` | `gemini-3.5-flash` | Modelo do planejamento, só para conta com `praxia_plus` (Pro, Business) ou titular; sem o direito, o planejamento usa `PRAXIS_PRAXIA_MODEL`. |
| `PRAXIS_TRANSCRIBE_DAILY_QUOTA` | `20` | `0` fecha; vazio ou inválido volta ao padrão. Chamadas ao transcritor por dia por conta não titular (`/api/transcribe`, `/api/captures`, `/api/captures/:id/retry`); a captura com duas tentativas gasta duas, e sem cota a segunda tentativa não roda (`429 model_rate_limited`). |
| `PRAXIS_ORIGIN_SECRET` | ausente | Trava de origem. Ausente = desligada (comportamento de hoje). Presente = toda `/api/*` exceto `/api/health` exige cabeçalho `x-praxis-origin` igual (comparação em tempo constante), senão `403 origin_locked`. Isento só o pedido local direto (loopback sem `X-Forwarded-For`), que é o dos agentes na VPS. Nunca vai para o git nem para o `vercel.json`. |
| `PRAXIS_PLAN_ENFORCEMENT` | ausente = desligado | `1` liga o portão de plano: conta convidada sem o direito recebe `402 plan_required` (CRM, conteúdo, negócios, governança, voz, ingestão de finanças, revisões inteligentes, consentimento de IA e ferramentas do MCP). Se a conta não puder ser lida, a conta convidada recebe `503 plan_check_unavailable` nessas rotas (falha fechada). Titular, `FORJA_API_KEY` e demo nunca recebem 402 nem esse 503: são isentos antes da leitura. Também liga a cota diária da praxIA por plano. |
| `PRAXIS_BILLING` | ausente = desligado | `1` liga checkout, troca, cancelamento, webhook e a fila de cancelamento de conta apagada. Só vale com as duas chaves abaixo. |
| `PRAXIS_ASAAS_ENV` | `sandbox` | `sandbox` usa `https://api-sandbox.asaas.com/v3`; `production` usa `https://api.asaas.com/v3`. Outro valor = sandbox. |
| `PRAXIS_ASAAS_API_KEY` | ausente | Chave do Asaas (cabeçalho `access_token`). Ausente = cobrança desligada. Nunca vai para log nem para o git. |
| `PRAXIS_ASAAS_WEBHOOK_TOKEN` | ausente | Token que o Asaas manda no cabeçalho `asaas-access-token`, comparado em tempo constante. Ausente = webhook `503`. |
| `PRAXIS_BILLING_GRACE_DAYS` | `7` | Dias de carência depois do vencimento antes de cair para Free. Inteiro `>= 0`; inválido volta ao padrão. |
| `PRAXIS_PRICES_CONFIRMED` | ausente = desligado | `1` faz `GET /api/billing/plans` mostrar preços (`prices_visible: true`). |
| `PRAXIS_DEV_OPEN_AUTH` | ausente | Único jeito de abrir a API sem autenticação: `PRAXIS_WEB_AUTH=0` + `PRAXIS_DEV_OPEN_AUTH=1` + `PRAXIS_ENV_ONLY=1` + pedido do socket de loopback sem nenhum cabeçalho de repasse (`X-Forwarded-For`, `X-Forwarded-Host`, `X-Vercel-Forwarded-For`). Fora disso, auth desligada responde `503`. |
| `PRAXIS_MCP` | ausente = desligado | `1` liga o servidor MCP (`/api/mcp`), o OAuth 2.1 (`/api/oauth/*`) e os metadados `/.well-known/oauth-*`. Desligada, todas essas rotas respondem `404`. |
| `PRAXIS_MCP_ACCOUNTS` | vazio (`owner`) | Controla quais contas podem conectar IA externa. Vazio ou `owner`: somente a conta titular legada. `all`: qualquer conta real não demo que tenha aceitado a versão vigente dos termos. Lista de IDs separados por vírgula: apenas os IDs listados (conta demo é sempre recusada). |
| `PRAXIS_MCP_DAILY_WRITES` | `500` | Teto diário de escritas MCP por conta, persistido em `praxis_mcp_daily_writes` (sobrevive a reinício, vira à meia-noite de Fortaleza). `0` bloqueia escritas; vazio ou inválido volta ao padrão `500`. |

Termos: a versão vigente é a constante `TERMS_VERSION` de `api/lib/legal.js` (exposta em `termsVersion`). Conta não titular e não demo sem o aceite da versão vigente recebe `403 terms_required` em `/api/*` (exceto `/api/auth/*` e `/api/export`) e no MCP até aceitar por `POST /api/auth/terms`. O titular e a `FORJA_API_KEY` não passam por esse portão.

## Limites de taxa e capacidade

Chave por cliente: primeiro endereço em `X-Vercel-Forwarded-For` quando presente, depois primeiro endereço em `X-Forwarded-For` e, por fim, `req.ip` / `socket.remoteAddress`, porque na cadeia Vercel → Traefik → API o Traefik sobrescreve `X-Forwarded-For` com o IP de saída da Vercel. Ainda é sinal fraco (quem chama a VPS direto pode forjar cabeçalhos), então o teto global e o máximo de demos ativas continuam sendo a trava principal; ao estourar, as rotas respondem `429` com `retry_after_seconds` no JSON e cabeçalho `Retry-After`.

| Rota | Por cliente | Global | Código `429` | Teto de capacidade |
| --- | --- | --- | --- | --- |
| `POST /api/auth/demo` | 5 / 10 min | 30 / 10 min | `demo_busy` | `PRAXIS_DEMO_MAX_ACTIVE` ativas (padrão 40) |
| `GET /api/auth/invite/:token` e `POST .../accept` | 10 / 10 min | 60 / 10 min | `invite_busy` | Uso único por convite |
| `POST /api/auth/access-request` | 5 / hora | 30 / hora | `requests_busy` | 500 pedidos abertos (`503 requests_full`) |
| `POST /api/auth/login` (falhas) | 10 / 15 min por conta e cliente; 30 / 15 min por cliente | 100 / 15 min por conta; 600 / 15 min no total só para nome inexistente | `rate_limited` | Conta existente (comum ou titular) nunca é trancada pelo teto global. Cookie `praxis_dev` (aparelho que já entrou na conta) deixa valer só o balde conta+cliente |
| `POST /api/auth/firebase` | 30 / 15 min por cliente, só token inválido; 10 / 15 min por `sub` de token válido | 600 / 15 min, só token inválido | `rate_limited` | O token é verificado antes dos baldes: token válido nunca é recusado pelos tetos de cliente e global, e Google fora do ar (`503 firebase_unavailable`) não conta em balde nenhum. Convite de uso único |
| Reautenticação (ligar/desligar Google, excluir conta) | 5 falhas / 15 min por conta | | `rate_limited` | |
| Modelo e transcrição (conta não titular) | 20 / min (balde existente) | cota diária `PRAXIS_MODEL_DAILY_QUOTA` (ou do plano) / `PRAXIS_TRANSCRIBE_DAILY_QUOTA` | `model_rate_limited` (a conversa responde `200 route: "limit"`) | Transcrição: 1 vaga reservada ao titular + `FORJA_MAX_ACTIVE_TRANSCRIPTIONS` para as outras contas, no máximo 1 ativa por conta. Conversa da praxIA: no máximo 4 chamadas ao modelo por pedido, resultado de ferramenta até 4 KB, contexto até 16 KB |
| MCP (`/api/mcp`) e OAuth (`/api/oauth/*`) | 120 leituras e 30 escritas / min por cliente; DCR/OAuth agrupando IPv6 por `/64` (IPv4 por endereço) | 240 leituras e 60 escritas / min por conta + teto diário `PRAXIS_MCP_DAILY_WRITES` (padrão 500/dia em `praxis_mcp_daily_writes`, sobrevive a reinício) | `rate_limited` / `daily_write_limit_exceeded` | Memória: `<= floor(total / (contas + 1))` com teto 500 por conta e 5000 no total, mais vaga mínima por conta (2 no limitador, 10 na janela de repetição) |

Esses limites e as vagas ficam **em memória por processo e zeram no restart** da API, exceto a cota diária de modelo, que fica em `praxis_ai_usage` e sobrevive ao restart (a cota de transcrição segue em memória). O dia vira à meia-noite de Fortaleza, UTC-3. Titular e chave dos agentes seguem no balde legacy de 20 / min e têm o teto diário `PRAXIS_OWNER_AI_DAILY_CAP`.

## Limpeza e retenção

### O que é apagado e quando
- **Demonstração por visitante no logout:** `POST /api/auth/logout` remove imediatamente sessões, linha em `praxis_users`, fecha as conexões abertas em `tenantDb` e `storageRuntime` e apaga `<dataDir>/users/<id>.db`, `-wal` e `-shm`.
- **Demonstração por visitante vencida:** `cleanupExpiredDemos` apaga contas com `is_demo = 1`, `legacy_owner = 0` e `demo_expires_at` preenchido e vencido, fechando as conexões antes de remover os arquivos. Roda na subida do servidor, a cada 10 minutos em processo (`setInterval(...).unref()`) e antes de cada criação em `POST /api/auth/demo`.
- **Pedidos abertos antigos:** na mesma varredura da subida e de 10 em 10 minutos, `cleanupExpiredAccessRequests` apaga linhas de `praxis_access_requests` com `status = 'new'` e mais de 90 dias.
- **Exclusão manual pelo titular:** `DELETE /api/access/requests/:id` apaga definitivamente o pedido indicado.
- **Exclusão de conta pela própria pessoa:** `DELETE /api/auth/account` recusa pedidos novos da conta, espera os que estão em voo (até 30 s), apaga numa transação as linhas de controle (sessões, tokens e concessões do MCP, aparelhos, identidades, pedido de acesso do convite) e anonimiza o que fica (`mcp_audit`, convite usado), grava um recibo sem dado pessoal em `praxis_account_deletions` e depois, sob a mesma trava `flock` do `praxis-backup.sh` em `BACKUP_DIR`, apaga o banco da conta, os uploads e os backups. Se o backup estiver rodando, a purga fica em `praxis_pending_purges` e é concluída pela varredura de 10 em 10 minutos. A cópia externa (`RCLONE_REMOTE`) não é purgada. Se a conta tinha assinatura, antes de apagar a assinatura e o cliente do Asaas entram em `praxis_pending_billing_cancels`; a exclusão já pede o cancelamento e, se o Asaas estiver fora, a varredura de 10 em 10 minutos repete até 200 ou 404 (com a cobrança ligada). Os eventos de `praxis_billing_events` da conta ficam com `user_id` nulo.

### O que nunca é apagado pela limpeza automática
- A conta do titular legado (`legacy_owner = 1`) e o banco `praxis.db`.
- Qualquer conta real com `is_demo = 0` (contas convidadas e contas do beta), mesmo que tenha datas antigas.
- A conta demo fixa (`demo`, criada por `api/scripts/seed-demo-user.mjs`), que tem `demo_expires_at` nulo.
- Pedidos de acesso com `status = 'invited'` e registros de `praxis_invites` (revogação apenas marca `revoked_at`).
