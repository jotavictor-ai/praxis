# Praxis · Launch Foundation · Roteiro da promoção 1.9 (onepraxis.app)

> **Atualização 15/12/2026:** a Praxis passou a responder só em `onepraxis.app`. `dopraxis.vercel.app` saiu da Vercel, do Firebase e da lista de origens da API; o texto abaixo é o registro da promoção 1.9 como foi feita.

Escrito em 15/12/2026 pela A.N.A. (sessão praxis-launch-foundation). **Executado em 15/12/2026 (00:00 a 00:40 em Fortaleza), etapas 0 a 7 e 10**, com o sim do João (Duet, 14/12 23:01). Relatório: `shared/decisoes-odin/propostas/2026-12-15-praxis-promocao-1-9-relatorio.md`. Faltam as etapas 8, 9, 11 e 12 (João) e o portão 13.

## O que a execução corrigiu neste roteiro

- **Etapa 1:** as 2 falhas de e-mail eram da pilha local: a CSP dela só abria o emulador real (`PRAXIS_E2E_FIREBASE=1`), e os specs com emulador simulado (`127.0.0.1:9099`) eram barrados pelo navegador antes da rota. Corrigido em `scripts/e2e-local-stack.mjs` (`9fdb7be`).
- **Etapa 3, modelo:** o `gemini-3.5-flash-lite` responde 400 a `reasoning_effort: 'none'` (só aceita `minimal`). Com a troca só no env, a praxIA e o parse de voz caíam em silêncio para as respostas por regra. Corrigido em `api/lib/modelReasoning.js` (`873a32b`); prova: `generated_by: modelo` e `parser: llm` em produção.
- **Etapa 3, cotas:** `PRAXIS_MODEL_DAILY_QUOTA=60` e `PRAXIS_TRANSCRIBE_DAILY_QUOTA=20` gravados explícitos (mesmo valor do padrão do código) e `PRAXIS_SIGNUP_MODE=invite` explícito.
- **Etapa 4:** a Vercel recomendou `A @ 216.198.79.1` + `A @ 64.29.17.1` e `CNAME www 90a135f70fd84ec6.vercel-dns-017.com.` (não o `76.76.21.21`). `vercel domains rm dopraxis.app` pede aprovação humana no CLI: ficou para o João.
- **Etapa 5:** o apex passa a servir o deploy automático do último push; confira se `dopraxis.vercel.app` aponta para o mesmo deploy (`vercel inspect` nos dois) e alinhe com `vercel alias set`.
- **Etapa 10 (Argos, L1 a L3):** segredo só em `production` e com `--sensitive`, lido num subshell; sem `tcpdump -A` (a sonda `praxis-chain-probe.sh` da skill compara o `x-praxis-origin` pelo sha256, com `PRAXIS_PROBE_HOST`); antes de ligar a API, provado `x-middleware-*` = 0 na resposta e nenhum cabeçalho de resposta com o hash do segredo. Cada etapa tem: quem faz, comandos, prova e como voltar atrás. Segredo nenhum aparece em comando, log ou chat: valores vêm de arquivo `600` e só se compara hash.

Legenda: **[A]** A.N.A. executa · **[J]** João faz no console ou no celular · **[V]** verificado ao escrever este roteiro · **[H]** hipótese que a própria etapa prova.

## Fatos de partida [V em 15/12/2026]

