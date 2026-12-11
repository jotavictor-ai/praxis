# Praxis — DESIGN (produto)

Registro mínimo para polish visual (fluxo Impeccable / typeset + layout).

## Regra (pedido do João)

Quando o pedido for **ajuste geral de design**, aplicar o mesmo padrão em **todas as abas** (`praxis-page`, `PageHero`, `StatGrid`, kickers `praxis-kicker-row`) — não só na tela que apareceu no print.

## Tom

- **Simples:** sem jargão (“cockpit”, “painel operacional”).
- **Premium minimalista:** escuro, vidro leve, ouro só em XP/nav ativo.
- **Organizado:** rótulos alinhados à esquerda do bloco; números com `tabular-nums`.

## Tipografia

A Bricolage Grotesque dá peso aos títulos e destaca o número que resume cada tela. O eixo óptico `opsz` acompanha o tamanho do texto no navegador. A Geist tem desenho mais discreto para ler frases, reconhecer rótulos e usar os controles no celular. A Geist Mono reserva a mesma largura para cada caractere do relógio, das colunas numéricas e dos identificadores.

| Papel | Família e peso | Tamanho | Altura de linha | Tracking |
| --- | --- | --- | --- | --- |
| Título de página (`PageHero`, `.praxis-title`, alias `.forja-title`) | Bricolage 700 | 24 px, 30 px a partir de 640 px | 1,12 | −0,03 em |
| Tarefa em destaque no Hoje | Bricolage 600 | 24 / 36 px | 1,12 / 1,05 | −0,03 / −0,04 em |
| Título de seção (`SectionHeading`) | Bricolage 600 | 20 / 24 px, compacto 14 px | 1,20, compacto 1,25 | −0,02 / −0,01 em |
| Título de card, diálogo ou folha (`.praxis-card-title`) | Bricolage 600 | 18 px, 14 a 16 px em cards densos | 1,25 a 1,375 | −0,015 em |
| Valor principal (`StatTile`, `.praxis-stat-value`) | Bricolage 600, tabular | 24 px, 16 px no anel do Hoje | 1,15, anel 1 | −0,025 em |
| Título da Landing | Bricolage 800 | 50,4 a 105,6 px | 1 | −0,04 em |
| Corpo e descrição | Geist 400 | 16 px, descrição compacta 14 px | 1,5 a 1,625 | normal |
| Ações, chips e rótulos | Geist 400 a 700 | 12 a 16 px, rótulo de métrica 12 px | 16 px no rótulo, 20 px na ação de 14 px | normal, +0,025 em em `.praxis-kicker` |
| Cronômetro do Foco | Geist Mono 600 | 60 / 72 px | 1 | normal |
| Horário ou valor em coluna, ID | Geist Mono 500 ou 600 | 11 a 14 px | 1 a 1,5 conforme a linha | normal, com espaço entre os dígitos no final do cartão |

Use `tabular-nums` para manter a posição dos dígitos em contadores, percentuais e valores que precisam de comparação. Na Bricolage 600, os dez dígitos têm a mesma largura com esse recurso (14,64 px a 24 px). Um total isolado e o contador de dias do hábito podem assim usar a display. O cronômetro de Foco usa mono também nos dois-pontos. Chips de sequência, contagens do quadro e números de etapas usam a fonte do corpo.

**Como trocar a fonte.** Atualize as três pilhas `--font-sans`, `--font-display` e `--font-mono` em `src/index.css` e a única URL do Google Fonts em `index.html`. O Tailwind já aponta para essas variáveis. Para calibrar o fallback do novo desenho, meça a largura de uma amostra a pesos iguais e as tabelas da fonte. Em cada face local, `size-adjust` é a razão entre a largura alvo e a local. As métricas de ascendente, descendente e entrelinha usam o valor absoluto em unidades por em, dividido por essa razão. Confira o hero e a primeira lista do Hoje a 390 px com as fontes bloqueadas.

## Layout de página

- Container: `.praxis-page` (max-w-6xl).
- Hero: `PageHero` + `StatGrid` / `StatTile` (`src/components/layout/PraxisPage.jsx`).
- Seções: `SectionHeading` (kicker + h2 + ação à direita com `sm:items-center` no desktop).
- Composição (`PraxisBand` / `PraxisSplit`): faixa de título/filtro em 100% de largura; miolo (lista | trilho ou colunas) começa **abaixo**, com topo de cards alinhados (`items-stretch`). Trilho lateral nunca compartilha a row do h2.

## Cores por área (domain)

Manter tokens em `index.css` (`--domain-*`). Ideias = ciano suave; metas = primary; hábitos = wellness/ember.

## Anti-slop (evitar)

- Mono + letter-spacing enorme em labels de métrica.
- Subtítulo “cockpit” na marca.
- Cards dentro de cards sem necessidade.

