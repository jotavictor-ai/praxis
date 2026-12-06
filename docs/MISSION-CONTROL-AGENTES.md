# Mission Control: contrato dos agentes

Conferido em 06/12/2026 na base `275f043`.

Este guia cobre as gravações de Negócios e Infra. O teste dos agentes envia os lotes de Midas e Argos à API local e compara as respostas. A Íris participa do quadro de Conteúdo, que tem sua própria matriz. [Permissões de Negócios](../api/services/business/permissions.js) · [Teste dos lotes](../api/business.agents-doc.test.mjs) · [Agentes de Conteúdo](CONTEUDO-AGENTES.md)

## O que é a área Negócios

A área Negócios é o registro estruturado dos clientes, dos negócios (projetos, serviços recorrentes e produtos próprios), do dinheiro de cada negócio e da saúde da infra que sustenta tudo isso. A Praxis guarda e mostra; quem informa são o João (pela sessão do navegador) e os agentes (pela API).

Regras gerais, para todo agente:

1. **Registro estruturado.** Cada coisa tem seu campo. Nada de texto solto onde existe campo próprio (valor vai em `*_cents`, estágio vai pela rota de estágio, contrato vai em `contract_ref`).
2. **Autor em toda gravação.** Toda gravação pela chave dos agentes manda o cabeçalho `X-Praxis-Actor` com o nome do agente (`ana`, `alfred`, `midas`, `argos`, `seneca`, `athena`). Sem ele, a gravação é recusada com `ACTOR_REQUIRED`. Leitura não exige autor. A sessão do navegador grava sempre como `joao`.
3. **Sem dado é `null`.** Valor desconhecido vai como `null`, nunca como zero. Zero é zero de verdade.
4. **Dinheiro em centavos inteiros.** R$ 1.500,00 é `150000`. Nada de fração nem texto.
5. **O que o João confirmou ninguém troca.** Negócio com `money_confirmed = 1` tem os valores travados: agente que manda valor diferente recebe `MONEY_CONFIRMED` (no PATCH) ou tem a proposta retida (no lote do Midas, em `held`). Só o João, pela sessão, confirma ou desconfirma.
6. **Revisão.** Cliente e negócio têm `revision`. Toda alteração manda `expected_revision` (a revisão que você leu). Se alguém gravou antes, a resposta é `REVISION_CHANGED` com `current_revision`: leia de novo e refaça.
7. **Quem pode o quê.** Cada agente só grava o que a matriz abaixo permite. Fora dela, `actor_forbidden` (403) com a frase do que aquele agente pode fazer ali.

**Limite assumido:** a chave da API é uma só para todos os agentes. O autor é **declarado, não provado**: a matriz organiza a casa e evita acidente (um agente gravando fora do seu papel por engano), mas não é barreira contra agente mal-intencionado. Chave por agente é endurecimento posterior.

### Matriz de quem grava o quê

| Ação | João (sessão) | A.N.A. | Alfred | Midas | Argos | Sêneca | Athena |
|---|---|---|---|---|---|---|---|
| Criar e editar cliente | sim | sim | sim | não | não | não | não |
| Criar negócio | sim | sim | sim | não | não | não | não |
| Editar negócio, campos gerais | sim | sim | sim | não | não | não | não |
| Editar negócio, campos de dinheiro | sim | sim | sim | sim | não | não | não |
| Editar negócio, só `contract_ref` | sim | sim | sim | não | não | sim | não |
| Confirmar valores (`money_confirmed`) | sim | não | não | não | não | não | não |
| Trocar estágio | sim | sim | sim | não | não | não | não |
| Registrar evento | qualquer tipo manual | qualquer tipo manual | qualquer tipo manual | só `dinheiro` | só `incidente` | só `decisao` e `nota` | só `entrega` e `nota`, e só em negócio de categoria `conteudo` |
| Envio em lote de dinheiro | sim | não | não | sim | não | não | não |
| Trocar rateio de custo | sim | não | não | sim | não | não | não |
| Envio em lote de infra | sim | não | não | não | sim | não | não |
| Ajustar monitor (ativo, ordem, negócios) | sim | sim | sim | não | não | não | não |

Detalhes da matriz:

- **Campos de dinheiro do negócio:** `est_value_cents`, `setup_total_cents`, `monthly_cents`, `contract_start`, `contract_months`, `terms_note`, `hours_setup` e `hours_support_month` (os mesmos que o lote do Midas grava). **Campos gerais:** todos os outros editáveis (`title`, `type`, `category`, `client_id`, `frente_slug`, `scope_summary`, `next_step`, `next_step_due`, `stack`, `prod_url`, `repo_path`, `doc_url`, `sort_order`).
- PATCH com campos de mais de uma linha da matriz: o agente precisa poder **todos** os campos enviados. Se um deles não pode, nada é gravado (por exemplo, Midas mandando `title` junto com `monthly_cents`).
- A conferência de permissão vem antes de tudo: um agente sem permissão recebe 403 mesmo que o valor esteja confirmado.
- Tipos de evento manuais: `entrega`, `decisao`, `nota`, `dinheiro`, `incidente`. Os tipos `criado` e `estagio` são automáticos (nascem da criação e da troca de estágio).
- Leitura (GET) é livre para qualquer agente.

### Como chamar

- Base: `http://127.0.0.1:18556/api` (na VPS).
- Chave: variável de ambiente `FORJA_API_KEY`, no cabeçalho `Authorization: Bearer $FORJA_API_KEY`. Nunca escreva a chave em arquivo, log ou mensagem.
- Autor: `X-Praxis-Actor: <seu nome>` em toda chamada (na leitura não é obrigatório, mas mande mesmo assim).
- Corpo em JSON (`Content-Type: application/json`). Até 100 KB nas rotas comuns e até 2 MB nos dois lotes.
- `:id` de cliente e de negócio aceita o id ou o slug.
- Os erros de negócio e de infra trazem `error` e `message`. Um conflito de revisão também informa `current_revision`. A autenticação acontece antes desses roteadores.

Leituras úteis para todo agente:

- `GET /business/overview`: portfólio, oportunidades e contagens.
- `GET /business/deals?stage=&client_id=&type=` e `GET /business/deals/:id` (traz `revision`, cliente, frente e os 20 eventos mais recentes).
- `GET /business/clients` e `GET /business/clients/:id`.
- `GET /business/events?entity_type=&entity_id=&limit=`: histórico de um cliente ou negócio.
- `GET /business/activity?actor=&entity_type=&kind=&limit=&before=`: a atividade de todos (veja a seção Atividade).
- `GET /business/money/summary?month=AAAA-MM`, `GET /business/money/receivables`, `GET /business/money/costs`.
- `GET /infra/overview`, `GET /infra/monitors?deal=`, `GET /infra/monitors/:key/readings`.

## A.N.A.

**Papel:** clientes, negócios, estágios, pipeline comercial (por enquanto), entregas e pendências técnicas.

**Grava:** cria e edita clientes; cria negócios; edita campos gerais, de dinheiro e o `contract_ref`; troca estágio; registra evento de qualquer tipo manual; ajusta monitor (ativo, ordem e negócios ligados).

**Quando:** quando o João fecha, move ou combina algo de um cliente ou negócio na conversa; quando uma entrega técnica acontece; quando o próximo passo de um negócio muda.

**Nunca grava:** confirmação de valores (`money_confirmed`), envio em lote de dinheiro, rateio de custo, envio em lote de infra.

Criar cliente:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/clients \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"name": "Rede Exemplo", "kind": "empresa", "status": "prospect", "contact_name": "Fulana", "origin": "indicação"}'
```

Editar cliente (leia antes para pegar a `revision`):

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/clients/rede-exemplo \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"status": "ativo", "contact_channel": "whatsapp", "expected_revision": 0}'
```

Criar negócio:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/deals \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"client_id": "rede-exemplo", "title": "Site da Rede Exemplo", "type": "projeto", "category": "site", "next_step": "Mandar proposta", "next_step_due": "2026-12-10", "est_value_cents": 450000}'
```

Editar negócio, campos gerais:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/site-da-rede-exemplo \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"next_step": "Ligar para fechar o escopo", "next_step_due": "2026-12-12", "expected_revision": 0}'
```

Editar negócio, campos de dinheiro:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/site-da-rede-exemplo \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"setup_total_cents": 450000, "terms_note": "50% na entrada, 50% na entrega", "expected_revision": 1}'
```

Editar o `contract_ref`:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/site-da-rede-exemplo \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"contract_ref": "contratos/rede-exemplo-site.pdf", "expected_revision": 2}'
```

Trocar estágio (negócio perdido precisa de `lost_reason`; a resposta traz `{ deal, event }`):

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/deals/site-da-rede-exemplo/stage \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"stage": "negociacao", "note": "Cliente pediu proposta formal", "expected_revision": 3}'
```

Registrar evento:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "deal", "entity_id": "site-da-rede-exemplo", "kind": "entrega", "summary": "Primeira versão no ar para revisão"}'
```