| Item | Estado |
|---|---|
| Domínio | `onepraxis.app`, conta Hostinger do João, `active`, vence em 14/12/2027 (API `domains/v1/portfolio`) |
| Zona DNS (Hostinger, NS `*.dns-parking.com`) | `A @ 2.57.91.91` (estacionamento, TTL 60) · `CNAME www onepraxis.app.` (TTL 300) · `MX @ 0 .` (sem e-mail) · `TXT @ "v=spf1 -all"` · `TXT _dmarc "v=DMARC1; p=reject"` |
| Vercel (time `jotaai`, projeto `praxis`) | `onepraxis.app` **não** está no time; `dopraxis.app` ainda está (domínio de terceiro, nunca foi do João: remover na etapa B) |
| Traefik | `/docker/traefik/dynamic/praxis-api.yml`: `Host(openclaw-nbqk.srv1571554.hstgr.cloud) && PathPrefix(/praxis-api)` → `127.0.0.1:18556`, sem `trustedIPs` |
| Firebase | projeto `dopraxis` (Spark), domínios autorizados `dopraxis.firebaseapp.com`, `dopraxis.web.app`, `dopraxis.vercel.app` |
| `usepraxis.app` | na Cloudflare, não é do João: **não usar** |
| Quem chama a API sem passar pela Vercel | Alfred (`praxis_adapter.py`) e scripts do Sêneca: `127.0.0.1:18556` (isentos da B4). `forja-lembrete-diario.py` do Atlas e do Midas usam o IP do Tailscale `100.110.93.24:18556` e **seriam barrados** pela B4, mas não estão em nenhum cron hoje |
| Candidato | branch `ana/lf1-decisoes3` (= `ana/lf1-integracao d9656c6` + decisões 3). `main` andou para `b4f1140` (praxIA e voz só na chave Gemini); a junção é limpa (`git merge-tree` sem conflito) |

## Ordem e por quê

1. **0 a 2**: preparar o candidato e os backups (nada visível para ninguém).
2. **3**: subir o código (API e front) com tudo novo **desligado**: Firebase sem env, B4 sem segredo. O João não percebe diferença, salvo o reentrar uma vez em até 7 dias (B1).
3. **4 a 6**: domínio no ar (Vercel, depois DNS). Independe do código.
4. **7 a 9**: Firebase real ligado e login real testado com o João.
5. **10**: B4 ligada, em duas metades (borda primeiro, API depois). **Obrigatória antes do primeiro convidado de fora.**
6. **11 a 12**: telas do Google (João) e `authDomain` próprio (opcional, melhora o Safari).
7. **13**: convidado de fora só depois do portão final.

Cada etapa só começa com a anterior provada. Se uma prova falhar, volta a etapa e para.

---

## 0. Portão de entrada [A]

- Sim do João para a 1.9 registrado (Duet), com a resposta sobre o modelo da praxIA (etapa 3) e o aviso de 30 dias (texto).
- Termos e privacidade: nenhum `[PENDENTE]` que o usuário veja sem resposta. Hoje faltam o e-mail de contato e o endereço (decisões do João); sem e-mail de contato, os textos não podem ir para gente de fora (o direito de pedir dados exige um canal).
- Argos leu o `middleware.js` (B4 na borda, desenho novo desta rodada; ver etapa 10).

## 1. Candidato sobre a main atual [A]

```bash
cd /root/.hermes/workspaces/apps/praxis
git fetch && git log --oneline -3 main
git worktree add /root/.hermes/cache/scratch/praxis-19 ana/lf1-decisoes3
cd /root/.hermes/cache/scratch/praxis-19 && git rebase main   # ou merge; conflito = parar e olhar
```
Prova: portão inteiro no resultado (`praxis-gate-final.sh <repo> <saida>` da skill), API com emulador e `--test-concurrency=3` com 0 pulados, specs de login e conta (`conta-*`, `contas`, `porta-fluxo-real`) em pilha limpa. **Antes:** fechar a causa das 2 falhas de e-mail e senha com emulador simulado em `conta-login` (caso "trata todos os códigos") e `conta-convite` (caso "Convite por e-mail"), que em 15/12 falharam iguais no candidato e na base `d9656c6` (na Fase 1 passavam). Não promover com elas vermelhas sem saber o motivo.
Voltar: apagar o worktree; nada saiu da máquina.

## 2. Backups e ensaio na cópia [A]

```bash
/root/.hermes/workspaces/apps/praxis/scripts/praxis-backup.sh
sqlite3 /root/.hermes/workspaces/apps/praxis/api/praxis.db ".backup '/root/.hermes/backups/praxis/pre-lf19-$(date +%Y%m%d-%H%M).db'"
cp /root/.hermes/secrets/forja-api.env /root/.hermes/backups/praxis/forja-api.env.pre-lf19   # 600
git -C /root/.hermes/workspaces/apps/praxis rev-parse HEAD                                    # anotar: commit de produção para a volta
scripts/praxis-prodcopy-migration-qa.sh <worktree> <sha> <porta-livre>                        # skill praxis-product-ops
scripts/praxis-digital.sh antes                                                               # contagem + hash por tabela
```
Prova: cópia migrada com contas, integridade e travas ok; `praxis_sessions` da cópia com `expires_at` no máximo agora + 7 dias (B1).
Voltar: nada mudou na produção.

