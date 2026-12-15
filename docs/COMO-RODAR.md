# Como rodar a Praxis

Conferido em 06/12/2026 na base `275f043`. Os exemplos partem da raiz desta worktree, com Node 22 e as dependências da raiz e de `api/` já disponíveis. O módulo nativo `better-sqlite3` precisa do Node para o qual foi compilado. A [partida rápida no README](../README.md#abrir-uma-cópia-local) abre o front compilado com uma API descartável.

## Desenvolvimento com recarga

**Terminal da API.** Crie uma pasta temporária com o código da API, o manifesto e o link para as dependências já instaladas. A cópia começa com banco novo. Escolha uma senha descartável no prompt. A API recebe apenas o ambiente local indicado e a agenda fica desligada. O observador acompanha os arquivos da cópia. Para testar outra edição da árvore de origem, prepare outra cópia. [Preparação da cópia](../api/test-support/sandboxApi.mjs) · [Inicialização](../api/server.js)

```bash
export PATH=/usr/bin:$PATH
node --version
praxis_dev=$(mktemp -d)
node --input-type=module -e "import { copySandboxApi } from './api/test-support/sandboxApi.mjs'; copySandboxApi(process.argv[1])" "$praxis_dev"
read -rs -p 'Senha local da cópia: ' PRAXIS_APP_PASSWORD
env -i PATH="$PATH" PRAXIS_APP_PASSWORD="$PRAXIS_APP_PASSWORD" PRAXIS_ENV_ONLY=1 PRAXIS_COOKIE_SECURE=0 FORJA_CALENDAR_SYNC_ENABLED=0 HOST=127.0.0.1 PORT=19999 /usr/bin/node --watch "$praxis_dev/api/server.js"
```

**Terminal do front.** Rode o Vite na raiz da worktree e abra `http://127.0.0.1:5499`. Entre com a senha escolhida acima. `VITE_PRAXIS_API` recebe a origem da API, incluindo a porta. O cliente acrescenta `/api/...` em cada chamada. Ctrl+C encerra cada processo no respectivo terminal. Conserve a pasta temporária se for fazer o ensaio de backup abaixo. [Cliente HTTP](../src/api/praxisClient.js) · [Configuração do Vite](../vite.config.js)

```bash
export PATH=/usr/bin:$PATH
VITE_PRAXIS_API=http://127.0.0.1:19999 npm run dev -- --host 127.0.0.1 --port 5499 --strictPort
```

## Testes e build

Na raiz, a checagem de documentação confere rotas e modelo. O lint chama essa checagem no prelint. O build produz `dist/`. Quando mudar uma rota, o menu ou o esquema, regenere os inventários com `node scripts/docs-gen.mjs` e confira as mudanças de Markdown. [Scripts npm](../package.json) · [Teste e contraprovas](tests/docs-gen.test.mjs)

```bash
export PATH=/usr/bin:$PATH
npm run docs:check
/usr/bin/node --test src/lib/*.test.mjs
npm run lint
npm run build
```

**API com SQLite.** Rode `cd api && node --test` para a suíte local do servidor; os casos de Firestore ficam inativos sem emulador. Para exercitar também o driver Firestore nos testes, o Firebase CLI inicia e encerra o emulador. O projeto de demonstração usa as regras locais. O exemplo lê a porta do arquivo escolhido. A configuração versionada usa 18741 e serve para um checkout sem configuração de sprint. O runtime do servidor continua restrito a SQLite. [Configuração versionada](../api/storage/emulator.json) · [Regras locais](../api/storage/storage-deny.rules)

```bash
config_emulador=api/storage/emulator.json
if test -f .agent-context/emulator.json; then config_emulador=.agent-context/emulator.json; fi
porta_emulador=$(node -p 'require("./" + process.argv[1]).emulators.firestore.port' "$config_emulador")
PRAXIS_ENV_ONLY=1 firebase emulators:exec --config "$config_emulador" --only firestore --project demo-praxis-storage \
  "FIRESTORE_EMULATOR_HOST=127.0.0.1:$porta_emulador FORJA_CALENDAR_SYNC_ENABLED= /usr/bin/node --test api/*.test.mjs api/lib/*.test.mjs"
```

**Navegador.** Depois do build, escolha a spec do fluxo em teste. Esta abre Configurações, confere o backup e baixa o JSON da conta. A pilha cria duas contas de teste, serve `dist/` e `/api` na mesma origem e encerra os processos ao fim. Use as portas reservadas para sua frente e o Chromium instalado na máquina. [Pilha local](../scripts/e2e-local-stack.mjs) · [Spec de backup e exportação](../e2e/backup-exportacao.spec.js)

```bash
export PATH="$PWD/node_modules/.bin:/usr/bin:$PATH"
export PRAXIS_E2E_API_PORT=19998 PRAXIS_E2E_WEB_PORT=5498
export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/root/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome
node scripts/e2e-local-stack.mjs -- playwright test e2e/backup-exportacao.spec.js
```

## Backup e restauração na cópia

No terminal da API, depois de encerrar o servidor, use a mesma variável `praxis_dev` da primeira etapa. O wrapper de backup prefere a instalação da VPS quando encontra esse diretório. Por isso o comando aponta explicitamente para a API temporária. Com o ambiente abaixo, a cópia fica no disco local. O job requer Bash, SQLite CLI, gzip, flock e Python 3. [Wrapper](../scripts/praxis-backup.sh) · [Job por banco](../api/scripts/backup.sh)

```bash
env -i PATH="$PATH" PRAXIS_API_DIR="$praxis_dev/api" npm run backup:local
nome_copia=$(node -p 'require(process.argv[1]).daily' "$praxis_dev/api/backups/last-backup.json")
arquivo="$praxis_dev/api/backups/daily/$nome_copia"
env -i PATH="$PATH" PRAXIS_API_DIR="$praxis_dev/api" bash scripts/praxis-restore-check.sh "$arquivo"
```

Confira `verified`, `reason` e `last_success_at` no metadado. O ensaio reabre o gzip e compara, em leitura, as contagens de `tasks`, `habits` e `finance_transactions` com o banco correspondente. A coluna de diferença é atual menos backup. Uma diferença pode representar gravações posteriores. Backups de contas adicionais ficam em `users/`. O nome do arquivo identifica o banco a comparar. [Ensaio](../scripts/praxis-restore-check.sh) · [Integridade, contagens e retenção](../api/scripts/backup_files.py)

Para abrir uma restauração isolada, extraia o gzip em outro diretório. O SQLite deve devolver `ok`. Ao terminar os ensaios, descarte a pasta temporária que você criou. [Verificação do arquivo](../api/scripts/backup_files.py)

```bash
restauro=$(mktemp -d "$praxis_dev/restauro.XXXXXXXX")
gzip -dc -- "$arquivo" > "$restauro/praxis.db"
sqlite3 -readonly "$restauro/praxis.db" 'PRAGMA integrity_check;'
```

Na recuperação operacional, identifique o dono e a data, confira o arquivo em separado e reserve uma janela de manutenção. Pare as escritas e preserve o banco atual com os arquivos WAL e SHM que o acompanham. Com as conexões fechadas, recoloque o banco verificado no caminho daquele dono, sem reaproveitar os arquivos auxiliares da versão anterior. Confira saúde, login e as contagens da conta ao reabrir. [Bancos por dono](../api/lib/userDbs.js) · [Encerramento das conexões](../api/server.js)

## Publicação, alias e smoke

O procedimento de produção foi conferido nos scripts da base. A execução desta frente ocorreu na pilha local.

1. **API.** A operação faz o backup verificado, confere a revisão e publica a API com `npm run ship:api`. O script sincroniza também o manifesto usado na exportação. Quando origem e destino coincidem, encerra antes de reiniciar. Na janela da publicação, a operação confere o processo `praxis-api` e a resposta de `/api/health` na porta 18556. [Sincronização](../scripts/sync-praxis-api-production.sh) · [Entrada de publicação](../scripts/ship-praxis-api.sh)
2. **Front.** `npm run deploy:prod` passa pelo lint e pelo build, publica e extrai o host do deploy da saída de `vercel --prod`. Consulta a listagem de deploys prontos como reserva. Em seguida confirma o alias `onepraxis.app` (o domínio do projeto; nenhum `*.vercel.app` recebe alias manual). O script tolera erro nessa atribuição. Compare o bundle servido pelo alias com o do host imutável da revisão. O mesmo procedimento de alias permite voltar ao último deploy funcional. [Publicação](../scripts/deploy-praxis-front.sh) · [Atribuição e retorno do alias](PRAXIS-DEPLOY-ALIASES.md)
3. **Smoke.** `npm run smoke:prod` usa o alias por padrão. Sem senha, confere página, bundle, saúde e 401 na lista de tarefas. A versão autenticada também verifica tarefas, insights, capturas e metadados de backup. O trecho E2E, ligado por padrão, cria dados de teste e faz a limpeza descrita no script. [Smoke](../scripts/smoke-praxis-prod.sh) · [Gravações do E2E](../scripts/smoke-praxis-e2e.sh)

Para repetir o trecho público do smoke localmente, deixe a cópia da partida rápida aberta em outro terminal. [Partida rápida](../README.md#abrir-uma-cópia-local)

```bash
PRAXIS_BASE=http://127.0.0.1:5498 PRAXIS_APP_PASSWORD= FORJA_APP_PASSWORD= npm run smoke:prod
```

## Credenciais e registros

Os caminhos consultados pela API na VPS são `/root/.hermes/secrets/forja-api.env` (app, agentes e push), `/root/.hermes/secrets/api_keys.env` (chaves de integração) e `/root/.hermes/secrets/gog.env` ou `/root/.openclaw/secrets/gog.env` (agenda). A inicialização também prevê `api/.env` e `.env` locais. A opção `PRAXIS_ENV_ONLY=1` usada na cópia limita a configuração às variáveis passadas ao processo. [Carregamento da configuração](../api/server.js)

Em desenvolvimento, Vite e Express escrevem no terminal. Na VPS, o registro de requisições inclui `rid`, correspondente ao cabeçalho `X-Request-Id`. Os destinos padrão do cron são `/var/log/praxis-forja-backup.log` e `/var/log/praxis-health-watchdog.log`. [Log da API](../api/lib/requestLog.js) · [Cron de backup](../scripts/install-praxis-backup-cron.sh) · [Cron de saúde](../scripts/install-praxis-health-cron.sh)
