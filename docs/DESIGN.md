# Praxis — DESIGN (produto)

Registro mínimo para polish visual (fluxo Impeccable / typeset + layout).

## Regra (pedido do João)

Quando o pedido for **ajuste geral de design**, aplicar o mesmo padrão em **todas as abas** (`praxis-page`, `PageHero`, `StatGrid`, kickers `praxis-kicker-row`) — não só na tela que apareceu no print.

## Tom

- **Simples:** sem jargão (“cockpit”, “painel operacional”).
- **Premium minimalista:** escuro, vidro leve, ouro só em XP/nav ativo.
- **Organizado:** rótulos alinhados à esquerda do bloco; números com `tabular-nums`.

## Tipografia

| Papel | Classe / fonte |
|--------|----------------|
| Título de página | `.forja-title` + Space Grotesk |
| Rótulo de seção | `.forja-kicker` ou `.praxis-kicker-row` (Inter, tracking moderado) |
| Corpo | Inter 16px, `leading-relaxed` em descrições |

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

- **Carteira (Finanças › Agora):** `WalletHero` (caixa livre + caixa, reservado, faturas) e `WalletCards` (leque no desktop, carrossel com snap no celular). Cor do cartão em `src/lib/financeBrand.js`: paleta de 10 com texto sólido AA testado em `api/finance.wallet.test.mjs`; roxo só no Nubank.
- **Ocultar valores:** `useHideMoney()` + `formatMoney`/`maskMoneyText` (`R$ •••••`), salvo em `finance_settings.hide_values`. Todo valor de Finanças e do card do Hoje passa por aí.
- **Hábitos:** linha = `praxis-board-card` + `AreaRuler` (tique lateral de 3px na cor da área) + `TaskAreaChip`, horário, sequência em chip mono; feito = verde igual à tarefa.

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
- Métricas ficam à esquerda, com legenda de 12 px e valor de 24 px, peso 600 e algarismos tabulares. Use `StatTile` ou as classes `praxis-stat-label` e `praxis-stat-value` dentro de um card existente.
- Depois da leitura, listas vazias usam `PraxisEmptyState` com uma ação contextual. Ações têm alvo de pelo menos 44 px e foco visível.
