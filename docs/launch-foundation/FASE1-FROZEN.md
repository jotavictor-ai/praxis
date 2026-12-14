# Praxis · Launch Foundation · Fase 1 · FROZEN

Versão: v2 (14/12/2026, revisão do Argos aplicada na seção 12; onde a 12 e o resto divergirem, vale a 12). Dona: A.N.A. Base: main 917586b. Branch de integração: ana/lf1-integracao.
Revisão do Argos: obrigatória antes do código (seção 12). Mudança neste arquivo depois do congelamento só pela A.N.A., com versão nova.

Escopo: itens 1.1 a 1.8 do relatório da Fase 0. Nada em produção: sem deploy, sem restart do praxis-api, sem banco real, env, cron, Vercel, DNS. Firebase só pelo Auth Emulator (projeto demo-praxis-auth). O João cria o projeto real depois (seção 11).

## 1. Princípios invioláveis

1. Conta nunca é vinculada por e-mail. Identidade Firebase só se liga a uma conta Praxis a partir de uma sessão web aberta dessa conta (POST /api/auth/identities/firebase) ou nasce junto com a conta nova por convite.
2. Conta nova só com convite válido (PRAXIS_SIGNUP_MODE=invite, padrão) e com aceite da versão vigente dos termos, gravado no servidor.
3. E-mail verificado é obrigatório para qualquer login ou vínculo Firebase (claim email_verified true).
4. A conta do João (legacy_owner=1), a senha dele, a FORJA_API_KEY (escopo legacy) e o MCP seguem funcionando exatamente como hoje. Teste de regressão obrigatório.
5. Sem segredo novo. Verificar ID token do Firebase só precisa do id do projeto (público). Nada de conta de serviço.
6. Falhar fechado: env ausente ou inválida desliga a função nova (503 com código), nunca abre.
7. Senha errada em rota fora de /api/auth/* nunca responde 401 (o front derruba a sessão no primeiro 401): reautenticação falha com 403 reauth_failed.

## 2. Banco de controle (praxis.db) · migrações aditivas, idempotentes

Dono da migração: frente API. Toda tabela nova entra em CONTROL_ONLY_TABLES (api/lib/userDbs.js), no manifesto (api/contracts/schema-manifest.test.mjs e docs/migration/schema-manifest.json se existir), em exportPolicy.controlTables e em docs/MODELO-DE-DADOS.md (docs:check roda no prelint).

### 2.1 praxis_identities (nova)

```sql
CREATE TABLE IF NOT EXISTS praxis_identities (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('firebase')),
  subject TEXT NOT NULL,            -- uid do Firebase (claim sub), 1 a 128 chars
  user_id TEXT NOT NULL REFERENCES praxis_users(id),
  email_hint TEXT,                  -- só exibição, mascarado (m***@gmail.com); nunca o e-mail inteiro, nunca usado para achar conta
  email_verified INTEGER NOT NULL DEFAULT 0,
  sign_in_provider TEXT,            -- claim firebase.sign_in_provider: 'google.com' | 'password'
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  UNIQUE (provider, subject),
  UNIQUE (user_id, provider)
);
CREATE INDEX IF NOT EXISTS idx_praxis_identities_user ON praxis_identities(user_id);
```

### 2.2 praxis_users (colunas novas)

- terms_version TEXT (nulo = nunca aceitou)
- terms_accepted_at TEXT
- password_login INTEGER NOT NULL DEFAULT 1 (0 = conta criada pelo Firebase, sem senha conhecida; login por usuário e senha sempre 401 para ela, mesma resposta e custo de senha errada)

Conta criada pelo Firebase recebe username gerado (normalizado, único, a partir da parte local do e-mail + sufixo hex) e password_hash = bcrypt de 32 bytes aleatórios descartados.

### 2.3 praxis_sessions (B1)

Invariante: nenhuma linha guarda o valor do cookie. Grava-se SHA-256 hex do token. Migração única e idempotente converte as linhas existentes (o cookie antigo continua válido depois). Coluna nova token_hash TEXT UNIQUE; a coluna token deixa de guardar segredo (valor 'h:' || id para satisfazer NOT NULL UNIQUE). Toda leitura de sessão (getSessionFromRequest, describeSessionFailure, revokeSession, logout da demo, consentimento OAuth/MCP preso à sessão, qualquer outro grep de praxis_sessions) passa a comparar pelo hash.

### 2.4 praxis_account_deletions (nova, recibo sem dado pessoal)

```sql
CREATE TABLE IF NOT EXISTS praxis_account_deletions (
  id TEXT PRIMARY KEY,
  account_hash TEXT NOT NULL,       -- sha256(user_id), nunca o id em claro
  deleted_at TEXT NOT NULL,
  files_removed INTEGER NOT NULL,
  backups_removed INTEGER NOT NULL,
  backup_policy TEXT NOT NULL       -- 'purge' (padrão) | 'retain'
);
```

## 3. Chaves de ambiente (todas só por process.env; funcionam com PRAXIS_ENV_ONLY=1)

| Chave | Padrão | Efeito |
|---|---|---|
| PRAXIS_FIREBASE_PROJECT_ID | ausente | ausente = login Firebase desligado (config.firebase null, rotas 503 firebase_disabled) |
| PRAXIS_FIREBASE_API_KEY | ausente | chave web pública, só repassada ao front em /api/auth/config |
| PRAXIS_FIREBASE_AUTH_DOMAIN | `<projeto>.firebaseapp.com` | repassada ao front |
| PRAXIS_FIREBASE_AUTH_EMULATOR | ausente | host:porta do Auth Emulator. Só é aceito se o host for 127.0.0.1 ou localhost E o projeto começar com demo- ; caso contrário a API loga erro e trata Firebase como desligado. Só com ele o servidor aceita token sem assinatura (alg none) do emulador |
| PRAXIS_SIGNUP_MODE | invite | invite = conta nova só com convite; closed = nenhuma conta nova (403 signup_closed). Qualquer outro valor = invite |
| PRAXIS_DELETED_BACKUP_POLICY | purge | purge = apaga backups da conta na exclusão; retain = mantém (decisão G12 pendente do João; só purge é testado como caminho padrão) |
| PRAXIS_MODEL_DAILY_QUOTA | 60 | chamadas de modelo por conta não titular por dia (ask, confront, parse-voice) |
| PRAXIS_TRANSCRIBE_DAILY_QUOTA | 20 | transcrições por conta não titular por dia |
| PRAXIS_ORIGIN_SECRET | ausente | B4. Ausente = trava desligada (comportamento de hoje). Presente = toda /api/* exceto /api/health exige cabeçalho x-praxis-origin igual (comparação em tempo constante), senão 403 origin_locked |
| PRAXIS_DEV_OPEN_AUTH | ausente | B2. Único jeito de abrir a API sem autenticação: PRAXIS_WEB_AUTH=0 + PRAXIS_DEV_OPEN_AUTH=1 + pedido vindo de loopback. Fora disso, auth desligada = 503 |

Constante no código (api/lib/legal.js, exportada e usada pelo front via config): TERMS_VERSION = '2026-12-14-rascunho'. Trocar a versão obriga reaceite.

## 4. Verificação do ID token (api/lib/firebaseToken.js, função pura + cache de chaves)

- Produção: JWT RS256, kid presente nas chaves públicas de https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com (cache pelo max-age, falha de rede = 503 firebase_unavailable, nunca aceita). Biblioteca: jose (dependência nova em api/package.json; nada de firebase-admin).
- Claims exigidos: aud = projeto; iss = https://securetoken.google.com/<projeto>; exp > agora; iat <= agora + 60 s; auth_time <= agora + 60 s; sub string 1 a 128; email_verified === true (senão 403 email_unverified).
- Emulador: só com PRAXIS_FIREBASE_AUTH_EMULATOR válido (seção 3). Mesmos claims, sem assinatura.
- Testes com par de chaves gerado no teste (JWKS injetável): assinatura forjada, kid desconhecido, alg none fora do emulador, aud errado, iss errado, vencido, iat no futuro, sem email_verified, sub vazio. Todos recusados com código.

## 5. Rotas (corpo JSON; erros sempre { error, code })

### 5.1 GET /api/auth/config (pública, existe) · campos novos

```json
{ "webAuthEnabled": true, "loginAvailable": true, "publicDemo": true, "accessRequests": true,
  "signupMode": "invite",
  "termsVersion": "2026-12-14-rascunho",
  "firebase": { "apiKey": "fake-api-key", "authDomain": "demo-praxis-auth.firebaseapp.com", "projectId": "demo-praxis-auth", "emulatorHost": "127.0.0.1:9099" } }
```
firebase = null quando desligado. emulatorHost só aparece em modo emulador.

### 5.2 POST /api/auth/firebase (pública; entra em PUBLIC_API_PATHS)

Pedido: `{ "id_token": "...", "invite_token": "opcional", "accept_terms": { "version": "2026-12-14-rascunho" }, "display_name": "opcional" }`

| Caso | Resposta |
|---|---|
| Firebase desligado | 503 firebase_disabled |
| token inválido (seção 4) | 401 invalid_token (rota /api/auth/*, não derruba sessão no front) |
| email_verified falso | 403 email_unverified |
| identidade ligada a conta normal | 200 `{ user, auth: "session", terms: {...} }` + cookie praxis_sid; atualiza last_login_at |
| identidade ligada a demo ou conta inconsistente | 403 account_unavailable |
| identidade desconhecida, sem invite_token | 404 identity_not_linked |
| identidade desconhecida, PRAXIS_SIGNUP_MODE=closed | 403 signup_closed |
| convite inválido, vencido, usado ou revogado | mesmas respostas que POST /api/auth/invite/:token/accept dá hoje |
| convite ok, sem accept_terms.version vigente | 400 terms_required |
| convite ok + termos ok | 201 `{ user, auth: "session", terms }` + cookie; cria conta (onboarding pending, password_login 0, terms gravados), identidade, marca o convite usado, provisiona o banco da conta, numa transação |

Limite: por sub (10/15 min), por cliente (clientKeyFromRequest de portaLimits.js, 30/15 min) e global (600/15 min). 429 rate_limited com Retry-After.

### 5.3 GET /api/auth/identities (sessão web; chave dos agentes 403 needs_session; demo 403 demo_account)

`{ "identities": [ { "provider": "firebase", "sign_in_provider": "google.com", "email_hint": "j***@example.com", "created_at": "...", "last_login_at": "..." } ], "password_login": true }`

### 5.4 POST /api/auth/identities/firebase (sessão web; mesmas recusas de 5.3)

Pedido `{ "id_token": "..." }`. Exige auth_time de no máximo 10 min (senão 403 reauth_required). Sub já ligado a outra conta = 409 identity_in_use. Conta já com identidade Firebase = 409 already_linked. Ok = 201 `{ identity }`. Nunca troca a conta da sessão.

### 5.5 DELETE /api/auth/identities/firebase (sessão web)

Sem identidade = 404 not_linked. Conta com password_login 0 = 409 last_login_method. Ok = 200 `{ unlinked: true }`.

### 5.6 GET /api/auth/me · campo novo terms (no topo da resposta, ao lado de user)

`{ "user": {...}, "auth": "session", "terms": { "required_version": "2026-12-14-rascunho", "accepted_version": null, "accepted_at": null, "needs_acceptance": true } }`
Titular (legacy) e demo: needs_acceptance false. O mesmo objeto terms, no topo, vem também nas respostas de POST /api/auth/login, POST /api/auth/firebase e POST /api/auth/invite/:token/accept. Front lê terms só desse campo de topo.

### 5.7 POST /api/auth/terms (sessão web, conta normal)

Pedido `{ "version": "..." }`. Versão diferente da vigente = 400 terms_version_mismatch. Ok = 200 `{ terms }`.

### 5.8 POST /api/auth/invite/:token/accept (existe) · mudança

Passa a exigir `accept_terms: { version }` vigente: sem ele 400 terms_required. Grava terms_version e terms_accepted_at na transação que já cria a conta.

### 5.9 DELETE /api/auth/account (sessão web)

Recusas: chave dos agentes 403 needs_session; titular 403 owner_cannot_delete; demo 403 demo_account.
Pedido: `{ "confirm": "EXCLUIR", "password": "..." }` (conta com password_login 1) ou `{ "confirm": "EXCLUIR", "id_token": "..." }` (identidade Firebase ligada, mesmo sub, auth_time de no máximo 5 min). confirm errado = 400 confirm_required. Reautenticação errada = 403 reauth_failed (nunca 401). Limite de 5 tentativas erradas por conta a cada 15 min.
Ordem (uma exclusão por vez no processo; respeita a trava flock do backup.sh para não cortar o backup do dia):
1. Transação no banco de controle: apaga sessões, praxis_oauth_tokens, praxis_oauth_codes, praxis_oauth_grants, praxis_oauth_requests da conta; praxis_mcp_audit.user_id e praxis_invites.used_by viram 'conta-apagada'; apaga praxis_identities; apaga praxis_users (guarda no SQL: legacy_owner = 0 AND is_demo = 0); grava praxis_account_deletions.
2. Fecha as conexões da conta (closeAccountConnections).
3. Apaga data/users/<id>.db, -wal, -shm e uploads/captures/users/<id>/ (id validado pelo padrão hex do createUser, caminho resolvido e conferido dentro da pasta base).
4. Política purge: apaga backups/users/praxis-user-<id>-* (e o que backup_files.py mantiver por prefixo). Cópia externa (RCLONE_REMOTE) não está configurada em produção; fica documentada.
5. 200 `{ "deleted": true, "firebase_delete": true|false }` + cookie apagado. O front chama user.delete() do Firebase quando firebase_delete for true.

### 5.10 B3 · GET /api/ops/backup-meta

Conta não titular recebe só os backups com o próprio prefixo praxis-user-<id> ou `{ "last": null }`. Nunca nome, data ou tamanho do backup do titular.

## 6. Correções do Argos (frente API)

- M1 login por senha: balde conta+cliente 10/15 min; balde conta 100/15 min; balde cliente entre contas 30/15 min; global 600/15 min. Prova: 30 erros na conta B pelo cliente X, depois a senha certa de B pelo cliente Y = 200; 31 erros em contas diferentes pelo mesmo cliente = 429.
- M2 modelo e transcrição: cota diária por conta não titular (seção 3) em ask, confront, parse-voice e transcrição (as três rotas de captures.js), 429 model_rate_limited com retry_after; /ask de conta real passa a reservar orçamento (hoje só demo). Vaga de transcrição: uma vaga reservada ao titular que nenhuma outra conta ocupa, mais o pool comum com no máximo uma transcrição ativa por conta. Titular sem cota diária. Prova: conta A segurando transcrição lenta (python falso) e o titular transcreve (não 429); A passa da cota e recebe 429 em ask, confront, voz e transcrição.
- B1 hash do token de sessão (seção 2.3).
- B2 falhar fechado (seção 3, PRAXIS_DEV_OPEN_AUTH). Prova: PRAXIS_WEB_AUTH=0 sem PRAXIS_DEV_OPEN_AUTH, /api/tasks = 503.
- B3 seção 5.10.
- B4 trava de origem só no código da API, desligada por padrão (seção 3). O lado da borda (Traefik injeta x-praxis-origin numa rota de caminho secreto, rota direta removida, destino novo no vercel.json) fica como roteiro de promoção, só com o sim do João (G11). Nenhum segredo entra no git.
- B8 react-router-dom fora da faixa vulnerável (frente telas).

## 7. 1.7 WhatsApp real só do titular

- API: teste pela composição real do server.js (não por injeção): sessão de convidado com campanha real = 409 real_locked; titular = aceito (canal falso de teste). O teste fica vermelho se ownsChannel em server.js virar () => true.
- Tela: modo real e qualquer texto sobre ativação do envio real só aparecem para legacy_owner true. Convidado vê só o modo simulado, sem menção ao João.

## 8. Telas (frente telas)

- Firebase SDK modular, só firebase/app e firebase/auth, carregado por import dinâmico só em Login, convite e Configurações › Conta. Config vem de /api/auth/config (nada fixo no build). connectAuthEmulator quando emulatorHost vier.
- Login (/entrar e o Login fora das rotas públicas): "Continuar com Google" (popup), "Entrar com e-mail" (Firebase e-mail e senha) e o login atual por usuário e senha continua (o João usa). Botões Firebase só aparecem com config.firebase. Mensagem humana por código: identity_not_linked ("Essa conta Google ainda não tem uma Praxis. Se você recebeu convite, abra o link do convite. Se já usa a Praxis, entre com seu usuário e ligue o Google em Configurações › Conta."), email_unverified (com reenviar verificação), signup_closed, firebase_disabled, rate_limited, invalid_token.
- Convite (/convite/:token): Google, e-mail (criar no Firebase + enviar verificação + tela "confira seu e-mail" com reenviar e "já confirmei"), ou usuário e senha como hoje. Caixa de aceite dos termos obrigatória com links para /termos e /privacidade; sem marcar, botão desabilitado e o servidor recusa de qualquer jeito.
- Páginas públicas /termos e /privacidade: abrem deslogadas, texto vindo de src/content/legal/ (rascunho do Sêneca), mostram a versão e a data. Campo do controlador dos dados aparece como "Pendente: definição do responsável pelos dados" até o João decidir. Link para as duas no rodapé da Landing e no Login.
- Reaceite: conta com terms.needs_acceptance true vê um diálogo bloqueante com os links e "Aceito" (POST /api/auth/terms) antes do app.
- Configurações › Conta (seção nova): formas de entrar (senha, Google com e-mail), "Entrar também com Google" (popup novo, depois POST 5.4), desligar o Google (5.5, escondido quando for o único jeito de entrar), exportar dados (reusa DataExportCard), excluir conta em etapas: 1) oferta de exportar antes; 2) o que some e o que fica (texto honesto, inclui backups pela política); 3) reautenticação (senha ou Google de novo); 4) digitar EXCLUIR; 5) resultado, user.delete() no Firebase, volta para a Landing com aviso. Titular vê "A conta principal não pode ser excluída por aqui" e nenhum botão de excluir. Demo não vê a seção.
- CSP no vercel.json (sem tocar nos rewrites): script-src + https://apis.google.com; frame-src https://*.firebaseapp.com https://accounts.google.com; connect-src + https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com. Repasse /__/auth/* não entra nesta fase (popup não precisa; depende do id do projeto real).
- Qualidade: login e primeiro contato têm que impressionar. Padrão visual Praxis atual (preto, dourado, roxo), botão Google com marca oficial, estados de carregando e erro, foco visível, sem rolagem lateral em 360 e 390, alvos de toque 44 px.

## 9. Testes e provas exigidos

- API: node --test focado nos arquivos novos e tocados, com /usr/bin/node. Arquivos novos: auth.firebase.test.mjs, auth.identities.test.mjs, auth.terms.test.mjs, account.delete.test.mjs, security.login-limits.test.mjs, security.model-quota.test.mjs, security.session-hash.test.mjs, security.fail-closed.test.mjs, security.origin-lock.test.mjs, ops.backup-meta.test.mjs, crm.real-owner.test.mjs.
- Exclusão (prova do Argos A1): criar A e B (e titular com dados), apagar A e conferir: B e titular intactos (marcas e contagens por tabela), arquivos e uploads de A sumiram, backups/users com o id de A sumiram, sessão e token MCP de A dão 401, login de A dá 401, nenhuma linha praxis_oauth_* nem praxis_identities com o id de A; titular e chave dos agentes recebem recusa.
- Regressão do titular: senha do João entra; FORJA_API_KEY lê /api/tasks no escopo legacy; MCP do titular segue.
- Telas: specs com stub em e2e/conta-stubs.js (só leitura, da fundação) em 390 e 1440; depois da junção, a A.N.A. roda um spec sem stub na pilha local com o Auth Emulator (Google simulado, e-mail com verificação pelo endpoint do emulador, convite, vínculo, exclusão).
- Front: npm audit --omit=dev sem react-router; lint, typecheck, build verdes.

## 10. Donos de arquivo

| Frente | Arquivos (só ela edita) |
|---|---|
| Fundação (A.N.A.) | este FROZEN, e2e/conta-stubs.js, .gitignore |
| API (Claude Opus, worktree scratch) | api/** (exceto api/node_modules), docs/MODELO-DE-DADOS.md, docs/ACESSO.md, docs/migration/schema-manifest.json |
| Telas (Gemini, clone /root/repos) | src/**, e2e/conta-*.spec.js (novos), e2e/*.spec.js que testem telas tocadas, vercel.json (só o cabeçalho CSP), package.json e package-lock.json da raiz, public/sitemap.xml |
| Junção (A.N.A.) | scripts/e2e-local-stack.mjs (emulador), e2e/conta-fluxo-real.spec.js, firebase.json/emulator de Auth, relatório |

Ninguém edita arquivo de outra frente. Precisou: para e relata.

## 11. Fora desta fase

1.9 promoção, projeto Firebase real, domínio, VPS nova, planos, Asaas, MCP para convidados (B5 a B7), onboarding de 5 etapas.

## 12. Revisão do Argos (aceita inteira; parecer em plans/praxis-launch-foundation/fase1/argos-revisao-frozen.md)

12.1 (F1) Modo emulador só com PRAXIS_ENV_ONLY=1 ou NODE_TEST_CONTEXT. Host igual, por igualdade exata de string, a 127.0.0.1:<porta> ou localhost:<porta>, e projeto começando com demo-. Faltou qualquer condição: Firebase desligado (config.firebase null, 503 firebase_disabled) e log de erro. /api/health expõe firebase_mode: off | emulator | google. Teste: server.js real sem PRAXIS_ENV_ONLY e com emulador válido dá config.firebase null e token alg none dá 503; hosts 127.0.0.1.x:9099 e localhost.x:9099 desligam; projeto sem demo- desliga.

12.2 (F2) Auth aberta (PRAXIS_DEV_OPEN_AUTH) só com PRAXIS_WEB_AUTH=0, PRAXIS_DEV_OPEN_AUTH=1 e PRAXIS_ENV_ONLY=1, e pedido sem X-Forwarded-For, X-Forwarded-Host e X-Vercel-Forwarded-For. Faltou qualquer um: 503 auth_unavailable. (Socket de loopback não prova nada: o Traefik entrega tudo em 127.0.0.1.) Teste: cada condição ausente dá 503 em /api/tasks; tudo presente mas com X-Forwarded-For também dá 503.

12.3 (F3) Vincular (5.4) e desvincular (5.5) exigem também `password` no mesmo pedido (só contas com password_login 1 vinculam; o titular só vincula com senha). Senha errada: 403 reauth_failed, com o limite de 5 por 15 min da 5.9 (429 depois). Depois de vincular ou desvincular, todas as outras sessões da conta são revogadas. Teste: sessão de A + token novo de X sem senha = 403; 6 senhas erradas = 429; senha certa = 201 e só a sessão atual sobrevive; Origin de fora = 403 (guarda de Origin que já existe).

12.4 (F4) Exclusão, passo 0: a conta entra num conjunto 'apagando' em memória; o middleware recusa pedidos novos dela com 401 e espera até 30 s os que já estão em voo. Passos 3 e 4 rodam com flock -x -w 20 no BACKUP_DIR (resolvido pela mesma regra do praxis-backup.sh: BACKUP_DIR, senão api/backups; PRAXIS_DATA_DIR, senão api/data), via processo filho flock. Sem a trava em 20 s: resposta 200 com files_pending true, o id fica numa fila persistente de purga pendente (tabela praxis_pending_purges, só o id e quando entrou) e o runPortaCleanup conclui depois; a linha some quando a purga termina. captureDirFor recusa conta que não existe (upload em voo não recria a pasta). Teste: processo de teste segura o flock, A é apagada, login de A dá 401 na hora e os arquivos continuam; a trava é solta, a purga conclui; o backup seguinte sai sem A; upload lento de A em voo não deixa arquivo.

12.5 (F5) M1: o balde global conta só falhas e não vale para a conta legacy_owner. Aparelho conhecido: login certo grava o cookie praxis_dev (HttpOnly, aleatório, 180 dias; só o hash no banco, tabela praxis_devices(id, user_id, token_hash UNIQUE, created_at, expires_at), em CONTROL_ONLY_TABLES e apagada na exclusão). Com praxis_dev válido da própria conta, o pedido pula os baldes conta e global e mantém o conta+cliente (10). Promoção com gente de fora exige B4 ligada (vai para o roteiro da 1.9). Teste: depois de 600 erros vindos de 600 clientes falsos, o João entra com a senha certa; com 100 erros na conta dele e XFF rotativo, sem praxis_dev = 429 e com praxis_dev = 200.

12.6 (F6) Exclusão também: zera praxis_invites.name_hint do convite usado por A e apaga o praxis_access_requests ligado (request_id); praxis_identities guarda só email_hint (seção 2.1). Purga com o regex do backup_files.py (^praxis-user-<id>-\d{8}_\d{6}\.db\.gz$) em users/, users/weekly/ e users/monthly/, e remove user_counts[<id>] do last-backup.json. A tela e a política dizem que dados de cadastro podem ficar até 12 meses nas cópias do banco principal (praxis.db), fora do alcance da purga. Teste: ids A e A' com A prefixo de A': só os arquivos de A somem, inclusive weekly e monthly semeados; nome e contato de A não sobram em nenhuma tabela de controle; user_counts sem A.

12.7 (F7) Token: jose com algorithms ['RS256'] fixo; sign_in_provider aceito só google.com ou password (outros: 403 provider_not_allowed); kid desconhecido dispara no máximo 1 nova busca de chaves a cada 30 s. Teste: HS256 assinado com a chave pública como segredo = 401; anonymous com email_verified true = 403; 50 kids aleatórios em 1 s geram no máximo 1 busca no JWKS falso.

12.8 (F8) B4: isento só o pedido local direto (socket loopback E sem X-Forwarded-For, que o Traefik sempre põe). Comparação por sha256 dos dois lados + timingSafeEqual (tamanho diferente = 403, nunca 500). O segredo da borda virá do env da Vercel (middleware), nunca do vercel.json; isso é roteiro da 1.9. Teste: loopback sem XFF passa; loopback com XFF e sem cabeçalho = 403 origin_locked; cabeçalho de tamanho diferente = 403; com a trava ligada a FORJA_API_KEY continua funcionando pelo caminho local.

12.9 (F9) B1: a migração reduz expires_at das linhas convertidas para no máximo agora + 7 dias. Teste: migração 2 vezes = mesmo resultado; expires_at <= 7 d; cookie antigo vale.

12.10 (F10) Termos no servidor: conta normal com terms.needs_acceptance true recebe 403 terms_required em /api/* e no MCP, exceto /api/auth/*, /api/export e DELETE /api/auth/account. Teste: conta com versão velha = 403 em /api/tasks e 200 em export e delete. Front: ao receber 403 terms_required abre o reaceite.

12.11 (F11) 5.2: identidade já ligada + invite_token = login normal, convite intacto. Mesmo sub com 2 convites em paralelo: o segundo recebe 409 identity_in_use sem gastar o convite (UNIQUE dentro de transação IMMEDIATE). Username gerado não vem do e-mail: conta-<hex>. Teste: Promise.all dos dois pedidos cria 1 conta e gasta 1 convite.

12.12 (M2, notas) Cota diária em memória, zera no restart (documentar em docs/ACESSO.md). Pool de transcrição = 1 vaga do titular + FORJA_MAX_ACTIVE_TRANSCRIPTIONS para as outras contas, no máximo 1 ativa por conta. Titular e chave dos agentes seguem dividindo o balde legacy de 20/min (fora do escopo, registrado).
