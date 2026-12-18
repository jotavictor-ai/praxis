# Conectar ChatGPT, Claude, Muse ou outra IA na sua Praxis

Guia operacional e passo a passo para ligar uma IA externa à sua conta Praxis via MCP (`https://onepraxis.app/api/mcp`).

Legenda: os nomes de menu no ChatGPT, no Claude e no Muse podem mudar com atualizações dos apps. Se um rótulo variar, procure por "Conector", "Connector" ou "Adicionar conector personalizado".

## Como ligar no servidor (variáveis de ambiente)

O servidor continua seguro por padrão (fechado para contas convidadas até a chave ser trocada):

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `PRAXIS_MCP` | ausente = desligado | `1` liga as rotas `/.well-known/oauth-*`, `/api/oauth/*` e `/api/mcp`. Desligada, tudo responde `404`. |
| `PRAXIS_MCP_ACCOUNTS` | vazio (`owner`) | Vazio ou `owner`: libera só a conta titular legada. `all`: libera qualquer conta real que não seja demonstração e tenha aceitado a versão vigente dos termos. Lista de IDs separados por vírgula: libera apenas as contas listadas (nunca demo). |
| `PRAXIS_MCP_DAILY_WRITES` | `500` | Teto diário de chamadas de escrita MCP por conta, persistido em `praxis_mcp_daily_writes` (sobrevive a reinício, zera à meia-noite de Fortaleza). Leituras não entram nesse teto. |
| `PRAXIS_PLAN_ENFORCEMENT` | ausente = desligado | Quando `1`, exige plano Pro para conectar IA (rotina e finanças manuais) e plano Business para ferramentas de negócios e conteúdo. CRM da RCA e governança seguem exclusivos da conta titular. |

## Antes de conectar

1. Abra `https://onepraxis.app` no navegador e entre na sua conta (usuário e senha, ou Google).
2. Abra **Conexões de IA** (`/conexoes`, acessível também por Configurações › Conexões de IA) e toque em **Copiar endereço** (`https://onepraxis.app/api/mcp`). O endereço é o mesmo para qualquer IA.

## ChatGPT

1. No ChatGPT (computador): Configurações › Apps e conectores › Avançado › ligue o **Modo desenvolvedor** (se necessário na sua conta).
2. Em Apps e conectores › **Adicionar conector personalizado** (ou **Criar**): Nome `Praxis`, URL `https://onepraxis.app/api/mcp`, Autenticação **OAuth**.
3. Abre a tela da Praxis: entre com seu usuário e senha (se não estiver logado), confira o nome da IA, o selo de verificação e as permissões agrupadas por área, e toque em **Permitir** (ou **Agora não** para cancelar).
4. Numa conversa nova, ative o conector Praxis e peça: "O que eu tenho hoje na Praxis?".

## Claude

1. No Claude (computador ou web): Configurações › **Conectores** › **Adicionar conector personalizado**.
2. Nome `Praxis`, URL `https://onepraxis.app/api/mcp`, salve e toque em **Conectar**.
3. Na tela de autorização da Praxis, confira as permissões por área e toque em **Permitir**.
4. Numa conversa, ative o conector Praxis e peça: "Como está minha semana na Praxis?".

## Muse

1. No Muse: abra as configurações de conectores personalizados da sua conta e adicione `https://onepraxis.app/api/mcp`.
2. Na tela de autorização da Praxis, confira as permissões e toque em **Permitir**.
3. Peça ao Muse para consultar suas tarefas de hoje ou criar uma tarefa de teste.

## Outra IA compatível

1. Na sua IA, abra a opção de adicionar um conector personalizado (MCP com OAuth 2.1).
2. Cole `https://onepraxis.app/api/mcp` e conclua a autorização tocando em **Permitir** na tela da Praxis.

## Testar e desconectar

- **Testar conexão:** em `/conexoes`, toque em **Testar conexão** depois da primeira pergunta na IA. O botão lê a última chamada bem-sucedida da sua conta em `praxis_mcp_audit` e confirma com a ação e o horário (por exemplo: *"Funcionou: a IA leu suas tarefas às 21:04"*).
- **Ver o que cada IA pode fazer:** cada conexão ativa lista suas permissões em português claro, o destino de retorno e o selo `Não verificada` quando o cliente entrou por registro dinâmico.
- **Desconectar:** toque em **Desconectar** e confirme no diálogo. Os tokens antigos daquela IA passam a receber `401` na hora.

## Catálogo por plano e limites invioláveis

- **Pro e Business (rotina e finanças manuais):** tarefas (listar, criar, editar, concluir/adiar, arquivar), hábitos (listar com grade da semana, criar com a mesma regra de duplicado da API, marcar feito/não rolou), agenda da conta (hoje e semana), foco (resumo e registro até 12 h/sessão e 24 h/dia), metas (listar, criar, atualizar progresso), ideias, capturas de texto, compras (listar, adicionar, marcar comprada), frentes, revisão semanal/mensal e finanças manuais (visão geral, mês e lançamento manual).
- **Business:** quadro de conteúdo (listar, criar peça e mover nas etapas de preparo até aprovação) e negócios (visão geral, clientes, negócios e registro de notas/entregas/decisões).
- **Só conta titular (legacy):** CRM da RCA e governança.
- **Ações invioláveis (nunca expostas como ferramenta):** confirmar dinheiro, aprovar conteúdo, disparar WhatsApp real, exportar dados, apagar conta ou remover limites de orçamento continuam exclusivas da pessoa no app e devolvem `code: "needs_human"` com link interno para a tela correspondente.
