# Arquitetura da Praxis

Conferido em 06/12/2026 na base `275f043`.

## Do navegador à gravação

O Vite compila o front React. A Vercel serve o bundle e reescreve `/api/*` para o proxy da VPS. O serviço `praxis-api` atende com Express na porta 18556. O React Router escolhe a tela, o TanStack Query mantém as consultas e o cliente HTTP envia o cookie na mesma origem. A publicação exclui a pasta `api/` da raiz. As regras puras que o navegador também usa ficam em `src/lib/apiShared/`, com teste de paridade. [Roteador](../src/App.jsx) · [Cliente](../src/api/praxisClient.js) · [Reescritas](../vercel.json) · [Pacote da Vercel](../.vercelignore) · [Servidor](../api/server.js) · [Paridade](../src/lib/apiShared.test.mjs)

Ao concluir uma tarefa, a rota chama o serviço de rotina. A mudança de estado, o XP, a recorrência e a intenção de sincronizar a agenda, quando cabíveis, entram na mesma transação. A fila do dono com agenda ligada tenta a sincronização depois. Isso permite conferir a tarefa e a fila separadamente quando o evento demora a aparecer. [Rotas de tarefas](../api/routes/tasks.js) · [Serviço](../api/services/routine/tasks.js) · [Fila da agenda](../api/services/routine/calendarQueue.js)

## Identidade e isolamento entre contas

O login verifica a senha no banco de controle e envia o cookie `praxis_sid` com `HttpOnly`, `SameSite=Lax` e `Secure` por padrão. A sessão escolhe o dono da requisição. O SQLite principal, `api/praxis.db`, reúne identidades, sessões e dados do titular legado. As outras contas têm um banco por identificador em `api/data/users/`. `PRAXIS_DATA_DIR` ajusta a raiz desses bancos adicionais. As conexões usam WAL. [Autenticação](../api/praxisAuth.js) · [Inicialização](../api/server.js) · [Bancos por dono](../api/lib/userDbs.js)

A automação envia a chave compartilhada da API e trabalha no escopo do titular legado. Em Negócios, Infra, CRM e Conteúdo, as escritas pela chave também usam `X-Praxis-Actor`. A matriz de cada área limita as ações do autor declarado. No Conteúdo, Íris e Athena podem registrar publicação e resultado. Aprovar, reprovar, pedir ajuste ou criar o lembrete exige a sessão do titular. [Autor de Negócios](../api/services/business/actor.js) · [Matriz de Negócios e CRM](../api/services/business/permissions.js) · [Permissões de Conteúdo](../api/services/content/permissions.js) · [Acesso por rota](ROTAS.md)

## Persistência e leituras

A API de produção usa SQLite. Os serviços portados recebem uma fachada de storage vinculada ao dono da requisição. O registro de domínios exige uma implementação SQLite e uma Firestore. O driver Firestore é injetado nos testes com emulador. A seleção por `PRAXIS_STORAGE` no servidor só aceita `sqlite`. Captura e outras integrações legadas ainda usam SQLite diretamente. [Seleção do motor](../api/storage/runtime.js) · [Fachada](../api/storage/index.js) · [Registro dos domínios](../api/storage/domains/index.js) · [Captura](../api/routes/captures.js) · [Modelo de dados](MODELO-DE-DADOS.md)

A revisão consulta os registros da conta e compara semana ou mês com o período anterior. A API devolve o resultado de cada área separadamente. Em Configurações, a exportação exige sessão e gera um JSON dos dados exportáveis daquele dono. O manifesto dá a lista de tabelas e a política de exportação filtra identidade, inscrições de push e campos de credencial. [Resumo do período](../api/services/reviewSummary.js) · [Rota de exportação](../api/routes/ops.js) · [Leitura do manifesto](../api/storage/domains/dataExport.js) · [Política](../api/lib/exportPolicy.js)

## Relógios, notificações e backup

- A API percorre as contas na virada do dia. Com VAPID configurado, o relógio de Web Push verifica lembretes a cada minuto. Cada aparelho registra sua inscrição pela sessão. As preferências regulam avisos de tarefas, hábitos e fechamento, com janela de silêncio. O service worker exibe a notificação e abre seu destino. [Relógios](../api/server.js) · [Transporte Web Push](../api/lib/webPush.js) · [Lembretes](../api/services/routine/pushClock.js) · [Service worker](../public/sw.js)
- O CRM separa a carteira de cada dono. Na simulação, a fila registra o resultado no banco. O canal real exige o dono do canal, o modo real e a configuração do provedor no servidor. [Fila e regras](CRM.md) · [Canal](../api/services/crm/dispatchChannel.js)
- O instalador do cron agenda o backup diário às 03h15 no relógio da VPS. O job copia o banco principal e os arquivos das outras contas com a API online. Reabre cada gzip, executa `PRAGMA integrity_check` e conta tarefas, hábitos e lançamentos antes de publicar o conjunto. Por banco, mantém 7 dias, 4 domingos e 12 primeiros de mês. O resultado e o último sucesso ficam em `last-backup.json`. O monitor de saúde tem agendamento separado, a cada cinco minutos. [Cron do backup](../scripts/install-praxis-backup-cron.sh) · [Cópia e rotação](../api/scripts/backup.sh) · [Verificação](../api/scripts/backup_files.py) · [Cron de saúde](../scripts/install-praxis-health-cron.sh) · [Ensaio de restauração](COMO-RODAR.md)

A `main` incorporou a auditoria de segurança em `82aba63`, depois da base desta documentação. Para contas adicionais, os metadados de backup passam a expor só o resumo da cópia e um motivo de falha apropriado para exibição. A atualização também alcança a autenticação, a exportação e os cabeçalhos do front. O commit seguinte, `64da8cf`, instalou no fim da cadeia do Express um tratador que responde em JSON. [Estado do sprint](ONDE-ESTAMOS.md)
