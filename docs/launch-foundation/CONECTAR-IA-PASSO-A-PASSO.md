# Ligar ChatGPT, Claude e Muse na sua Praxis · passo a passo do João (5.1 e teste do Muse)

Para: João. Escrito pela A.N.A. em 15/12/2026. Tempo: uns 10 minutos para os três.
O que já está pronto no servidor: a conexão de IA por pessoa está ligada para a sua conta desde a promoção do MCP, e responde em `https://onepraxis.app/api/mcp` e em `https://dopraxis.vercel.app/api/mcp`. Ninguém além de você consegue ligar uma IA hoje (convidados continuam fora).

Legenda: os caminhos de menu do ChatGPT, do Claude e do Muse são os de hoje e mudam com frequência. Se um nome não bater, procure por "conector", "connector" ou "app personalizado".

## Antes

1. Abra `https://onepraxis.app` no navegador em que você usa o ChatGPT/Claude e entre na sua conta (usuário e senha, ou Google se já ligou).
2. Em Configurações › Conexões (ou no cartão "Conexões de IA"), copie o **endereço para colar na sua IA**. É o mesmo para os três.

## ChatGPT

1. No ChatGPT (computador): Configurações › Apps e conectores › Avançado › ligue o **Modo desenvolvedor**.
2. Volte em Apps e conectores › **Criar**. Nome: `Praxis`. URL: o endereço copiado. Autenticação: **OAuth**. Marque que confia no app e crie.
3. Abre a tela da Praxis pedindo permissão: confira que diz "ChatGPT", veja a lista do que ele vai poder fazer e toque em **Permitir**.
4. Numa conversa nova, ative o conector Praxis (botão + › Mais › Praxis) e peça: "O que eu tenho hoje na Praxis?".
5. Teste de escrita: "Cria uma tarefa na Praxis: teste do ChatGPT, hoje". Confira no app e apague depois.

## Claude

1. No Claude (computador ou site): Configurações › **Conectores** › **Adicionar conector personalizado**.
2. Nome: `Praxis`. URL: o endereço copiado. Adicionar.
3. Toque em **Conectar**: abre a tela da Praxis; confira que diz "Claude" e **Permita**.
4. Numa conversa, ligue a ferramenta Praxis no menu de ferramentas e peça: "Como foi minha semana na Praxis?".
5. Teste de escrita igual ao do ChatGPT, e apague a tarefa depois.

## Muse (Meta) · teste

O caminho oficial de empresa (Muse Connector Platform) exige empresa verificada e revisão da Meta; é para depois do lançamento. O teste de hoje é o conector que a própria pessoa adiciona, que a Meta não revisa. Se o seu Muse não tiver essa opção, anote isso: já é a resposta do teste.

1. No Muse (app ou muse.ai): Configurações › Conectores (ou Apps) › **Adicionar conector personalizado**.
2. URL: o endereço copiado. Autorize na tela da Praxis (confira que o nome mostrado é o do Muse).
3. Pergunte: "O que eu tenho hoje na Praxis?" e "Cria uma tarefa: teste do Muse".
4. Anote para a A.N.A.: se conectou, se pediu login, quais ferramentas ele mostrou e se a tarefa apareceu.

## Depois de cada um

- A.N.A. confere no banco, sem abrir segredo, se o cliente entrou por CIMD ou DCR e se é público ou com segredo (fecha a dúvida R2 do Argos).
- Para desligar uma IA: Configurações › Conexões › Desligar. O acesso dela cai na hora.

## O que isso destrava

Com ChatGPT e Claude reais funcionando na sua conta (as 16 ferramentas usadas de verdade), a Landing pode ganhar "Conecte a IA que você já usa" e a conexão pode ser aberta aos convidados (`PRAXIS_MCP_ACCOUNTS`), depois dos ajustes que o Argos pediu (estão na Fase 5).