Ajustar monitor (troca o conjunto inteiro de negócios ligados; também aceita `active` 0 ou 1 e `sort_order`):

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/infra/monitors/site:cdl-balsas \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana" \
  -H "Content-Type: application/json" \
  -d '{"deals": ["site-cdl"], "sort_order": 1}'
```

Ler a atividade dos outros agentes:

```bash
curl -s "http://127.0.0.1:18556/api/business/activity?actor=midas&limit=30" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: ana"
```

## Alfred

**Papel:** mordomo geral, em harness à parte. Lê e também grava, com as mesmas permissões da A.N.A.

**Grava:** cria e edita clientes; cria negócios; edita campos gerais, de dinheiro e o `contract_ref`; troca estágio; registra evento de qualquer tipo manual (follow-up, decisão, nota); ajusta monitor.

**Quando:** quando o João pede pelo canal do Alfred (registrar um follow-up, mover um negócio, anotar uma decisão).

**Nunca grava:** confirmação de valores, envio em lote de dinheiro, rateio de custo, envio em lote de infra.

### Como o Alfred usa de verdade

O Alfred não chama a API por curl: usa a ferramenta única `hermes_apps_access` com `app="praxis"`. O conector põe a chave e o cabeçalho `X-Praxis-Actor: alfred` sozinho (fixo no código, nunca vem do payload). Os curls mais abaixo ficam como referência do que o conector chama.

- **Operações:** leitura `business.overview`, `business.deals.list`, `business.deals.get`, `business.clients.list` e `business.activity`; gravação `business.clients.create`, `business.clients.update`, `business.deals.create`, `business.deals.update`, `business.deals.change_stage` e `business.events.create`. Campos exatos: `operation="describe"` com `payload={"operation": "business.deals.update"}`.
- **Prévia e aplicação:** toda gravação é prévia por padrão (`dry_run=true`) e não grava nada; a prévia de alteração lê o registro uma vez e mostra antes e depois. Para aplicar o que o João pediu, o mesmo payload com `dry_run=false` e um `request_id` estável. Repetir com o mesmo `request_id` devolve o resultado salvo, sem gravar de novo. Depois de aplicar, o conector relê o registro e confere o autor `alfred` no histórico.
- **Revisão:** antes de `business.deals.update` e `business.deals.change_stage`, ler `business.deals.get` e mandar em `expected_revision` a `revision` lida (cliente: a `revision` que vem em `business.clients.list`). Com `REVISION_CHANGED`, reler, mostrar ao João o que mudou e só então mandar de novo, com `request_id` novo.
- **Limpar campo:** o payload não aceita `null`. Para esvaziar, `clear` com a lista de campos, por exemplo `{"id": "cardapio-digital", "clear": ["next_step_due", "frente_slug"], "expected_revision": 4}`; o conector manda `null` no corpo. Em negócio: datas, frente, valores, horas, ordem e textos; o cliente só sai quando o negócio é ou vira `produto_proprio`. Em cliente: contato, `asaas_name`, `origin` e `notes`. Um campo não pode vir em `clear` e com valor ao mesmo tempo.
- **Recusa e incerteza:** recusa da API (400, 403, 404, 409) volta com `error`, a `message` em português, `written: false` e `next_step`; nada foi gravado e a recusa fica salva no `request_id` (corrigir e mandar com `request_id` novo). Qualquer outra falha fica pendente: nunca reenviar nem trocar o `request_id` para forçar.
- **Valores:** `money_confirmed` não existe no payload do Alfred, e valor que o João confirmou volta `MONEY_CONFIRMED`: não sobrescrever, registrar evento `dinheiro` ou avisar o João.
- **Fora da ferramenta por enquanto:** ajuste de monitor e as leituras de dinheiro e infra do negócio (a matriz permite o monitor, mas o conector não tem a operação).

Referência da API. Criar cliente:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/clients \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"name": "Padaria Exemplo", "kind": "empresa"}'
```

Editar cliente:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/clients/padaria-exemplo \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"notes": "Prefere falar depois das 14h", "expected_revision": 0}'
```

Criar negócio:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/deals \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"client_id": "padaria-exemplo", "title": "Cardápio digital", "type": "projeto", "category": "cartao_digital"}'
```

