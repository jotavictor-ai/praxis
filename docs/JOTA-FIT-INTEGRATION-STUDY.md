# Estudo Arquitetural: Integração entre Praxis e Jota Fit

Análise técnica comparativa das **8 alternativas** de integração entre a **Praxis** e o **Jota Fit**, avaliadas sob **12 critérios objetivos** a partir da leitura real dos dois repositórios (`apps/praxis` e `apps/jota-fit`).

---

## 1. Fatos Técnicos Verificados nos Dois Repositórios

| Dimensão | Praxis (`apps/praxis`) | Jota Fit (`apps/jota-fit`) |
|---|---|---|
| **Runtime UI** | React `18.3.1` + React Router `6.30.4` + Vite `6.4.3` (instaladas pelo `package-lock.json`) | React `19.3.1` + React Router `8.4.0` + Vite `8.3.4` |
| **Estado e Queries** | `@tanstack/react-query` `5.90.21` (lockfile) + cache offline próprio | `@tanstack/react-query` `5.104.2` + Firestore IndexedDB multi-aba |
| **Backend e Dados** | Express na VPS + SQLite (`better-sqlite3`, camada dual `api/storage` com paridade Firestore) | Zero backend próprio (`/api/` sem handlers, sem Cloud Functions); acesso direto ao Firestore `(default)` em `southamerica-east1` com regras e testes de emulador |
| **Autenticação** | Cookie de sessão `praxis_sid` (`HttpOnly`, `SameSite=Lax`, `Secure`) no Express | Firebase Auth `13.2.0` (e-mail link + Google) com `authDomain` próprio `jota-fit.web.app` e retorno `/__/auth/handler` no mesmo domínio para funcionar no iPhone/Safari |
| **Hospedagem** | Vercel (`dopraxis.vercel.app` / `onepraxis.app`) com rewrites para VPS | Firebase Hosting (`site: "jota-fit"`, `jota-fit.web.app`), com redirecionamento da Vercel |
| **PWA e Offline** | Manifesto PWA próprio + cache localStorage | `vite-plugin-pwa` `2.0.0` + Workbox (`registerType: 'prompt'`), precache de 3 catálogos (`1.444` exercícios, `63` alimentos, `130` degraus de skills) e 26 pôsteres sob demanda |
| **Hardware e Recursos** | Microfone (captura de voz) | Câmera (`@zxing/browser` para código de barras de alimentos) + `react-body-highlighter` |
| **Cabeçalhos de Segurança** | Origem validada no Express (`allowedBrowserOrigins`) | `Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'self'; script-src-attr 'none'; font-src 'self'; media-src 'self' blob:; worker-src 'self'; manifest-src 'self'`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, `Referrer-Policy: strict-origin` |
| **Orçamento de Bundle** | Code-splitting por rota (meta do repo: Lighthouse mobile acima de 85, `docs/PLANO-PRAXIS-EVOLUCAO-2026-10.md`) | Orçamento automatizado por aba em `scripts/check-build.mjs` que bloqueia deploy se estourar gzip |
| **Integração Atual** | Link externo no menu (`praxisNav.js`) e redirect em `/jota-fit/*`, `/treinos`, `/nutricao`; tabelas antigas aposentadas sem tela | Produto 100% independente, com fluxo próprio de alunos (`RequirePersonal`), exportação de dados e ciclo de assinatura/evolução próprio |

---

## 2. Matriz Comparativa: 8 Alternativas x 12 Critérios

Escala objetiva: **Ótimo** (favorável sem atrito relevante), **Bom** (viável com cuidado moderado), **Médio** (custo ou atrito perceptível), **Ruim** (risco alto, quebra de isolamento ou bloqueio estrutural).

