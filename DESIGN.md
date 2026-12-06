# Praxis: sistema visual

O guia normativo é [docs/DESIGN.md](docs/DESIGN.md). As fontes ativas são Geist para corpo e controles, Bricolage Grotesque para títulos e números de destaque, e Geist Mono para relógios e colunas numéricas. As pilhas e os tokens em execução ficam em `src/index.css`.

## Escala de produto

- Cartão de módulo e cabeçalho: raio de 16 px, preenchimento de 16 px no celular e 24 px em seções amplas.
- Bloco interno e métrica: raio de 12 px, preenchimento de 12 px quando compacto.
- Ações de produto: `Button` com `shape="pill"`, alvo mínimo de 44 × 44 px, foco visível. Os tamanhos usam preenchimento horizontal de 12, 16 ou 24 px. Landing e Login mantêm suas composições próprias.
- Abas: `PillTabs`, com alvo mínimo de 44 px e seleção que permanece visível na rolagem.

O acento dourado identifica navegação e progresso. O tom da interface é calmo, direto e orientado à prática diária.