## Lote 7 — app quieto (2026-07-06)

- **Subtrair:** mesh fraco, glass flat, kickers sentence-case, `card-domain` sem hover lift, sidebar menos ouro/sombra, Dashboard sem glow por widget.
- **Manter:** Agora, voz, hierarquia `PageHero`, ouro só nav/XP.
- **Lote 8:** `PraxisInlinePromo` — promos do Hoje com mesma shell; 1 gradiente forte só se necessário (evitar em revisão/meta).
- **Lote 9 (2026-07-09):** empty Agora ≤2 CTAs; HeroDay strip `bg-card/40` (sem glass no Hoje); Avoidance com **dot** de severidade (sem `border-l-4`); glass residual só login/splash/404.
- Calendar: ver `docs/PRAXIS-CALENDAR-SYNC.md`.

## Visual premium — Fase 0 (2026-10-14)

- **Elevação:** `--elev-1/2/3` (+ `shadow-elev-*` no Tailwind, classes `praxis-elev-*`). `.praxis-panel` (todo `Card`) usa nível 1; destaque do Hoje usa 2; ilha mobile usa 3. `praxis-glow-gold` soma por cima do nível — no máximo 1 por tela.
- **Seção:** `SectionHeader` (`icon`, `count`, `action`); `SectionHeading` é o mesmo componente.
- **Vazio:** `PraxisEmptyState` com medalhão; `tone="gold"` só para vazio que convida a começar.
- **Carregando:** `Skeleton` com varredura (`praxis-skeleton`), parada em `prefers-reduced-motion`.
- **Mobile:** navegação em ilha flutuante; conteúdo reserva `6.5rem + safe-area` embaixo até `lg`.

## Visual premium — Fase 3 (2026-10-14)

- **Carteira (Finanças › Agora):** `WalletHero` (caixa livre + caixa, reservado, faturas) e `WalletCards` (grade no desktop, com grupos Contas e Cartões de crédito; o leque saiu no Master Polish 2.0; carrossel com snap abaixo de `lg`). Cor do cartão em `src/lib/financeBrand.js`: paleta de 10 com texto sólido AA testado em `api/finance.wallet.test.mjs`; roxo só no Nubank.
- **Ocultar valores:** `useHideMoney()` + `formatMoney`/`maskMoneyText` (`R$ •••••`), salvo em `finance_settings.hide_values`. Todo valor de Finanças e do card do Hoje passa por aí.
- **Hábitos:** linha = `praxis-board-card` + `AreaRuler` (tique lateral de 3px na cor da área) + `TaskAreaChip`, horário, sequência em chip de corpo com algarismos tabulares; feito = verde igual à tarefa.

## Visual premium — Fase 4 (2026-10-14)

- **Pode gastar até o salário:** o hero da carteira mostra `safe_to_spend` = livre − compromissos até a véspera do `salary_day` (fixas não pagas no mês, assinaturas active/keep, mínimo de cartão em aberto). A linha "Compromissos até o salário" abre a lista em popover.
- **Selo do cartão:** `Paga` (verde), `Mínimo pago · rolou` (neutro, nunca vermelho: rolar é decisão), `Mínimo em aberto` (âmbar). Selo sólido com texto escuro, AA em qualquer cor de banco.
- **Lançar gasto:** pílula primária nas ações da carteira, no cabeçalho das outras abas e no card do Hoje; `SpendSheet` (sheet de baixo, foco no valor, chips de categoria) com desconto otimista no overview.
- **Movimentações:** extrato por dia (`Hoje`, `Ontem`, `seg, 12/10`) com ícone de categoria em `src/lib/financeCategories.js`; manual leva o selo "lançado por ti". Toque troca a categoria.
- **Organização:** barras por categoria num tom só (ouro); com limite, a barra é o consumo: ouro < 80%, laranja 80–100%, vermelho só acima, sempre com o texto do status. Fatura e transferência entre contas ficam fora.

## E2E mobile (390px)

```bash
npm run test:e2e:mobile:prod
# rotas logadas: PRAXIS_E2E_PASSWORD='…' npm run test:e2e:mobile:prod
```

## Opcional (pós-fechamento)

- Status vivo: `docs/ONDE-ESTAMOS.md`.

## Sistema de módulo

