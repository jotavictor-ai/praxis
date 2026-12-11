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
| GET | `/api/auth/config` | Sem sessão | `200` com `webAuthEnabled`, `loginAvailable`, `publicDemo`, `accessRequests` |
| POST | `/api/auth/demo` | Sem sessão | `201` conta nova ou `200` mesma demo; cookie `praxis_sid` |
| POST | `/api/auth/access-request` | Sem sessão | `201 { "ok": true }` |
| GET | `/api/auth/invite/:token` | Sem sessão | `200 { "valid": true, "name_hint", "expires_at" }` ou `404 invite_invalid` |
| POST | `/api/auth/invite/:token/accept` | Sem sessão | `201 { "user", "auth": "session" }` e cookie `praxis_sid` |
| POST | `/api/auth/onboarding` | Sessão web | `200 { "onboarding": { "status", "first_steps" } }` |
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

## Limites de taxa e capacidade

Chave por cliente: primeiro endereço em `X-Vercel-Forwarded-For` quando presente, depois primeiro endereço em `X-Forwarded-For` e, por fim, `req.ip` / `socket.remoteAddress`, porque na cadeia Vercel → Traefik → API o Traefik sobrescreve `X-Forwarded-For` com o IP de saída da Vercel. Ainda é sinal fraco (quem chama a VPS direto pode forjar cabeçalhos), então o teto global e o máximo de demos ativas continuam sendo a trava principal; ao estourar, as rotas respondem `429` com `retry_after_seconds` no JSON e cabeçalho `Retry-After`.

| Rota | Por cliente | Global | Código `429` | Teto de capacidade |
| --- | --- | --- | --- | --- |
| `POST /api/auth/demo` | 5 / 10 min | 30 / 10 min | `demo_busy` | `PRAXIS_DEMO_MAX_ACTIVE` ativas (padrão 40) |
| `GET /api/auth/invite/:token` e `POST .../accept` | 10 / 10 min | 60 / 10 min | `invite_busy` | Uso único por convite |
| `POST /api/auth/access-request` | 5 / hora | 30 / hora | `requests_busy` | 500 pedidos abertos (`503 requests_full`) |

## Limpeza e retenção

### O que é apagado e quando
- **Demonstração por visitante no logout:** `POST /api/auth/logout` remove imediatamente sessões, linha em `praxis_users`, fecha as conexões abertas em `tenantDb` e `storageRuntime` e apaga `<dataDir>/users/<id>.db`, `-wal` e `-shm`.
- **Demonstração por visitante vencida:** `cleanupExpiredDemos` apaga contas com `is_demo = 1`, `legacy_owner = 0` e `demo_expires_at` preenchido e vencido, fechando as conexões antes de remover os arquivos. Roda na subida do servidor, a cada 10 minutos em processo (`setInterval(...).unref()`) e antes de cada criação em `POST /api/auth/demo`.
- **Pedidos abertos antigos:** na mesma varredura da subida e de 10 em 10 minutos, `cleanupExpiredAccessRequests` apaga linhas de `praxis_access_requests` com `status = 'new'` e mais de 90 dias.
- **Exclusão manual pelo titular:** `DELETE /api/access/requests/:id` apaga definitivamente o pedido indicado.

### O que nunca é apagado pela limpeza automática
- A conta do titular legado (`legacy_owner = 1`) e o banco `praxis.db`.
- Qualquer conta real com `is_demo = 0` (contas convidadas e contas do beta), mesmo que tenha datas antigas.
- A conta demo fixa (`demo`, criada por `api/scripts/seed-demo-user.mjs`), que tem `demo_expires_at` nulo.
- Pedidos de acesso com `status = 'invited'` e registros de `praxis_invites` (revogação apenas marca `revoked_at`).
