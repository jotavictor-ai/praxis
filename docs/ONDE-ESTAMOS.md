# Onde estamos na Praxis

Conferido em 06/12/2026. A documentação foi exercitada na base `275f043`. A `main` consultada chegou a `64da8cf`, depois da auditoria de segurança integrada em `82aba63`. João organiza a rotina e o dinheiro na Praxis. Negócios acompanha clientes e oportunidades, o CRM acompanha a carteira comercial e Conteúdo acompanha peças até a medição do resultado. A aba Revisar compara a semana ou o mês com o período anterior. [Telas e menu](ROTAS.md) · [Modelo de dados](MODELO-DE-DADOS.md)

## Entregas de 5 e 6 de dezembro

| Frente | Commit | O que está na base |
| --- | --- | --- |
| P1, sistema visual | `07ded9b` | As páginas de módulo compartilham cabeçalho, abas em pílula, números de destaque e estados vazios com ação. [Sistema visual](DESIGN.md) |
| P2, sequência e foco | `75a15fd` | Tarefas e hábitos alimentam a sequência do dia, os marcos e o mapa do ano. O foco limita a duração registrada a 12 horas por sessão e 24 por dia. [Sequência](../api/lib/dayStreak.js) · [Mapa](../src/components/dashboard/YearHeatmap.jsx) · [Tetos](../api/lib/focusLimits.js) |
| P3, Praxis IA e tarefas | `ec74591` | Quatro perguntas consultam semana, hábito, adiamentos e foco. A busca localiza registros, o quadro move cartões sem arrastar e o aviso de duplicado permite escolher como seguir. [Perguntas](../src/pages/PraxisIa.jsx) · [Busca](../src/components/layout/GlobalSearch.jsx) · [Quadro](../src/components/habits-tasks/TaskBoard.jsx) · [Duplicados](../src/components/shared/DuplicateChoice.jsx) |
| P4, notificações | `1788995` | Configurações mostra o estado do aparelho e permite testar avisos. O relógio respeita horário de tarefa ou hábito, silêncio e fechamento opcional do dia. [Card de push](../src/components/settings/PushCard.jsx) · [Decisão de envio](../api/lib/pushReminders.js) |
| N1, tipografia | `afea487` | Títulos e destaques usam Bricolage Grotesque, o corpo usa Geist e a Geist Mono aparece em relógios e dados tabulares. [Estilos](../src/index.css) |
| N2, Negócios | `3898613`, ajuste `7182ad6` | As cinco abas ganharam gráficos. O funil usa cor por estágio e apresenta oportunidades sem valor informado. Dinheiro e Infra distinguem ausência de dados. [Tela](../src/pages/Negocios.jsx) · [Cores de estágio](../src/lib/businessStageColors.js) |
| N3, carteira do CRM | `fd1b75e` | Contas e contatos têm ficha, próxima ação, metas e positivação. O Radar Quem Esfriou consulta o histórico de compras e verifica cobertura. A importação reconhece a repetição do arquivo. [CRM](CRM.md) · [Importador](../api/services/crm/import.js) |
| N4, campanhas do CRM | `fb92ece` | A prévia mostra público e mensagem por conta. A simulação percorre a fila com intervalo de 1 a 2 segundos, de segunda a sábado, das 8h até antes das 18h em Fortaleza, com teto de 200 sucessos no dia. O canal real depende das travas do servidor e da decisão do João. [Regras de disparo](../api/lib/crmDispatch.js) · [Canal](../api/services/crm/dispatchChannel.js) |
| Q, qualidade | `6c91cce` | A visão financeira do Hoje passou a ler saldos e assinaturas em lote. A revisão usa datas civis de Fortaleza. Compras e Ideias preservam rascunhos. A varredura também corrigiu contraste, foco e nomes acessíveis. [Teste das leituras](../api/finance.overview-leituras.test.mjs) · [Semana](../api/lib/week.js) · [Compras](../src/pages/Compras.jsx) · [Ideias](../src/pages/Ideas.jsx) |
| Conteúdo | `79ffd22` | O quadro tem sete etapas, de Ideia a Medido. O serviço registra cada alteração da peça no histórico. Só a sessão do titular decide a aprovação. O lembrete de revisão cria uma tarefa. [Quadro e autores](CONTEUDO-AGENTES.md) · [Serviço](../api/services/content/index.js) |
| Backup e exportação | `4d40088` | O backup verifica o gzip de cada banco antes de guardá-lo. Há rotação por conta e ensaio de restauração em leitura. Em Configurações, a sessão baixa os dados exportáveis da própria conta em JSON. [Backup](../api/scripts/backup.sh) · [Ensaio](../scripts/praxis-restore-check.sh) · [Exportação](../api/routes/ops.js) |
| Revisão do período | `2ac8fa2` | A semana e o mês comparam nove áreas. Cada bloco informa quando falta registro e pode falhar separadamente. O resumo é de leitura. A reflexão escrita continua na aba Semana. [Resumo por área](../api/services/reviewSummary.js) · [Tela](../src/pages/WeeklyReview.jsx) |
| Publicação do front | `275f043` | O script obtém o host da saída do deploy para mover o alias. A listagem de deploys prontos fica como alternativa. [Script de publicação](../scripts/deploy-praxis-front.sh) |
| Auditoria de segurança | `e895de2`, integrada em `82aba63` | A troca da senha configurada do titular encerra suas sessões anteriores. O login limita tentativas por conta. A exportação filtra credenciais também nos objetos aninhados, a API reduz os detalhes internos nas respostas e a Vercel define cabeçalhos de segurança. O diff pode ser consultado com `git show e895de2`. |
| Respostas de erro da API | `64da8cf` | O tratador final do Express devolve erros em JSON. Um corpo JSON inválido recebe 400, um corpo acima do limite recebe 413 e uma exceção inesperada recebe 500. A resposta traz uma mensagem curta em `error`. |

O ajuste `aacd291` tirou as importações de `api/` do front. As regras compartilhadas com o navegador ficam em `src/lib/apiShared/`, com paridade testada. [Teste do front](../src/lib/apiShared.test.mjs)

## Operação

Frentes fica em `/frentes` e guarda próximo passo, bloqueio e histórico. A conclusão confere se o passo visto pela pessoa ainda é o atual. O link Jota Fit e os endereços antigos de treino e nutrição abrem o app próprio. [Serviço de frentes](../api/services/personal/projects.js) · [Destino do Jota Fit](../src/components/jota-fit/JotaFitRedirect.jsx)

O endereço do app é `onepraxis.app` (único desde 15/12/2026). O roteiro de operação cobre publicação, conferência do alias, smoke e restauração. A verificação desta documentação usou servidores locais e bancos descartáveis. [Arquitetura](ARQUITETURA.md) · [Como rodar e publicar](COMO-RODAR.md)