- Use `PageHero` para o título da aba, uma frase opcional e a ação à direita. As ações podem quebrar de linha.
- Use `PillTabs` para alternar painéis ou visões. A fileira rola por dentro, revela a seleção e esmaece só o lado com conteúdo fora da vista.
- Cards têm raio de 16 px, borda de 1 px em `border` e elevação 1. Blocos internos têm raio de 12 px e as pílulas têm raio pleno.
- Reserve 12 px em blocos compactos, 16 px em cards e 24 px em seções amplas. Use 12 px entre cards irmãos e 24 px entre seções.
- Métricas ficam à esquerda, com legenda de 12 px em Geist e valor de 24 px em Bricolage 600 com algarismos tabulares. Use `StatTile` ou as classes `praxis-stat-label` e `praxis-stat-value` dentro de um card existente.
- Depois da leitura, listas vazias usam `PraxisEmptyState` com uma ação contextual. Ações têm alvo de pelo menos 44 px e foco visível.

## Cores de estágio

Em Negócios, use o mapa de `src/lib/businessStageColors.js`. Cada estágio tem um token `--stage-<estagio>`, com contraste mínimo de 4,5:1 nas superfícies escuras. A marca de cor acompanha o nome em cartões, seletores e legendas.

| Estágios | Cores |
| --- | --- |
| Potencial, Prospecção, Negociação | Azul acinzentado, azul e âmbar |
| Piloto, Implantação, Operação | Verde suave, dourado e verde |
| Pausado, Encerrado, Perdido | Cinza neutro, ardósia e rosa apagado |

### Etapas de Conteúdo

No quadro e na ficha, cada etapa usa uma marca de cor junto ao nome. As abas do celular mostram também a contagem. Os tokens seguem o padrão `--stage-<etapa>` do módulo de Negócios.

| Etapa | Token | Cor |
| --- | --- | --- |
| Ideia | `--stage-ideia` | Azul acinzentado |
| Pauta | `--stage-pauta` | Azul |
| Roteiro | `--stage-roteiro` | Lavanda |
| Aprovação | `--stage-aprovacao` | Âmbar |
| Produzido | `--stage-produzido` | Turquesa |
| Publicado | `--stage-publicado` | Verde |
| Medido | `--stage-medido` | Sálvia |

## Master Polish 2.0 (2026-12-11)

- **Identidade oficial:** Obsidian (`--background: 240 10% 6%`, `--card: 240 8% 10%`, `--surface-elevated: 240 8% 14%`), dourado champanhe (`--primary` / `--gold: 40 58% 62%`, `#D4AF67`) e roxo ametista co-oficial (`--ai: 258 90% 66%`, `--ai-foreground: 255 92% 77%`) para praxIA, Modo Foco e automação.
- **Tokens semânticos completos:** `--success` (`158 64% 52%`), `--warning` (`38 92% 58%`), `--info` (`213 94% 68%`) e `--destructive` (`0 82% 65%`), usados via `StatusBadge`, `SourceFreshnessBadge` e `StatTile` em vez de cores cruas do Tailwind.
- **Contraste AA:** `--muted-foreground` elevado para `240 6% 66%` para garantir leitura confortável em telas móveis e desktop sob luz ambiente.
- **Botões semânticos:** `variant="ai"` (roxo ametista + obsidian para IA e foco) e `variant="subtle"` (ações secundárias discretas como "Não rolou", sem competir com o CTA principal).
- **praxIA:** `PraxiaAvatar` com 7 estados (`disponivel`, `pensando`, `consultando`, `executando`, `concluido`, `atencao`, `erro`) e `PraxiaDrawer` contextual acessível no cabeçalho de qualquer aba, respeitando `prefers-reduced-motion`.
- **Navegação modular:** `src/lib/modules.js` + `src/lib/praxisNav.js`. Frentes sai do menu padrão (`hiddenByDefault: true`), mantendo rota e API para agentes e reativação opcional em Configurações. Barra inferior mobile ganha scrim suave (`.praxis-mobile-scrim`).
- **Modo Demonstração:** `DemoBanner` deixa explícito quando a conta é sintética. O que o servidor bloqueia na conta demo:
  - envio real de WhatsApp do CRM (`403 demo_blocked`; o canal fica no simulado);
  - push: inscrição e teste (`403 demo_blocked`), e o relógio de lembretes pula a demo;
  - Google Agenda (`/api/calendar/today` devolve lista vazia; o resto de `/api/calendar` dá `403 demo_blocked`);
  - Pierre (`POST /api/finance/sync`) e Pluggy (`POST /api/finance/ingest/pluggy`), ambos `403 demo_blocked`;
  - áudio: `POST /api/transcribe`, `POST /api/captures` e `POST /api/captures/:id/retry` dão `403 demo_blocked`;
  - modelo de IA: `POST /api/praxia/ask` e `POST /api/praxia/confront` respondem pela regra local e `POST /api/parse-voice` usa o interpretador local. `PRAXIS_DEMO_AI=live` liga o modelo só nessas rotas de texto, sempre pela cota por conta; áudio continua bloqueado.
  - A chave de agente opera sempre a conta do titular e nunca alcança a demo.