## 3. Código no ar, tudo novo desligado [A]

Env da API (`/root/.hermes/secrets/forja-api.env`), só o que não liga função visível:

| Variável | Valor | Motivo |
|---|---|---|
| `FORJA_MAX_ACTIVE_TRANSCRIPTIONS` | `2` | **N2**: vaga comum de transcrição dos convidados (o titular tem a dele reservada). Sobe se a fila aparecer no log |
| `FORJA_PRAXIA_MODEL` e `FORJA_PARSE_MODEL` | `gemini-3.5-flash-lite` | modelo da praxIA. O atual (`gemini-3.5-flash`) hoje é redirecionado para o `gemini-3.6-flash`, que dobra de preço em 01/01/2027. **Vale para todos, inclusive o João** (modelo por plano é Fase 3/5). Se o João quiser manter o dele, não pôr esta linha agora |
| `PRAXIS_SIGNUP_MODE` | ausente | padrão `invite` |
| `PRAXIS_FIREBASE_*`, `PRAXIS_ORIGIN_SECRET` | **ausentes** nesta etapa | ligam nas etapas 7 e 10 |

```bash
cd /root/.hermes/workspaces/apps/praxis && git merge --ff-only ana/lf1-decisoes3   # depois do rebase
systemctl restart praxis-api && sleep 5 && curl -s 127.0.0.1:18556/api/health
git push origin main
npm run deploy:prod   # conferir "now points to"; senão vercel alias set <deploy> dopraxis.vercel.app
set -a; . /root/.hermes/secrets/forja-api.env; set +a; npm run smoke:prod
scripts/praxis-digital.sh depois                                                     # só a diferença esperada do smoke
```
Prova: health 200; `/api/auth/config` com `firebase: null`; anônimo 401; `FORJA_API_KEY` 200 no escopo legado; MCP do ChatGPT/Claude responde; grep de string nova no bundle do canônico; termos e privacidade abrem deslogados.
Voltar: `git reset --hard <commit de produção anotado na etapa 2>` na árvore da API (hoje `b4f1140`) + `systemctl restart praxis-api` + `vercel alias set <deploy anterior> dopraxis.vercel.app`; banco: restaurar o backup nomeado da etapa 2 só se a migração tiver estragado algo (a migração é aditiva).

## 4. Domínio na Vercel [A]

```bash
cd /root/.hermes/workspaces/apps/praxis
vercel domains add onepraxis.app praxis
vercel domains add www.onepraxis.app praxis
vercel domains inspect onepraxis.app        # anota os registros que a Vercel pedir
vercel domains rm dopraxis.app --yes        # domínio de terceiro preso no time desde jul/2026
```
Esperado [H, confirmar no `inspect`]: `A @ 76.76.21.21` (a Vercel pode mostrar também um IP da faixa nova, `216.198.79.1`; usar o que ela mostrar) e `CNAME www cname.vercel-dns.com` (ou um alvo próprio do projeto `*.vercel-dns-0xx.com`).
Voltar: `vercel domains rm onepraxis.app --yes` (e o www).

## 5. DNS na Hostinger [A, pela API; token em `/root/.hermes/secrets/hostinger.env`]

1. Guardar a zona atual: `GET /api/dns/v1/zones/onepraxis.app` → `/root/.hermes/backups/praxis/onepraxis-zona-pre-lf19.json`.
2. Validar e depois aplicar (`POST .../validate`, depois `DELETE` dos dois registros e `PUT overwrite:true`):

| Ação | Nome | Tipo | Valor | TTL |
|---|---|---|---|---|
| apagar | `@` | A | `2.57.91.91` | |
| apagar | `www` | CNAME | `onepraxis.app.` | |
| criar | `@` | A | valor do `inspect` (esperado `76.76.21.21`) | 300 |
| criar | `www` | CNAME | valor do `inspect` (esperado `cname.vercel-dns.com`) | 300 |
| manter | `@` | MX | `0 .` | |
| manter | `@` | TXT | `"v=spf1 -all"` | |
| manter | `_dmarc` | TXT | `"v=DMARC1; p=reject"` | |

   Não há AAAA, CAA nem ALIAS para remover. MX nulo, SPF e DMARC dizem "este domínio não manda e-mail" e protegem contra falsificação; ficam enquanto não houver e-mail no domínio. Se o João quiser `privacidade@onepraxis.app`, é etapa à parte (encaminhamento de e-mail da Hostinger troca o MX).