| Critério | 1. Modo embed dedicado | 2. Iframe seguro | 3. Microfrontend (Module Federation) | 4. Integração por rotas (proxy/rewrite) | 5. Componentes compartilhados | 6. Interface integrada por API | 7. Login único (SSO) | 8. Link profundo (fallback atual) |
|---|---|---|---|---|---|---|---|---|
| **1. Complexidade** | Alta (layout sem chrome + estado embed) | Média (CSP + handshake) | Muito alta (two-react runtime, bundler) | Média (rewrites + asset base + SW) | Alta (pacote/monorepo, versionamento) | Média/Alta (criar backend/API no Jota Fit) | Média/Alta (unificar identidade nos dois) | **Ótima** (já existe, custo mínimo) |
| **2. Segurança** | Média (precisa relaxar `frame-ancestors` se embutido) | Média (precisa abrir CSP para origem da Praxis e validar `postMessage`) | Ruim (mesma origem JS = mesma superfície XSS/token) | Média/Ruim (cookie da Praxis + SW no mesmo domínio) | Média (acopla superfície de dependências) | **Ótima** (escopo OAuth/token mínimo, leitura isolada) | **Ótima** (padrão OIDC/Firebase Auth se bem isolado) | **Ótima** (preserva `frame-ancestors 'none'` intacto) |
| **3. Compatibilidade React 19/Router 8/Firebase vs React 18/Router 6/Express** | **Ótima** (isolado no browser se iframe) | **Ótima** (processo DOM isolado) | **Ruim** (React 19 + Router 8 + Vite 8 conflitam com React 18 + Router 6 + Vite 6) | **Ótima** (SPAs separadas por path, mas conflito de Service Worker) | **Ruim** (componentes React 19 não são drop-in em React 18) | **Ótima** (contrato HTTP/JSON agnóstico de framework) | **Ótima** (contrato de identidade agnóstico de UI) | **Ótima** (zero acoplamento de runtime) |
| **4. Auth no Safari / iOS ITP** | **Ruim** (iframe cross-origin sofre storage partitioning e bloqueio de Firebase Auth / IndexedDB) | **Ruim** (Safari ITP isola IndexedDB/cookies em iframe de terceiro; login Google quebra) | Bom (mesma origem, mas auth Firebase vs Express duplica sessão) | Bom (se mesmo domínio, mas `/__/auth/handler` e `authDomain` exigem migração cuidadosa) | N/A (depende do host) | **Ótima** (token server-to-server ou OAuth no backend, sem third-party storage) | **Ótima** (redirect first-party em cada domínio ou custom token seguro) | **Ótima** (cada app roda first-party no próprio domínio) |
| **5. Mobile / PWA e câmera** | **Ruim** (`Permissions-Policy: camera=(self)` bloqueia scanner `@zxing/browser` em iframe; double chrome) | **Ruim** (câmera cross-origin exige delegação explícita e UX em tela de 390px fica apertada) | Médio (um único SW precisaria gerenciar precache de 1.444 exercícios + mídia) | **Ruim** (dois `sw.js` no mesmo domínio colidem em escopo e cache Workbox) | Bom | **Ótima** (Praxis exibe só resumo leve; execução pesada fica no PWA do Jota Fit) | **Ótima** (ambos continuam PWAs instaláveis de primeira classe) | **Ótima** (PWA nativo do Jota Fit com offline real e câmera intacta) |
| **6. Deploy independente** | Médio (contrato visual/rota embed acopla releases) | Bom (enquanto URL/CSP não mudar) | **Ruim** (mudança de versão do Vite/React quebra o host) | Médio (mudança de rotas exige sincronizar rewrites da Vercel/Hosting) | **Ruim** (toda mudança no pacote exige rebuild/publicação nos dois) | **Ótima** (API versionada desacopla deploys) | **Ótima** (contrato de auth estável) | **Ótima** (100% desacoplado) |
| **7. Manutenção contínua** | Média/Ruim (manter dois modos de navegação no Jota Fit) | Média (debugar CSP, resize e auth no Safari) | **Ruim** (custo desproporcional ao tamanho do time) | Média/Ruim (depurar conflitos de SW e cache) | Ruim (manter compatibilidade React 18/19) | **Boa** (superfície pequena se limitada a resumo) | **Boa** (após Praxis migrar para Firebase Auth) | **Ótima** (praticamente zero) |
| **8. Desempenho** | Médio (carrega bundle inteiro do Jota Fit dentro da Praxis) | Médio (segundo contexto de renderização + memória no celular) | Ruim (duas cópias de React/Router no navegador) | Bom (mas risco de cache corrompido entre SWs) | Bom | **Ótima** (1 chamada JSON leve no Hoje, zero impacto no bundle) | **Ótima** (sem sobrecarga de runtime) | **Ótima** (respeita `check-build.mjs` e a meta de Lighthouse de cada app) |
| **9. Isolamento de falhas e dados** | Bom (se iframe) | Bom | **Ruim** (erro de runtime derruba o host) | Médio (falha de proxy afeta o subcaminho) | Médio | **Ótima** (fallback gracioso se Jota Fit estiver fora) | **Ótima** (dados permanecem em bancos/regras separados) | **Ótima** (isolamento total) |
| **10. Assinaturas e produto próprio** | Médio (confunde marca e limites de plano) | Médio (parece sub-aba, enfraquece percepção de app próprio) | **Ruim** (funde os produtos em um monólito) | Médio (domínio compartilhado dilui identidade) | Neutro | **Ótima** (Jota Fit mantém planos, marca e app próprio; Praxis consome integração opcional) | **Ótima** (permite conta única do ecossistema mantendo produtos e assinaturas separados) | **Ótima** (100% independente comercialmente) |
| **11. Comunicação entre apps** | Média (`postMessage` frágil e limitado por ciclo de vida) | Média (`postMessage`) | Alta (estado compartilhado em memória) | Baixa (apenas URL/query) | N/A | **Ótima** (dados estruturados reais: treino feito hoje, kcal/proteína, streak) | Média (compartilha identidade, não estado de domínio) | Baixa (apenas query params e deep links de retorno) |
| **12. Preservação da independência do Jota Fit** | Média (exige modo especial para a Praxis) | Média (exige flexibilizar segurança do Hosting para a Praxis) | **Ruim** (destrói independência técnica) | Média (subordina URL do Jota Fit ao domínio da Praxis) | Média (trava evolução de stack do Jota Fit) | **Ótima** (Jota Fit expõe contrato limpo se quiser; funciona 100% sem a Praxis) | **Ótima** (identidade compartilhada sem acoplar código nem dados) | **Ótima** (independência absoluta) |