Editar negócio, campos gerais (follow-up):

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/cardapio-digital \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"next_step": "Cobrar resposta da proposta", "next_step_due": "2026-12-05", "expected_revision": 0}'
```

Editar negócio, campos de dinheiro:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/cardapio-digital \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"est_value_cents": 120000, "expected_revision": 1}'
```

Editar o `contract_ref`:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/cardapio-digital \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"contract_ref": "contratos/padaria-cardapio.pdf", "expected_revision": 2}'
```

Trocar estágio:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/deals/cardapio-digital/stage \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"stage": "perdido", "lost_reason": "Cliente desistiu por agora", "expected_revision": 3}'
```

Registrar evento:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "client", "entity_id": "padaria-exemplo", "kind": "nota", "summary": "Pediu para retomar em janeiro"}'
```

Ajustar monitor:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/infra/monitors/backup:praxis \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred" \
  -H "Content-Type: application/json" \
  -d '{"active": 0}'
```

## Midas

**Papel:** dinheiro do negócio: combinado, parcelas, custos e rateio.

**Grava:** o envio em lote de dinheiro (`POST /business/money/ingest/midas`); a troca de rateio de um custo; os campos de dinheiro de um negócio (PATCH); evento do tipo `dinheiro`.

**Quando:** a cada rodada do cadastro dele (o lote é idempotente: reenviar o mesmo lote não muda nada). PATCH avulso só para corrigir um valor fora da rodada.

**Nunca grava:** cliente, negócio novo, campos gerais do negócio (título, próximo passo etc.), `contract_ref`, estágio, confirmação de valores, outros tipos de evento, nada da infra.

Envio em lote (formato completo na seção Lotes):

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/money/ingest/midas \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: midas" \
  -H "Content-Type: application/json" \
  --data-binary @lote-midas.json
```

Trocar o rateio de um custo (troca o conjunto inteiro; `:id` é o id ou a `key` do custo; soma até 10000 pontos-base):

```bash
curl -s -X PUT http://127.0.0.1:18556/api/business/money/costs/vps-hermes/allocations \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: midas" \
  -H "Content-Type: application/json" \
  -d '{"allocations": [{"deal": "rise", "share_bps": 6000}, {"deal": "site-cdl", "share_bps": 4000}]}'
```

Editar campos de dinheiro de um negócio:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/rise \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: midas" \
  -H "Content-Type: application/json" \
  -d '{"monthly_cents": 150000, "hours_support_month": 4, "expected_revision": 5}'
```

Registrar evento de dinheiro:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: midas" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "deal", "entity_id": "rise", "kind": "dinheiro", "summary": "Mensalidade de dezembro cobrada no Asaas"}'
```

## Argos

**Papel:** monitores e leituras de saúde (servidores, agentes, sites, bancos, backups e automações), inclusive as coisas dos clientes.

**Grava:** o envio em lote de infra (`POST /infra/ingest/argos`) e evento do tipo `incidente` em cliente ou negócio.

**Quando:** a cada checagem dele. Mande cada monitor pelo menos no intervalo que ele declara em `expected_every_minutes`; leitura mais velha que isso aparece como sem leitura. A Praxis não manda alerta: o aviso continua sendo do Argos no Telegram.

**Nunca grava:** cliente, negócio, dinheiro, estágio, outros tipos de evento. O ajuste de monitor (ativo, ordem, negócios ligados pela tela) é do João, da A.N.A. e do Alfred.

Envio em lote (formato completo na seção Lotes):

```bash
curl -s -X POST http://127.0.0.1:18556/api/infra/ingest/argos \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: argos" \
  -H "Content-Type: application/json" \
  --data-binary @lote-argos.json
```

Registrar incidente num negócio:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: argos" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "deal", "entity_id": "rise", "kind": "incidente", "summary": "Gateway do agente fora por 12 minutos; voltou sozinho"}'
```

Chaves de monitor sugeridas (formato `tipo:nome`, minúsculas, números e hífen):

| Chave | O que é |
|---|---|
| `servidor:hermes` | VPS Hermes |
| `servidor:marcio` | Servidor do Márcio |
| `agente:rise` | Agente Rise (pai: `servidor:hermes`) |
| `agente:cedelito` | Agente Cedelito |
| `site:cdl-balsas` | Site da CDL Balsas |
| `site:praxis` | Praxis no ar |
| `banco:praxis` | Banco da Praxis |
| `backup:praxis` | Backup do banco da Praxis |
| `automacao:crons-hermes` | Crons da VPS Hermes |

## Sêneca

**Papel:** referência de contrato (`contract_ref`) dos negócios e a continuidade das frentes (a continuidade segue pelas rotas de frentes, como hoje, fora desta área).