3. Ler a zona de volta pela API.
4. Prova: `dig +short A onepraxis.app @1.1.1.1` = alvo da Vercel; `vercel domains inspect onepraxis.app` sem pendência; certificado emitido; `curl -sI https://onepraxis.app` 200 com o título da Praxis no corpo (não a página da Hostinger); `curl -sI https://www.onepraxis.app/termos` 308 para `https://onepraxis.app/termos`; `curl -s https://onepraxis.app/api/health` 200.
5. Depois de 24 h estável: TTL 3600.

Voltar: `PUT overwrite:true` com o JSON guardado no passo 1 (TTL 300 faz a volta valer em minutos). O `dopraxis.vercel.app` não depende do domínio e segue no ar o tempo todo.

## 6. Mesmo app, dois endereços [A]

- O cookie de sessão é do endereço: quem entra por `onepraxis.app` faz login de novo uma vez. `dopraxis.vercel.app` **não** redireciona nesta promoção (smoke, watchdog e sessões abertas usam esse host).
- A API já aceita `https://onepraxis.app` e `https://www.onepraxis.app` como origem do navegador (`api/server.js`). `dopraxis.app` saiu da lista porque não é do João.
- Virar o canônico (redirect `dopraxis.vercel.app` → `onepraxis.app`, watchdog e smoke no domínio novo) é decisão posterior, depois de uma semana de uso real.

## 7. Firebase real ligado [A]

1. Domínios autorizados (Admin API, conta do João logada no `gcloud`/Firebase CLI):
   ```bash
   TOKEN=$(gcloud auth print-access-token)
   curl -s -X PATCH -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: dopraxis" -H 'Content-Type: application/json' \
     "https://identitytoolkit.googleapis.com/admin/v2/projects/dopraxis/config?updateMask=authorizedDomains" \
     -d '{"authorizedDomains":["dopraxis.firebaseapp.com","dopraxis.web.app","dopraxis.vercel.app","onepraxis.app","www.onepraxis.app"]}'
   ```
   Ler de volta com `GET` no mesmo endereço. Sem `localhost`.
2. Chave web restrita por referenciador e por API:
   ```bash
   gcloud services api-keys list --project dopraxis      # achar o id da "Browser key (auto created by Firebase)"
   gcloud services api-keys update <ID> --project dopraxis \
     --allowed-referrers="https://onepraxis.app/*,https://www.onepraxis.app/*,https://dopraxis.vercel.app/*,https://dopraxis.firebaseapp.com/*" \
     --api-target=service=identitytoolkit.googleapis.com --api-target=service=securetoken.googleapis.com
   ```
3. Env da API: `PRAXIS_FIREBASE_PROJECT_ID=dopraxis`, `PRAXIS_FIREBASE_API_KEY=<valor de FIREBASE-PROJETO.md>`, `PRAXIS_FIREBASE_AUTH_DOMAIN=dopraxis.firebaseapp.com`; **sem** `PRAXIS_FIREBASE_AUTH_EMULATOR`. `systemctl restart praxis-api`.
4. Prova: `/api/auth/config` traz o bloco `firebase` com `projectId: dopraxis`; a tela de entrar mostra "Entrar com Google" nos dois endereços; nenhum erro de CSP no console.

Voltar: apagar as três linhas do env + restart (o login Firebase some, senha segue); chave: `gcloud services api-keys update <ID> --clear-restrictions`; domínios: `PATCH` com a lista antiga.

## 8. Teste do login real, com o João [J + A]

Em `https://onepraxis.app`, no celular dele:
1. Entra com usuário e senha (como hoje).
2. Configurações › Conta › Ligar Google (pede a senha) › escolhe a conta Google.
3. Sai e entra de novo **pelo Google**. Depois, o mesmo em `dopraxis.vercel.app`.
4. [A] confere: `praxis_identities` com 1 linha da conta dele (e-mail mascarado); `curl` com `FORJA_API_KEY` = 200 no escopo legado; nenhum 5xx no `journalctl -u praxis-api -o cat | grep '^\[req\]'`.