---

## 3. Análise Detalhada das 8 Alternativas

1. **Modo embed dedicado (`/embed/*` no Jota Fit):** força o Jota Fit a manter uma segunda casca de navegação sem barra inferior e ainda depende de iframe para rodar React 19 + Router 8 dentro da Praxis (React 18 + Router 6). Herda todos os problemas de Safari ITP e bloqueio de câmera.
2. **Iframe seguro:** obriga remover `frame-ancestors 'none'` do `firebase.json` do Jota Fit (reduzindo a postura de segurança validada por `tests/hosting.test.js`), sofre com o particionamento de IndexedDB e cookies do Safari no iPhone (quebrando a sessão Firebase Auth e o cache offline do Firestore) e prejudica o scanner de código de barras (`camera=(self)`).
3. **Microfrontend (Module Federation / Import Maps):** tecnicamente inviável sem reescrever a Praxis para React 19 + Vite 8 + React Router 8 (ou carregar dois Reacts simultâneos, estourando o orçamento de JS de ambos os apps). Quebra o deploy independente e aumenta a superfície de XSS na mesma origem.
4. **Integração por rotas (proxy `/jota-fit/*`):** parece simples no papel, mas dois PWAs com `vite-plugin-pwa`/Workbox sob o mesmo domínio disputam o escopo do Service Worker (`/` vs `/jota-fit/`), complicam `authDomain` (`/__/auth/handler`) no iOS e acoplam o roteamento de deploy.
5. **Componentes compartilhados:** enquanto Praxis usa React 18.3 e Jota Fit usa React 19.3, manter um pacote compartilhado vira fonte constante de atrito de build, peer dependencies e acoplamento de design system (Praxis Obsidian/Dourado/Roxo vs identidade própria do Jota Fit).
6. **Interface integrada por API (resumo leve):** excelente quando o objetivo for **sinal operacional** dentro da Praxis (ex.: marcar automaticamente o hábito "Treino feito" ou mostrar 1 indicador discreto de treino/calorias sem recriar telas de treino ou dieta). Requer apenas um endpoint mínimo read-only autenticado (ex.: Cloud Function ou endpoint futuro) quando houver necessidade real de uso.
7. **Login único (SSO):** faz muito sentido no médio prazo **depois** que a Praxis concluir a migração da camada de autenticação para Firebase Auth (usando a mesma fundação de identidade, mas mantendo bancos/projetos e permissões separados). Evita que o usuário faça login duas vezes sem acoplar código ou UI.
8. **Link profundo (deep link) com contexto de retorno:** é a alternativa mais limpa, rápida, segura e honesta hoje. Preserva 100% do PWA do Jota Fit (offline de 1.444 exercícios, scanner de câmera, auth first-party no Safari iOS, CSP `frame-ancestors 'none'`, deploy e monetização independentes).

---

## 4. Veredito Arquitetural Recomendado

**Decisão clara e honesta: NÃO embutir o Jota Fit dentro da Praxis (nem por iframe, nem por microfrontend, nem por rewrites de rota).**

A arquitetura recomendada combina três fases graduais preservando **100% da independência do Jota Fit**:

1. **Agora (Curto Prazo, manter e refinar Alternativa 8):**
   - Manter o **link profundo externo** (`JOTA_FIT_URL`) no menu e nos redirecionamentos legados (`/treinos`, `/nutricao`, `/jota-fit/*`), opcionalmente adicionando deep links diretos para fluxos frequentes (ex.: abrir direto na sessão de treino ou no diário alimentar) e um retorno discreto para a Praxis.
   - Zero risco em Safari iOS, zero regressão de CSP/câmera/Workbox e zero custo de manutenção cruzada.
2. **Quando houver demanda real de sinal no Hoje (Opcional, Alternativa 6 minimalista):**
   - Expor apenas um contrato de leitura resumida (ex.: `trained_today`, `workout_label`, `kcal_logged`) via API autenticada, **sem nunca recriar telas de treino, ficha ou dieta dentro da Praxis**.
3. **Após a migração de auth da Praxis para Firebase (Médio Prazo, Alternativa 7 + 8):**
   - Adotar **SSO / identidade unificada** para reduzir atrito de entrada entre os dois produtos do ecossistema, mantendo repositórios, deploys, CSPs, bancos de dados, PWAs e modelos comerciais completamente independentes.