**Grava:** só o campo `contract_ref` do negócio; eventos `decisao` e `nota`.

**Quando:** quando um contrato é assinado ou trocado; quando uma decisão sobre um negócio sai da revisão das frentes.

**Nunca grava:** cliente, negócio novo, outros campos do negócio (nem junto com o `contract_ref`), estágio, dinheiro, confirmação, eventos de outros tipos, nada da infra.

Editar o `contract_ref`:

```bash
curl -s -X PATCH http://127.0.0.1:18556/api/business/deals/rise \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: seneca" \
  -H "Content-Type: application/json" \
  -d '{"contract_ref": "contratos/rise-2026.pdf", "expected_revision": 6}'
```

Registrar decisão:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: seneca" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "deal", "entity_id": "rise", "kind": "decisao", "summary": "Renovar por mais 12 meses com o mesmo escopo"}'
```

Registrar nota:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: seneca" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "client", "entity_id": "rede-exemplo", "kind": "nota", "summary": "Contrato assinado guardado na pasta de contratos"}'
```

## Athena

**Papel:** eventos dos negócios de conteúdo.

**Grava:** eventos `entrega` e `nota`, e só em negócio de categoria `conteudo`.

**Quando:** quando uma peça de conteúdo é entregue ou quando há algo a anotar no andamento do conteúdo.

**Nunca grava:** evento em cliente ou em negócio de outra categoria, outros tipos de evento, cliente, negócio, dinheiro, estágio, nada da infra.

Registrar entrega:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: athena" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "deal", "entity_id": "videos-rede-exemplo", "kind": "entrega", "summary": "Quatro vídeos de dezembro entregues"}'
```

Registrar nota:

```bash
curl -s -X POST http://127.0.0.1:18556/api/business/events \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: athena" \
  -H "Content-Type: application/json" \
  -d '{"entity_type": "deal", "entity_id": "videos-rede-exemplo", "kind": "nota", "summary": "Cliente pediu roteiro aprovado antes da gravação"}'
