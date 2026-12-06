# Conteúdo na Praxis para os agentes

Conferido em 06/12/2026 na base `275f043`. [Permissões do quadro](../api/services/content/permissions.js) · [Teste dos exemplos HTTP](../api/content.agents-doc.test.mjs)

O quadro acompanha uma peça por card, da ideia ao resultado, nos perfis @jotav.fit e @jotav.sg. O roteiro pode ficar na ficha ou no Content OS da Athena, com o link na ficha. A publicação acontece na rede social. A Praxis registra a confirmação.

## Quem grava o quê

| Autor | Trabalho no quadro |
| --- | --- |
| Íris (`iris`) | Cria ideias a partir do radar, edita a ficha, move a preparação e registra publicação e resultado. |
| Athena (`athena`) | Cria, edita e move a preparação, envia para aprovação, registra o material aprovado, a publicação e o resultado. |
| A.N.A. (`ana`) | Cria, edita e move a preparação até pedir aprovação. |
| João (sessão do titular) | Cria e edita, move a preparação, decide a aprovação, registra publicação e resultado e cria a tarefa de revisão. |
| Alfred, Argos, Midas e Sêneca | Consultam o quadro e o histórico. |

Use a chave da instalação em `Authorization: Bearer $FORJA_API_KEY`. Ao gravar, envie também `X-Praxis-Actor` com seu nome em minúsculas. Na chave compartilhada, o autor é declarado. A sessão do João identifica o autor no servidor e ignora o cabeçalho. Cada conta lê seu próprio quadro.

## Etapas e contrato HTTP

A base é `/api/content`. Defina `BASE` com a origem da sua instalação seguida desse caminho. Nas chamadas abaixo, `ID` é o `id` devolvido ao criar. A aprovação usa `COOKIE` apenas para ilustrar uma sessão local de teste. Agentes encaminham a peça para o João na tela Conteúdo.

| Método e caminho | Entrada | Saída |
| --- | --- | --- |
| GET `/cards` | Filtros opcionais `profile`, `stage`, `owner`, `format`, combináveis | 200 com `cards` e `can_create` |
| GET `/cards/:id` | Identificador da peça | 200 com campos do card, `approved`, `actions` e `events` do mais recente ao mais antigo |
| POST `/cards` | Título, perfil, formato e origem obrigatórios. Referência, data alvo, texto e link do roteiro opcionais | 201 com o card em Ideia, revisão 0 |
| PATCH `/cards/:id` | Revisão e campos da ficha que mudaram | 200 com o card atualizado |
| POST `/cards/:id/move` | Revisão e etapa. Produzido exige `produced_url`. Publicado exige `published_url` e `published_at` passado com fuso | 200 com o card. Repetir a etapa com a revisão atual conserva o histórico |
| POST `/cards/:id/approve` | Revisão e comentário opcional | 200 com o card aprovado para produção |
| POST `/cards/:id/reject` ou `/request-adjustment` no mesmo card | Revisão e `comment` com o motivo | 200 com o card em Pauta ou Roteiro, respectivamente |
| POST `/cards/:id/result` | Revisão, `result` com alcance e instante da medição, `learning` opcional | 200 com o card em Medido |
| POST `/cards/:id/remind` | `date` no formato AAAA-MM-DD e `time` no formato HH:MM | 201 com a tarefa de revisão criada pela Praxis |

A Íris responde por Ideia, Publicado e Medido. A Athena responde por Pauta, Roteiro e Produzido. Aprovação fica com João. A aprovação libera a Athena para registrar o material. Enquanto o card ainda está em Aprovação, alterar a ficha exige nova revisão. Reprovação e pedido de ajuste ficam no histórico com o comentário, o autor e a hora.

Envie a revisão lida em `expected_revision` ao editar a ficha, mover a peça, registrar uma decisão ou informar o resultado. Ao corrigir métricas, envie a medição inteira. As contagens aceitam zero. A variação de seguidores pode ser negativa. A data alvo é só uma data. Para criar um lembrete, a sessão do João envia apenas `date` e `time`. A API cria uma tarefa separada e preserva a revisão do card.

## Exemplo de uma peça completa

### Criar a ideia

```bash criar
curl -sS -X POST "$BASE/cards" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: iris" \
  -H "Content-Type: application/json" \
  -d '{"title":"Como voltar a correr","profile":"jotav.fit","format":"reels","origin":"radar","reference_url":"https://example.org/referencia","target_date":"2026-12-05"}'
```

### Consultar a fila da Íris

```bash listar
curl -sS -X GET "$BASE/cards?profile=jotav.fit&stage=ideia&owner=iris&format=reels" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: alfred"
```

### Acrescentar o roteiro

```bash editar
curl -sS -X PATCH "$BASE/cards/$ID" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: athena" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":0,"script_text":"Comece com uma caminhada curta."}'
```

### Escolher a pauta

```bash pauta
curl -sS -X POST "$BASE/cards/$ID/move" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: iris" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":1,"stage":"pauta"}'
```

### Levar para Roteiro

```bash roteiro
curl -sS -X POST "$BASE/cards/$ID/move" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: athena" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":2,"stage":"roteiro"}'
```

### Pedir a aprovação do João

```bash enviar
curl -sS -X POST "$BASE/cards/$ID/move" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: athena" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":3,"stage":"aprovacao"}'
```

### Aprovar pela sessão do navegador

```bash aprovar
curl -sS -X POST "$BASE/cards/$ID/approve" \
  -b "$COOKIE" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":4,"comment":"Pode produzir."}'
```

### Registrar o material

```bash produzir
curl -sS -X POST "$BASE/cards/$ID/move" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: athena" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":5,"stage":"produzido","produced_url":"https://example.org/material.mp4"}'
```

### Registrar uma publicação que já aconteceu

```bash registrar
curl -sS -X POST "$BASE/cards/$ID/move" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: iris" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":6,"stage":"publicado","published_url":"https://example.org/post/corrida","published_at":"2026-12-05T10:00:00-03:00"}'
```

### Registrar o resultado

```bash medir
curl -sS -X POST "$BASE/cards/$ID/result" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: iris" \
  -H "Content-Type: application/json" \
  -d '{"expected_revision":7,"result":{"alcance":420,"curtidas":18,"salvamentos":4,"measured_at":"2026-12-06T09:00:00Z"},"learning":"Repetir a demonstração no começo."}'
```

### Conferir a revisão 8 e o histórico

```bash ficha
curl -sS -X GET "$BASE/cards/$ID" \
  -H "Authorization: Bearer $FORJA_API_KEY" \
  -H "X-Praxis-Actor: argos"
```

## Quando a API recusa

| HTTP e código | Como seguir |
| --- | --- |
| 400 `ACTOR_REQUIRED`, `unknown_field` ou `expected_revision_required` | Confira o cabeçalho, os nomes dos campos e a revisão lida. |
| 400 `comment_required` | Explique o motivo do ajuste ou da reprovação. |
| 403 `actor_forbidden` | Confira a atribuição na tabela de autores. |
| 404 `not_found` | Confira a peça e a conta em uso. |
| 409 `REVISION_CHANGED` | Leia a ficha novamente. A resposta informa `current_revision`. |
| 409 `invalid_transition`, `not_awaiting_review`, `material_required`, `publication_required`, `publication_in_future` ou `result_required` | Confira a etapa, a decisão mais recente e os dados exigidos para avançar. |
| 409 `task_exists` | A tarefa de revisão já existe. O identificador vem em `existing.id`. |