Se o popup do Google falhar no Safari/iPhone: seguir para a etapa 12 antes de convidar alguém de iPhone.
Voltar: Configurações › Conta › desligar Google (a senha continua).

## 9. Teste de convidado de dentro [A]

Convite de teste criado pelo João (Configurações › Convites) para um e-mail descartável da casa: aceitar por e-mail com verificação real (remetente do Firebase), aceite dos termos, primeiro uso, exportar, **excluir a conta**. Prova: conta e backups dela somem (`users/`, `weekly/`, `monthly/`), titular intacto por contagem e hash. Este teste também prova o e-mail de verificação real (só o emulador foi usado até aqui).

## 10. B4 ligada (trava de origem) [A]

**Desenho** (muda o rascunho do FROZEN §6, que falava em caminho secreto no Traefik): o segredo fica no env da Vercel e o `middleware.js` põe `x-praxis-origin` em todo `/api/*` que a Vercel repassa para a API. Nada de segredo no git nem no `vercel.json`, nenhuma mudança no Traefik. Sem o env, o middleware não faz nada (teste `src/lib/edgeOriginHeader.test.mjs`). O papel do Traefik é só pôr `X-Forwarded-For`: é isso que separa "pedido de fora pelo Traefik" de "agente local direto" (a API isenta só loopback **sem** XFF). Esse comportamento é [H] até a prova do passo 5.

1. Gerar e guardar o segredo (nunca impresso):
   ```bash
   umask 077; printf 'PRAXIS_ORIGIN_SECRET=%s\n' "$(openssl rand -hex 32)" > /root/.hermes/secrets/praxis-origin.env
   ```
2. Vercel, produção e prévia, lendo do arquivo:
   ```bash
   . /root/.hermes/secrets/praxis-origin.env
   printf '%s' "$PRAXIS_ORIGIN_SECRET" | vercel env add PRAXIS_ORIGIN_SECRET production
   printf '%s' "$PRAXIS_ORIGIN_SECRET" | vercel env add PRAXIS_ORIGIN_SECRET preview
   npm run deploy:prod        # middleware passa a mandar o cabeçalho; a API ainda ignora
   ```
3. Provar que o cabeçalho chega (sem a trava ligada): `scripts/praxis-chain-probe.sh` da skill, ou `tcpdump -i lo -A 'tcp dst port 18556'` lendo só o pedido marcado `?probe=<marca>` vindo de `https://onepraxis.app/api/health?probe=<marca>` **e** de `https://dopraxis.vercel.app/api/...`; comparar o `sha256` do valor capturado com o do arquivo, sem imprimir o valor.
4. API: acrescentar a linha de `praxis-origin.env` ao `forja-api.env` e `systemctl restart praxis-api`.
5. Provas, nesta ordem:
   - `curl -s -o /dev/null -w '%{http_code}' https://onepraxis.app/api/auth/me` = **401** (não 403): borda passa.
   - O mesmo em `https://dopraxis.vercel.app/api/auth/me` = 401.
   - `curl -s https://openclaw-nbqk.srv1571554.hstgr.cloud/praxis-api/api/auth/me` = **403 `origin_locked`**: prova que o Traefik põe XFF. **Se der 401 ou 200, a isenção local está vazando: voltar o passo 4 na hora.**
   - `curl -s https://openclaw-nbqk.srv1571554.hstgr.cloud/praxis-api/api/health` = 200 (saúde é isenta).
   - `curl -s -H "Authorization: Bearer $FORJA_API_KEY" 127.0.0.1:18556/api/tasks?limit=1` = 200 (agentes).
   - Alfred: `business.deals.get` pelo `hermes_apps_access` vivo = ok.
   - `npm run smoke:prod` verde; watchdog sem alerta por 15 min; login do João e do convidado de teste pelos dois endereços.
6. Consumidores fora do loopback: os dois `forja-lembrete-diario.py` (Atlas e Midas) estão sem cron; se voltarem, trocar o `BASE` para `http://127.0.0.1:18556` por handoff ao dono.

