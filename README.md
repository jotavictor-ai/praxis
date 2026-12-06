# Praxis

João usa a Praxis para organizar o dia, acompanhar hábitos, tarefas, foco e finanças e revisar a semana ou o mês. Os agentes da casa trabalham com ele em Negócios, na carteira do CRM e no quadro de Conteúdo. O navegador abre o front React na Vercel. A API Express guarda os dados de cada conta em SQLite na VPS. [Histórico das entregas de 06/12/2026](docs/ONDE-ESTAMOS.md)

## Abrir uma cópia local

Na raiz, com Node 22 e as dependências da raiz e de `api/` disponíveis, escolha uma senha descartável para entrar na cópia. Abra `http://127.0.0.1:5498`. Ctrl+C encerra a pilha e remove os bancos temporários. [Desenvolvimento, testes, backup e publicação](docs/COMO-RODAR.md)

```bash
export PATH=/usr/bin:$PATH
read -rs -p 'Senha local da cópia: ' PRAXIS_E2E_PASSWORD
export PRAXIS_E2E_PASSWORD PRAXIS_E2E_API_PORT=19998 PRAXIS_E2E_WEB_PORT=5498
npm run build
node scripts/e2e-local-stack.mjs
```

## Verificar a API

Com Node 22 e as dependências já disponíveis, rode os testes da API, o lint e a checagem de tipos na cópia local. Os testes do Firestore usam um emulador separado; o servidor aceita somente SQLite. [Roteiro completo](docs/COMO-RODAR.md#testes-e-build)

```bash
export PATH=/usr/bin:$PATH
(cd api && node --test)
npm run lint
npm run typecheck
```

## Guias

- Para mudar o app, consulte a [arquitetura](docs/ARQUITETURA.md), as [rotas e suas permissões](docs/ROTAS.md) e o [modelo de dados](docs/MODELO-DE-DADOS.md).
- Para operar com agentes, consulte [Negócios](docs/MISSION-CONTROL-AGENTES.md), [Conteúdo](docs/CONTEUDO-AGENTES.md) e [CRM](docs/CRM.md).
