# CRM da Praxis

Conferido em 06/12/2026 na base `275f043`. [Rotas e permissões](ROTAS.md) · [Tabelas do CRM](MODELO-DE-DADOS.md#crm)

Em **CRM**, João acompanha as farmácias da carteira e os leads. Clientes permite buscar nome, cidade ou CNPJ e filtrar por frescor, etiqueta e próxima ação. Radar ordena os retornos comerciais. Metas acompanha o setor e a positivação. Uma conta abre por `/crm?conta=<id>`. As abas usam `?aba=clientes|radar|metas|disparos`.

## Modelo

| Tabela | Conteúdo e identidade |
| --- | --- |
| `crm_accounts` | Conta com origem, situação comercial, carteira atual, etiquetas e uma próxima ação. CNPJ e vínculo de negócio são únicos quando preenchidos. A origem identifica a conta pelo par `source, source_ref`. |
| `crm_contacts` | Contato por conta e telefone normalizado com +55 e DDD. A mesma pessoa pode estar em duas contas. Guarda papel, indicador de principal e bloqueio. |
| `crm_purchases` | Uma linha por conta, mês e fonte. Preserva centavos inteiros, zero, estorno e valor desconhecido. |
| `crm_goals` | Meta de 100%, de 110% e realizado do setor, em centavos, por mês. |
| `crm_events` | Histórico da conta com autor, instante, tipo e detalhes. A substituição de uma ação guarda o retorno anterior e o novo. |
| `crm_imports` | Recibo por SHA-256, com contagens e autor. O cursor permite retomar uma carga interrompida. O recibo entra na conferência de contagens quando concluído. |

As implementações SQLite e Firestore usam a mesma definição de colunas. O SQLite tem índices únicos e o Firestore reserva cada chave natural em uma sentinela por dono, na mesma transação da linha. Os testes exercitam o Firestore no emulador. O servidor aceita somente `PRAXIS_STORAGE=sqlite`; Firestore entra apenas por injeção nos testes.

A conta do CRM representa a farmácia ou o lead. Um cliente em Negócios representa quem paga ao negócio do João. A ficha pode apontar para um cliente existente por `biz_client_id` e abri-lo em Negócios. A escolha, troca e remoção do vínculo só gravam no CRM.

## Compras, frescor e Radar

O dia e o mês de referência são os de Fortaleza. Nos doze meses fechados, uma compra exige **demanda positiva** da distribuidora. No mês corrente, exige **faturado positivo** do João. Valores nulos, zerados e estornos não comprovam compra. A ficha mantém os lançamentos das duas fontes para consulta e identifica a fonte de cada valor. A barra do mês representa a fonte usada para o frescor.

A cobertura exige pelo menos uma linha de demanda no último mês fechado e uma de faturado no corrente. Valem linhas de qualquer conta da base, inclusive fora da carteira atual, com qualquer valor. Quando falta uma das fontes, o Radar informa os meses pendentes e retorna uma lista vazia. O resumo devolve `null` em `cooled_count` e `at_stake_cents`, com o motivo em `missing_months`.

A última compra determina a distância em meses até o corrente. Uma compra no mês atual ou no anterior deixa a conta **Em dia** (`em_dia`), inclusive durante uma pendência de cobertura. Nesse período, todas as demais ficam **Aguardando dados** (`aguardando_dado`) na lista e na ficha. Com a cobertura completa, uma distância de dois meses ou mais resulta em **Esfriou** (`esfriou`) quando há pelo menos dois meses fechados com compra ou **Poucas compras** (`poucas_compras`) quando há apenas um. Quem não tem compra na janela fica **Sem histórico** (`sem_historico`).

O Radar inclui apenas contas da carteira atual que esfriaram. Ordena primeiro pela média dos meses fechados com demanda positiva, arredondada ao centavo (**valor em jogo**), depois pela maior distância desde a compra e, em caso de empate, pelo nome. Um retorno agendado recebe um selo. O resumo conta essas contas e soma seus valores em jogo. A pílula Esfriou conta as contas que atendem aos filtros da lista e mostra zero enquanto falta cobertura.

A positivação mensal divide o número de contas da carteira atual com **faturado positivo** no mês pelo total da carteira atual. A série de seis meses das Metas usa esse mesmo cálculo para cada mês, inclusive os fechados. Sem linha de faturado em toda a base, o mês tem positivação nula e a tela mostra “Sem dado”. Se houve faturado e nenhuma conta da carteira positivou, o percentual é 0% para uma carteira com contas. O realizado das metas vem do setor. A falta é o saldo para a meta de 100%, com piso zero.

Etiquetas aceitam até 30 caracteres cada e 12 valores distintos por conta. A API remove acentos, espaços excedentes e duplicatas. Uma próxima ação tem título e data local. Definir outra substitui a anterior. Concluir limpa os dois campos e registra a ação feita. Uma data anterior a hoje está vencida.

## API

Todas as rotas abaixo usam `/api/crm`. Leituras exigem sessão ou chave de agente. A sessão escreve como `joao`. Escritas com chave exigem `X-Praxis-Actor`. A matriz permite operações de cadastro a João, A.N.A., Alfred e Atlas. A.N.A. e Atlas importam; o Atlas responde pela parte RCA (carteira, compras e metas). O catálogo do conector do Alfred não expõe operações `crm.*`. [Matriz da API](../api/services/business/permissions.js) · [Contrato do conector](../api/contracts/alfred.json)

| Método e caminho | Entrada | Saída |
| --- | --- | --- |
| GET `/accounts` | `q, state, action, tag, kind, portfolio` | Lista de contas com frescor, contato principal e situação da ação. Vencidas primeiro, depois nome. |
| POST `/accounts`, PATCH `/accounts/:id` | Cadastro manual com nome. PATCH exige `revision`. Chaves omitidas preservam os campos e `null` limpa campos opcionais. | Conta e revisão, com 201 na criação. Revisão antiga ou chave em uso retorna 409. |
| GET `/accounts/:id` | Identificador da conta | Cadastro, contatos, 13 meses de histórico, fontes de compra, frescor, próxima ação, vínculo e eventos. |
| PUT `/accounts/:id/next-action`, POST `/accounts/:id/next-action/done` | `{title,due}` ou `{}`. Aceitam revisão. | Conta com a ação alterada ou concluída. |
| POST `/accounts/:id/contacts`, PATCH e DELETE `/contacts/:id` | Telefone na criação, nome, papel e indicadores opcionais. | Contato criado (201), alterado (200) ou `{removed:true}`. |
| POST `/accounts/:id/notes`, PUT `/accounts/:id/biz-client` | `{text}` ou `{biz_client_id}`, com `null` para remover o vínculo. | Conta atualizada. Vínculo inexistente retorna 400, ocupado retorna 409. |
| GET `/radar`, GET `/summary` | Nenhuma | Lista ordenada e meses faltantes, ou total da carteira, positivação, contas que esfriaram, valor em jogo e ações vencidas. |
| GET `/goals?months=6`, GET `/counts` | De 1 a 13 meses, com padrão 6 | Metas, percentuais, falta e positivação por mês, ou contagem das seis tabelas. |
| POST `/import` | Exportação JSON de até 2 MB e `dry_run` booleano. O script envia o modo na query. | Contagens por tabela, recusas e conflitos agregados por motivo, indicador de repetição e recibo da aplicação. |

## Carga e conferência

Com uma API local de teste e uma chave descartável em `FORJA_API_KEY`, defina `PRAXIS_LOCAL_API` com a origem dessa API e `ARQUIVO_DA_CARGA` com o caminho do JSON de entrada. Simule e confira as contagens antes de aplicar. [Script de importação](../api/scripts/crm-import.mjs)

```bash
/usr/bin/node api/scripts/crm-import.mjs --base "$PRAXIS_LOCAL_API" --file "$ARQUIVO_DA_CARGA"
/usr/bin/node api/scripts/crm-import.mjs --base "$PRAXIS_LOCAL_API" --file "$ARQUIVO_DA_CARGA" --apply
```

O arquivo contém listas de empresas, contatos, demanda mensal, faturado mensal e metas do setor. As empresas entram como clientes da carteira RCA, com participação atual indicada por `na_carteira`. O telefone inválido é recusado, e o bloqueio da origem acompanha o contato. A carga preserva registros ausentes de um novo arquivo.

O script envia os bytes do arquivo e pede um plano independente antes de cada aplicação. Para chamadas JSON que incluem o modo no corpo, a API calcula o hash da serialização da exportação sem esse campo. Repetir um arquivo aplicado devolve o recibo existente. Em arquivo novo, as chaves de origem conciliam os registros. A conta e o contato guardam os últimos valores aplicados por campo. Uma edição manual divergente prevalece e a resposta conta o conflito pelo campo.

Cada bloco grava dados e cursor juntos. Após interrupção, o mesmo arquivo retoma o trecho pendente. As contagens da resposta refletem o trabalho dessa chamada. O recibo guarda o total da carga. O script compara antes e depois em cada tabela, usando `depois = antes + criados` na aplicação e igualdade na simulação. Divergência de contagens encerra com código 1.

## Disparos

Em **CRM › Disparos**, dê um nome à campanha, combine os filtros e escreva a mensagem. A prévia mostra o texto de cada conta, quem ficou de fora e a previsão de término. Enfileirar congela esses textos e destinos. **Toda campanha nasce em simulação por padrão.** O envio real exige a habilitação do canal da conta e um rascunho em modo real. O resultado aparece na ficha da conta. Os links de telefone e WhatsApp na ficha abrem ações manuais do dispositivo. [Campanhas](../api/services/crm/campaigns.js) · [Travas do canal](../api/services/crm/dispatchChannel.js)

### Público e mensagem

- Os filtros se combinam por E. `carteira` seleciona a carteira atual. `nao_positivou` seleciona contas da carteira sem faturado positivo no mês. Se a base ainda não recebeu o faturado do mês, a prévia avisa e aguarda os dados. `esfriou` usa o mesmo estado de frescor da ficha. `etiqueta:<valor>` usa a etiqueta normalizada.
- Cada conta recebe um item. O contato principal tem preferência. Na falta de um principal disponível, entra o primeiro contato válido e desbloqueado na ordem de identificador. A prévia distingue falta de contato, bloqueio, telefone inválido e conta com item pendente ou em andamento em outra fila, inclusive pausada. A prévia completa identifica também telefones repetidos entre contas incluídas.
- `{nome}` usa o primeiro nome do contato, com o nome da loja como alternativa. `{loja}` usa o nome da conta. Texto vazio, chaves incompletas, variável desconhecida e mensagem renderizada acima de 1000 caracteres precisam de correção.
- A fila confere novamente o contato antes de reservar o item. Se o telefone mudou, foi removido ou foi bloqueado desde a prévia, o item fica pulado.

### Fila e histórico

A campanha percorre `rascunho → na_fila → rodando → concluida`. Pode ficar `pausada` e retomar; o envio real pode ficar `incerta` até reconciliação. Cancelar marca `cancelada`, pula os itens pendentes e preserva o histórico. Uma tentativa já reservada pode terminar. Os itens passam de `pendente` para `enviando`, depois para `simulado`, `enviado`, `incerto`, `falhou` ou `pulado`. A tela informa contagens, próximo envio, motivo da espera e consumo do dia.

Há uma campanha rodando por dono. O canal de trabalho configurado no servidor pertence à conta do João. As outras contas usam a própria simulação. O relógio usa o fuso de Fortaleza, de segunda a sábado, das 08h até antes das 18h. Sorteia uma espera de 1 a 2 segundos e guarda o próximo horário. O limite é de 200 sucessos por data local somando as campanhas da carteira, inclusive os simulados. A fila volta na próxima abertura. Depois das 18h de sábado, volta segunda às 08h. A previsão usa 1,5 segundo por item e considera as campanhas à frente, a janela e o limite.

| Tabela | O que guarda |
| --- | --- |
| `crm_campaigns` | Rascunho, modo, revisão, estado e datas. A reserva única do canal impede duas campanhas rodando na mesma carteira. |
| `crm_campaign_items` | Uma linha por campanha e conta, com contato, texto, tentativas e resultado. As reservas impedem repetição na fila e durante uma tentativa. |
| `crm_send_days` | Contador e próximo instante permitido, por dia local da carteira. |
| `crm_inbound` | Recibo único por identificador externo, resposta, conta e item associado. |

A reserva do item é confirmada antes de chamar o adaptador. A simulação usa apenas o banco. Uma reserva simulada vencida volta à fila com a tentativa contada, respeitando o máximo de três. No canal real, 2xx guarda o recibo quando disponível; 4xx encerra o item. O tratamento de resultado incerto está descrito abaixo.

### Rotas de disparos

Os caminhos abaixo usam o prefixo `/api/crm`. A sessão ou chave autoriza leitura. As escritas de campanha seguem a matriz de edição do CRM. O retorno tem autenticação própria.

| Método e caminho | Entrada | Resposta |
| --- | --- | --- |
| POST `/campaigns` | `name, audience: string[], template, mode?` | 201 com rascunho e revisão. O padrão é `simulado`. |
| PATCH `/campaigns/:id` | `revision` e campos do rascunho | Rascunho com nova revisão. |
| POST `/campaigns/preview` | `audience, template?` para consultar o público, ou `id, revision` para conferir um rascunho | `included, excluded, count, excluded_count, estimate, now, revision, preview_token`. A consulta não grava. Só a prévia do rascunho emite o recibo. |
| GET `/campaigns/:id/preview` | Identificador de rascunho | Prévia completa sem escrita: `messages` com todos os destinatários, telefones, textos renderizados e `scheduled_at`; `included`, `excluded`, `counts_by_situation`, `duplicates`, `invalid_numbers`, `estimate`, `daily_limit`, `sent_today`, `preview_hash` e `preview_token`. |
| POST `/campaigns/:id/enqueue` | `revision` e `preview_token` para simulação; `revision` e `preview_hash` da prévia completa para envio real | Campanha na fila ou rodando. Revisão, seleção, contato, texto, consumo diário ou fila divergentes exigem nova prévia (409). Envio real sem `preview_hash` também retorna 409. |
| POST `/campaigns/:id/pause`, `/resume`, `/cancel` | Corpo vazio | Campanha no novo estado. Transição indisponível retorna 409. |
| POST `/campaigns/:id/items/:itemId/reconcile` | `revision, resolution: sent\|not_sent, note` | Só a sessão do João confirma o resultado após conferir no canal. `not_sent` reenfileira; revisão ou estado divergente retorna 409. |
| GET `/campaigns`, GET `/campaigns/:id` | Sem corpo | Lista em `campaigns` ou campanha com `items`. Inclui modo do canal e da campanha, contagens por estado, próximo horário, motivo da espera, consumo do dia e janela. |
| GET `/dispatch/health` | Sem corpo | `counts` por estado, inclusive `incerto`; `oldest_pending_age_seconds`; `last_clock_run_at`; `failure_rate_24h` com `failed`, `total` e `rate`. |
| POST `/inbound` | Bearer da API, `X-Praxis-Actor: whatsapp-control` e `external_id, phone, text, received_at` (ISO com fuso) | `id, outcome, account_id, campaign_item_id`. Repetição devolve `duplicado` e preserva o recibo original. |
| GET `/accounts/:id` | Identificador | A ficha inclui até 20 disparos com resultado e 20 respostas, dos mais recentes para os mais antigos. |

O retorno normal cria uma tarefa **Responder** para hoje, ligada à conta pela descrição e pelo evento. Uma próxima ação existente é preservada. Pedidos com as palavras inteiras *parar*, *sair*, *pare*, *não quero* ou *descadastrar* bloqueiam o telefone nas contas correspondentes, sem criar tarefa. A comparação ignora caixa e acentos. Sem conta correspondente, o recibo fica como `sem_conta`. Para um telefone compartilhado, a resposta fica com a conta do último disparo anterior à resposta ou, na ausência dele, com o contato principal disponível na ordenação. A Praxis expõe o receptor. O encaminhamento de mensagens depende da configuração externa do WhatsApp Control.

Os horários de `messages` são estimativas por destinatário com intervalo médio de 1,5 segundo, considerando fila anterior, janela e limite diário. O relógio sorteia o intervalo real de cada tentativa. O hash vincula o rascunho e a lista completa de inclusões, exclusões e diagnósticos ao estado da fila e ao consumo diário. O horário previsto muda com o relógio, mesmo quando o hash permanece igual. Uma alteração de contato invalida o hash. A interface atual ainda precisa enviar `preview_hash` para aprovar campanhas reais; a API rejeita a aprovação antiga baseada apenas em `preview_token`.

Em `/dispatch/health`, a idade mede o tempo desde a entrada do item pendente na fila. Para itens antigos sem esse registro, usa o próximo horário de tentativa como referência. A taxa considera tentativas registradas nas últimas 24 horas; `falhou`, `incerto` e `repetir` contam como falha. Sem tentativas, a taxa é zero. `last_clock_run_at` é o último ciclo do relógio neste processo e fica nulo antes do primeiro ciclo. Cada tentativa gera um evento persistido e uma linha JSON com campanha, item, modo, tentativa, resultado, código permitido e telefone mascarado, sem nome, mensagem ou telefone completo.

### Política final de reenvio (PG-04, definitiva desde 06/12/2026)

Decisão do João (delegada à Íris em 06/12/2026): a trava que nasceu como política interina passa a ser a regra definitiva do envio real.

- **Nunca reenviar no escuro.** Timeout, 5xx ou queda no meio da reserva real não geram nova tentativa automática, porque a mensagem pode ter saído.
- **Status incerto primeiro, reconciliação depois.** O item e a campanha ficam `incerto` até alguém conferir o canal e registrar a evidência pela sessão do João (enviado, ou não enviado e reenfileirar).
- **Nenhum reenvio antes da reconciliação.** Nenhum item da campanha volta ao canal enquanto houver incerteza; falhas definitivas (4xx, telefone inválido) seguem encerradas sem retentativa.
- Mudar esta política exige nova decisão do João e teste que prove o comportamento novo.

### Registro do envio real em 06/12/2026

- Timeout, 5xx ou reserva real interrompida marcam o item e a campanha como resultado incerto, sem retentativa automática; o resumo e o histórico mostram a incerteza.
- João confere o resultado no canal e registra a evidência pela sessão: confirma enviado ou confirma não enviado e reenfileira. A decisão fica no histórico da conta.
- Nenhum item dessa campanha volta ao canal antes da reconciliação; falhas definitivas como 4xx e telefone inválido continuam encerradas.

- O registro operacional de 06/12/2026 informa que o envio real estava ligado (`server_mode: real`) para o canal de trabalho. Esta revisão do código não verificou a configuração em execução agora.
- **Nenhuma campanha para clientes sai sem a aprovação do João da campanha específica.** Só a sessão dele (a tela, com a prévia na tela) coloca um envio real na fila ou o retoma: chave de agente recebe 403 `real_needs_session`. Rascunho e prévia continuam liberados para os agentes.
- **Proteções que continuam valendo:** prévia por cliente, ritmo sorteado de 1 a 2 s, janela de segunda a sábado das 8h às 18h (horário de Fortaleza), teto de 200 por dia somando as campanhas e uma campanha por vez.
- **Validação registrada em 06/12/2026:** um único envio de teste, fora de campanha, para o número do próprio João, pelo mesmo adaptador de produção. O registro informa `enviado`, `http_200` e recebimento da mensagem.
- **Para voltar à simulação:** apague as três linhas `PRAXIS_CRM_*` de `forja-api.env` e reinicie a `praxis-api`.

### Ativação do envio real (histórico do roteiro)

1. João confere a campanha pequena e sua prévia na tela. A decisão de ativar é dele.
2. Só após a autorização, o responsável configura **no ambiente do servidor** `PRAXIS_CRM_SEND_MODE=real` e o par `PRAXIS_CRM_UAZAPI_URL`, `PRAXIS_CRM_UAZAPI_TOKEN` do canal de trabalho. As duas travas precisam estar abertas. Modo real com a trava fechada devolve 409 e “Envio real travado nesta versão.”
3. Reinicie a API na janela autorizada e confira o modo na aba. Uma campanha simulada conserva seu modo. Prepare um rascunho pequeno em modo real, confira destinatários e textos e só então enfileire.
4. Acompanhe os recibos e as respostas antes de ampliar o público. A ligação do WhatsApp Control ao retorno é uma etapa separada da ativação.

O E2E usa um relógio e um sorteio controlados em `NODE_ENV=test`. Na pilha descartável, use as portas de teste reservadas para a execução e a especificação `e2e/crm-disparos.spec.js`. Em produção, contador e janela usam o relógio do servidor. [Como rodar os testes](COMO-RODAR.md#testes-e-build)
