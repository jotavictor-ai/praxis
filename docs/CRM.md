# CRM da Praxis

Em **CRM**, João acompanha as farmácias da carteira e os leads. Clientes permite buscar nome, cidade ou CNPJ e filtrar por frescor, etiqueta e próxima ação. Radar ordena os retornos comerciais. Metas acompanha o setor e a positivação. Uma conta abre por `/crm?conta=<id>`. As abas usam `?aba=clientes|radar|metas`.

## Modelo

| Tabela | Conteúdo e identidade |
| --- | --- |
| `crm_accounts` | Conta com origem, situação comercial, carteira atual, etiquetas e uma próxima ação. CNPJ e vínculo de negócio são únicos quando preenchidos. A origem identifica a conta pelo par `source, source_ref`. |
| `crm_contacts` | Contato por conta e telefone normalizado com +55 e DDD. A mesma pessoa pode estar em duas contas. Guarda papel, indicador de principal e bloqueio. |
| `crm_purchases` | Uma linha por conta, mês e fonte. Preserva centavos inteiros, zero, estorno e valor desconhecido. |
| `crm_goals` | Meta de 100%, de 110% e realizado do setor, em centavos, por mês. |
| `crm_events` | Histórico da conta com autor, instante, tipo e detalhes. A substituição de uma ação guarda o retorno anterior e o novo. |
| `crm_imports` | Recibo por SHA-256, com contagens e autor. O cursor permite retomar uma carga interrompida. O recibo entra na conferência de contagens quando concluído. |

Os dois motores usam a mesma definição de colunas. O SQLite tem índices únicos e o Firestore reserva cada chave natural em uma sentinela por dono, na mesma transação da linha. Os testes exercitam o Firestore no emulador. A seleção do motor no servidor segue a política de migração existente.

A conta do CRM representa a farmácia ou o lead. Um cliente em Negócios representa quem paga ao negócio do João. A ficha pode apontar para um cliente existente por `biz_client_id` e abri-lo em Negócios. A escolha, troca e remoção do vínculo só gravam no CRM.

## Compras, frescor e Radar

O dia e o mês de referência são os de Fortaleza. Nos doze meses fechados, uma compra exige **demanda positiva** da distribuidora. No mês corrente, exige **faturado positivo** do João. Valores nulos, zerados e estornos não comprovam compra. A ficha mantém os lançamentos das duas fontes para consulta e identifica a fonte de cada valor. A barra do mês representa a fonte usada para o frescor.

A cobertura exige pelo menos uma linha de demanda no último mês fechado e uma de faturado no corrente. Valem linhas de qualquer conta da base, inclusive fora da carteira atual, com qualquer valor. Quando falta uma das fontes, o Radar informa os meses pendentes e retorna uma lista vazia. O resumo devolve `null` em `cooled_count` e `at_stake_cents`, com o motivo em `missing_months`.

A última compra determina a distância em meses até o corrente. Uma compra no mês atual ou no anterior deixa a conta **Em dia** (`em_dia`), inclusive durante uma pendência de cobertura. Nesse período, todas as demais ficam **Aguardando dados** (`aguardando_dado`) na lista e na ficha. Com a cobertura completa, uma distância de dois meses ou mais resulta em **Esfriou** (`esfriou`) quando há pelo menos dois meses fechados com compra ou **Poucas compras** (`poucas_compras`) quando há apenas um. Quem não tem compra na janela fica **Sem histórico** (`sem_historico`).

O Radar inclui apenas contas da carteira atual que esfriaram. Ordena primeiro pela média dos meses fechados com demanda positiva, arredondada ao centavo (**valor em jogo**), depois pela maior distância desde a compra e, em caso de empate, pelo nome. Um retorno agendado recebe um selo. O resumo conta essas contas e soma seus valores em jogo. A pílula Esfriou conta as contas que atendem aos filtros da lista e mostra zero enquanto falta cobertura.

A positivação mensal divide o número de contas da carteira atual com **faturado positivo** no mês pelo total da carteira atual. A série de seis meses das Metas usa esse mesmo cálculo para cada mês, inclusive os fechados. Sem linha de faturado em toda a base, o mês tem positivação nula e a tela mostra “Sem dado”. Se houve faturado e nenhuma conta da carteira positivou, o percentual é 0% para uma carteira com contas. O realizado das metas vem do setor. A falta é o saldo para a meta de 100%, com piso zero.

Etiquetas aceitam até 30 caracteres cada e 12 valores distintos por conta. A API remove acentos, espaços excedentes e duplicatas. Uma próxima ação tem título e data local. Definir outra substitui a anterior. Concluir limpa os dois campos e registra a ação feita. Uma data anterior a hoje está vencida.

## API

Todas as rotas abaixo usam `/api/crm`. Leituras exigem sessão ou chave de agente. A sessão escreve como `joao`. Escritas com chave exigem `X-Praxis-Actor`. A matriz permite operações de cadastro a João, A.N.A. e Alfred. Só A.N.A. importa. O contrato do conector Alfred segue na versão anterior.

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

Com uma API local apontada para a cópia e uma chave descartável em `FORJA_API_KEY`, rode primeiro a simulação. O script lê a chave do ambiente. A saída contém apenas contagens.

```bash
/usr/bin/node api/scripts/crm-import.mjs --base http://127.0.0.1:19299 --file .agent-context/data/carteira-export.json
/usr/bin/node api/scripts/crm-import.mjs --base http://127.0.0.1:19299 --file .agent-context/data/carteira-export.json --apply
```

O arquivo contém listas de empresas, contatos, demanda mensal, faturado mensal e metas do setor. As empresas entram como clientes da carteira RCA, com participação atual indicada por `na_carteira`. O telefone inválido é recusado, e o bloqueio da origem acompanha o contato. A carga preserva registros ausentes de um novo arquivo.

O script envia os bytes do arquivo e pede um plano independente antes de cada aplicação. Para chamadas JSON que incluem o modo no corpo, a API calcula o hash da serialização da exportação sem esse campo. Repetir um arquivo aplicado devolve o recibo existente. Em arquivo novo, as chaves de origem conciliam os registros. A conta e o contato guardam os últimos valores aplicados por campo. Uma edição manual divergente prevalece e a resposta conta o conflito pelo campo.

Cada bloco grava dados e cursor juntos. Após interrupção, o mesmo arquivo retoma o trecho pendente. As contagens da resposta refletem o trabalho dessa chamada. O recibo guarda o total da carga. O script compara antes e depois em cada tabela, usando `depois = antes + criados` na aplicação e igualdade na simulação. Divergência de contagens encerra com código 1.

## Próxima frente

Disparos, fila, envio de mensagens e recebimento pelo WhatsApp ficam para a N4. A ficha abre telefone e WhatsApp por links do dispositivo. O bloqueio da origem fica visível na ficha e suprime o atalho de WhatsApp.