```

## Lotes

Os dois lotes seguem as mesmas regras:

- **Tudo ou nada.** O lote inteiro é conferido antes da primeira gravação. Um item inválido (mesmo o último) recusa tudo com 400 `invalid_batch` e a lista `problems`, cada um `{ "list", "index", "reason" }` (`list` é o nome da lista e `index` a posição do item, começando em 0; problema do lote todo vem com `list: "lote"` e `index: null`).
- **Idempotente.** Reenviar o mesmo lote não cria nem altera nada: a resposta conta tudo como `unchanged` (ou `duplicated`, nas leituras).
- **Negócios por slug.** Todo negócio citado precisa existir (quem cria negócio é o João, a A.N.A. ou o Alfred). Slug desconhecido recusa o lote.
- **Tamanho.** Corpo de até 2 MB; acima disso a resposta é 413. Lista acima do limite: 400 `batch_too_large`.
- `generated_at` é obrigatório: data e hora ISO com fuso (`Z` ou `-03:00`).

### Lote do Midas

`POST /business/money/ingest/midas`, autor `midas` (ou o João pela sessão).

Formato:

- `generated_at` (obrigatório).
- `deals` (até 200): `{ slug, ...campos }`. Campos aceitos: `est_value_cents`, `setup_total_cents`, `monthly_cents`, `contract_months` (inteiros ou `null`), `contract_start` (`AAAA-MM-DD` ou `null`), `terms_note` (texto até 500 ou `null`), `hours_setup`, `hours_support_month` (número ou `null`). Só os campos enviados são comparados; campo ausente não muda. Mesmo slug duas vezes no lote: recusado.
- `receivables` (até 500): `{ deal_slug, kind, amount_cents, due_on, status }` obrigatórios, mais `description`, `received_on`, `method`, `external_ref` opcionais. `kind`: `implantacao`, `mensalidade` ou `avulso`. `status`: `prevista`, `cobrada`, `recebida`, `cancelada` ou `a_conferir`. Parcela `recebida` precisa de `received_on`. A parcela é achada pelo `external_ref` (o id do Asaas, até 200 caracteres) e, sem ele, pelo trio negócio, tipo e vencimento.
- `costs` (até 200): `{ key, name, amount_cents, cadence, category }` obrigatórios (`amount_cents` pode ser `null` quando não há dado, mas precisa vir), mais `incurred_on`, `paid_by`, `active` (0 ou 1), `note` e `allocations` opcionais. `key`: minúsculas, números, ponto, hífen ou sublinhado, até 80. `cadence`: `mensal`, `anual` ou `avulso` (avulso precisa de `incurred_on`; os outros não aceitam). `category`: `infra`, `ia`, `ferramenta`, `imposto` ou `outro`. `allocations`: `[{ deal_slug, share_bps }]`, de 1 a 10000 pontos-base cada, somando no máximo 10000; quando vem, troca o rateio inteiro do custo; quando não vem, o rateio fica como está. Até 1000 rateios no lote todo.

Exemplo mínimo válido:

```json lote-midas-minimo
{
  "generated_at": "2026-12-01T08:00:00-03:00",
  "deals": [{ "slug": "rise", "monthly_cents": 150000 }]
}
```

Resposta:

```json resposta-midas-minimo
{
  "deals": { "updated": 1, "unchanged": 0, "held": 0 },
  "receivables": { "created": 0, "updated": 0, "unchanged": 0 },
  "costs": { "created": 0, "updated": 0, "unchanged": 0 },
  "held": []
}
```

Reenvio do mesmo lote:

```json resposta-midas-minimo-reenvio
{
  "deals": { "updated": 0, "unchanged": 1, "held": 0 },
  "receivables": { "created": 0, "updated": 0, "unchanged": 0 },
  "costs": { "created": 0, "updated": 0, "unchanged": 0 },
  "held": []
}
```

Exemplo com as três listas:

```json lote-midas
{
  "generated_at": "2026-12-01T09:00:00-03:00",
  "deals": [
    { "slug": "rise", "monthly_cents": 150000, "setup_total_cents": 300000, "contract_start": "2026-11-01", "contract_months": 12, "hours_support_month": 4 }
  ],
  "receivables": [
    { "deal_slug": "rise", "kind": "implantacao", "amount_cents": 300000, "due_on": "2026-11-10", "status": "recebida", "received_on": "2026-11-09", "method": "pix", "external_ref": "pay_exemplo_001" },
    { "deal_slug": "rise", "kind": "mensalidade", "amount_cents": 150000, "due_on": "2026-12-10", "status": "prevista", "external_ref": "pay_exemplo_002" }
  ],
  "costs": [
    { "key": "vps-hermes", "name": "VPS Hermes", "amount_cents": 8990, "cadence": "mensal", "category": "infra", "paid_by": "João",
      "allocations": [{ "deal_slug": "rise", "share_bps": 5000 }, { "deal_slug": "site-cdl", "share_bps": 3000 }] },
    { "key": "openai", "name": "OpenAI", "amount_cents": null, "cadence": "mensal", "category": "ia" }
  ]
}
```

Resposta:

```json resposta-midas
{
  "deals": { "updated": 1, "unchanged": 0, "held": 0 },
  "receivables": { "created": 2, "updated": 0, "unchanged": 0 },
  "costs": { "created": 2, "updated": 0, "unchanged": 0 },
  "held": []
}
```

Reenvio do mesmo lote:

```json resposta-midas-reenvio
{
  "deals": { "updated": 0, "unchanged": 1, "held": 0 },
  "receivables": { "created": 0, "updated": 0, "unchanged": 2 },
  "costs": { "created": 0, "updated": 0, "unchanged": 2 },
  "held": []
}
```

Como ler a resposta:

- `created`, `updated`, `unchanged`: quantos itens de cada lista foram criados, alterados ou já estavam iguais.
- `held` (contagem em `deals.held` e lista em `held`): negócios com valor **confirmado pelo João** para os quais o lote mandou valor diferente. O valor confirmado **não muda**; a proposta fica registrada num evento `dinheiro` do negócio (com os campos e os valores propostos) para o João decidir. Cada item da lista é `{ "slug": "rise", "fields": ["monthly_cents"] }`. Mandar a mesma proposta de novo não repete o evento. Valor igual ao confirmado passa sem retenção.
- Campo de dinheiro que mudou num negócio não confirmado gera um evento `dinheiro` com o nome dos campos (sem os valores).

### Lote do Argos

`POST /infra/ingest/argos`, autor `argos` (ou o João pela sessão).

Formato:

- `generated_at` (obrigatório).
- `monitors` (até 100): `{ key, kind, name, expected_every_minutes }` obrigatórios, mais `host_label`, `parent_key`, `active` (0 ou 1) e `deal_slugs` opcionais. `key`: `tipo:nome` (até 80). `kind`: `servidor`, `agente`, `site`, `banco`, `automacao` ou `backup`. `name` e `host_label`: até 120 caracteres. `expected_every_minutes`: inteiro maior que zero. `parent_key`: o monitor de que este depende (no lote ou já gravado; sem ciclo, até 3 níveis). `deal_slugs`: até 20 negócios ligados, sem repetir; quando vem, troca o conjunto inteiro (lista vazia desliga todos); quando não vem, os vínculos ficam como estão. Mande sempre os campos do monitor que você conhece: `host_label` e `parent_key` ausentes viram `null`. `active` ausente mantém o que está gravado (o João pode ter desligado o monitor pela tela).
- `readings` (até 300): `{ monitor_key, status, summary, checked_at }` obrigatórios, mais `metrics` opcional. `status`: `ok`, `atencao` ou `falha`. `summary`: até 1000 caracteres. `checked_at`: data e hora ISO com fuso, no máximo 5 minutos no futuro. `metrics`: objeto JSON simples de até 4 KB. O monitor da leitura precisa existir (no lote ou já gravado). A mesma leitura (mesmo monitor e mesmo `checked_at`) duas vezes no lote é recusada.
- Retenção: a Praxis guarda as 200 leituras mais recentes de cada monitor.

Exemplo mínimo válido:

```json lote-argos-minimo
{
  "generated_at": "2026-12-01T08:00:00-03:00",
  "monitors": [{ "key": "servidor:hermes", "kind": "servidor", "name": "VPS Hermes", "expected_every_minutes": 360 }],
  "readings": [{ "monitor_key": "servidor:hermes", "status": "ok", "summary": "disco 41%, memória 63%", "checked_at": "2026-12-01T07:58:00-03:00" }]
}
```

Resposta:

```json resposta-argos-minimo
{
  "monitors": { "created": 1, "updated": 0, "unchanged": 0 },
  "readings": { "created": 1, "duplicated": 0, "pruned": 0 }
}
```

Reenvio do mesmo lote:

```json resposta-argos-minimo-reenvio
{
  "monitors": { "created": 0, "updated": 0, "unchanged": 1 },
  "readings": { "created": 0, "duplicated": 1, "pruned": 0 }
}
```

Exemplo com dependência, negócios ligados e métricas:

```json lote-argos
{
  "generated_at": "2026-12-01T09:00:00-03:00",
  "monitors": [
    { "key": "servidor:hermes", "kind": "servidor", "name": "VPS Hermes", "host_label": "hostinger", "expected_every_minutes": 360 },
    { "key": "agente:rise", "kind": "agente", "name": "Agente Rise", "host_label": "hostinger", "parent_key": "servidor:hermes", "expected_every_minutes": 60, "deal_slugs": ["rise"] },
    { "key": "site:cdl-balsas", "kind": "site", "name": "Site CDL Balsas", "expected_every_minutes": 360, "deal_slugs": ["site-cdl"] },
    { "key": "backup:praxis", "kind": "backup", "name": "Backup da Praxis", "parent_key": "servidor:hermes", "expected_every_minutes": 1440 }
  ],
  "readings": [
    { "monitor_key": "servidor:hermes", "status": "atencao", "summary": "disco 86%", "metrics": { "disk": 0.86, "mem": 0.61 }, "checked_at": "2026-12-01T08:58:00-03:00" },
    { "monitor_key": "agente:rise", "status": "ok", "summary": "gateway respondendo em 220 ms", "metrics": { "latency_ms": 220 }, "checked_at": "2026-12-01T08:58:30-03:00" },
    { "monitor_key": "site:cdl-balsas", "status": "falha", "summary": "HTTP 502 há 10 minutos", "checked_at": "2026-12-01T08:59:00-03:00" },
    { "monitor_key": "backup:praxis", "status": "ok", "summary": "backup das 03:15 com integridade ok", "checked_at": "2026-12-01T03:20:00-03:00" }
  ]
}
```

Resposta (o `servidor:hermes` já existia pelo exemplo mínimo e ganhou `host_label`):

```json resposta-argos
{
  "monitors": { "created": 3, "updated": 1, "unchanged": 0 },
  "readings": { "created": 4, "duplicated": 0, "pruned": 0 }
}
```

Reenvio do mesmo lote:

```json resposta-argos-reenvio
{
  "monitors": { "created": 0, "updated": 0, "unchanged": 4 },
  "readings": { "created": 0, "duplicated": 4, "pruned": 0 }
}
```

Como ler a resposta:

- `monitors.created`, `updated`, `unchanged`: monitores novos, alterados (algum campo do Argos ou os negócios ligados mudaram) e iguais.
- `readings.created`: leituras novas gravadas. `duplicated`: leituras que já estavam gravadas (mesmo monitor e `checked_at`), ignoradas sem erro: é o que acontece no reenvio.
- `readings.pruned`: leituras que saíram pela retenção de 200 por monitor. Conta as antigas apagadas e as novas que nem foram gravadas por serem mais velhas que as 200 que ficam. Número alto aqui é normal num monitor com muito histórico; não é erro.

## Atividade

`GET /business/activity` lista os eventos de todos os clientes e negócios, o mais recente primeiro. Serve para o João (e para os agentes) verem quem mudou o quê.

- Filtros: `actor` (`joao` ou um agente), `entity_type` (`client` ou `deal`), `kind` (tipo de evento). Filtro inválido: 400.
- `limit`: padrão 30, máximo 100.
- `before`: o `created_at` do último item da página anterior. A próxima página traz só o que é mais antigo que ele; evento novo que chegou no meio não entra nem repete. Pare quando a página vier vazia.
- Eventos gravados no mesmo instante (um lote do Midas, por exemplo) vêm sempre juntos na mesma página, mesmo que isso passe do `limit`. É o que garante que o cursor não pula item.
- Cada item: `{ id, kind, summary, actor, date, created_at, entity }`. `entity` é `{ type, id, slug, title, client }`, com `title` sendo o nome do cliente ou o título do negócio e `client` sendo `{ id, slug, name }` (o próprio cliente, num evento de cliente; o cliente do negócio, ou `null` em produto próprio). Se o registro não existe mais, `entity` vem `null`.

```bash
curl -s "http://127.0.0.1:18556/api/business/activity?entity_type=deal&limit=50&before=2026-12-02T12:00:00.000Z" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred"
```

## Códigos de erro

| Código | HTTP | Quando | O que fazer |
|---|---|---|---|
| `ACTOR_REQUIRED` | 400 | Gravação pela chave sem `X-Praxis-Actor` válido | Mande o cabeçalho com o seu nome em minúsculas |
| `actor_forbidden` | 403 | O seu papel não grava isso (matriz acima) | Não insista; a mensagem diz o que você pode fazer ali. Se for algo que o João precisa ver, registre um evento do tipo que você pode ou avise o João |
| `money_confirm_forbidden` | 403 | Agente mandou `money_confirmed` | Só o João confirma; tire o campo |
| `REVISION_CHANGED` | 409 | `expected_revision` diferente da gravada (alguém gravou antes) | Leia de novo (`current_revision` vem na resposta), confira se a sua mudança ainda faz sentido e reenvie |
| `MONEY_CONFIRMED` | 409 | Agente mandou valor diferente do que o João confirmou | Não grave por cima; registre a proposta num evento `dinheiro` ou avise o João |
| `SLUG_TAKEN` | 409 | Já existe cliente ou negócio com esse slug | Use o registro existente (leia por slug) ou mande outro `slug` |
| `invalid_batch` | 400 | Algum item do lote está errado; nada foi gravado | Corrija os itens de `problems` (lista e posição) e reenvie o lote inteiro |
| `batch_too_large` | 400 | Lista acima do limite | Divida em lotes menores |
| `expected_revision_required` | 400 | PATCH ou troca de estágio sem `expected_revision` | Leia o registro e mande a `revision` lida |
| `unknown_field` | 400 | Campo que a rota não conhece | Tire o campo (confira o nome) |
| `invalid_cents`, `invalid_hours`, `invalid_date` | 400 | Centavos com fração ou texto, horas negativas, data fora de `AAAA-MM-DD` | Corrija o valor |
| `client_not_found`, `entity_not_found` | 400 | Cliente ou registro do evento não existe | Confira o id ou slug |
| `invalid_event_kind` | 400 | Tipo de evento fora da lista (ou `criado`/`estagio`, que são automáticos) | Use `entrega`, `decisao`, `nota`, `dinheiro` ou `incidente` |
| `stage_not_patchable` | 400 | Estágio mandado no PATCH | Use `POST /business/deals/:id/stage` |
| `same_stage`, `lost_reason_required` | 400 | Troca para o mesmo estágio; perdido sem motivo | Confira o estágio atual; mande `lost_reason` |
| `not_found` | 404 | Registro não existe nesta conta | Confira o id ou slug |
| `internal_error` | 500 | Falha interna; nada foi gravado | Tente de novo mais tarde; se repetir, avise a A.N.A. |