Voltar: tirar a linha do `forja-api.env` + `systemctl restart praxis-api` (efeito imediato; a borda pode continuar mandando o cabeçalho, ele é ignorado). Para desligar a borda também: `vercel env rm PRAXIS_ORIGIN_SECRET production --yes` + deploy.

## 11. Telas do Google [J, guiado pelo Odin]

Depois do domínio no ar (etapa 5). Tudo no projeto **`dopraxis`**, logado na conta Google do João.

1. **Provar que o domínio é dele** (o Google exige antes de aceitar links do domínio na tela de permissão):
   - Google Search Console › Adicionar propriedade › **Domínio** › `onepraxis.app` › copiar o TXT `google-site-verification=...`.
   - [A] cria o TXT em `@` pela API da Hostinger. **Cuidado:** o `PUT` com `overwrite:true` troca o conjunto inteiro de TXT do nome `@`; o pedido leva os dois valores juntos (`"v=spf1 -all"` e o `google-site-verification=...`). Lê de volta.
   - [J] clica em Verificar.
2. **Google Cloud console › Google Auth Platform (antigo "Tela de permissão OAuth") › Branding:**
   - Nome do app: `Praxis`. E-mail de suporte: o do João.
   - Logo: PNG quadrado 120×120 (o símbolo da Praxis em fundo escuro; a A.N.A. exporta de `public/` se ele quiser). Com logo, o Google pede verificação da marca (alguns dias; o login segue funcionando com o aviso padrão enquanto isso).
   - Página inicial: `https://onepraxis.app`
   - Política de privacidade: `https://onepraxis.app/privacidade`
   - Termos de serviço: `https://onepraxis.app/termos`
   - Domínios autorizados: `onepraxis.app` (e manter `dopraxis.firebaseapp.com`).
   - E-mail de contato do desenvolvedor: o do João.
3. **Público:** "Externo", status **Em produção** (só os escopos básicos `email`, `profile`, `openid`; não pede revisão de escopo).
4. **Firebase console › Authentication › Modelos › Verificação de endereço de e-mail:** nome do remetente `Praxis`, assunto e texto em português, responder para o e-mail de contato. Não personalizar o domínio do remetente agora (pede registros de e-mail no DNS).
5. [A] confere: a tela do Google mostra "Praxis" e os links abrem.

Voltar: os campos são editáveis a qualquer momento; tirar o logo cancela a verificação da marca.

## 12. Opcional: `authDomain` próprio (popup no Safari/iPhone) [A + J]

Faz o popup do Google abrir em `onepraxis.app` em vez de `dopraxis.firebaseapp.com` (evita o bloqueio de armazenamento de terceiros do Safari e esconde o nome interno).
1. Código (rodada curta com teste): no `vercel.json`, antes da regra que manda tudo para o `index.html`, `{ "source": "/__/auth/:path*", "destination": "https://dopraxis.firebaseapp.com/__/auth/:path*" }`; na CSP, `frame-src 'self' https://*.firebaseapp.com https://accounts.google.com`.
2. [J] Google Cloud console › Credenciais › cliente OAuth "Web client (auto created by Google Service)" › URIs de redirecionamento: acrescentar `https://onepraxis.app/__/auth/handler`.
3. [A] `PRAXIS_FIREBASE_AUTH_DOMAIN=onepraxis.app` + restart; repetir a etapa 8 num iPhone.
Voltar: env de volta para `dopraxis.firebaseapp.com` + restart.

## 13. Portão do primeiro convidado de fora [A, com sim do João]

Todos verdes: etapas 3 a 10 provadas; **B4 ligada** (etapa 10.5); N3 no ar (este candidato); termos sem `[PENDENTE]` visível; aviso de 30 dias respondido; o João sabe do risco aceito da Gemini API (termos adicionais pedem 18+; ele decidiu sem idade mínima e praxIA para todos). Vercel Hobby proíbe uso comercial: vale para o beta grátis, **antes de cobrar** (Fase 3) muda de plano.

## Quem faz o quê, em uma linha

- **João:** o sim da 1.9; e-mail de contato e endereço para os termos; aviso de 30 dias; etapa 8 (login real); etapa 11 (Search Console, tela do Google, modelo de e-mail); etapa 12.2 se for fazer.
- **A.N.A.:** todo o resto, em ordem, parando na primeira prova que falhar.
