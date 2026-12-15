# Projeto Firebase real da Praxis

Criado em 14/12/2026 pela A.N.A. com a Firebase CLI logada na conta Google do João, com autorização dele (decisões do João 2, Duet 14/12 11:45). Plano **Spark** (gratuito, faturamento desligado: `gcloud billing projects describe dopraxis` = `billingEnabled: false`). Nenhuma conta de serviço criada, Firestore de produção **não** criado.

## Configuração web (pública, não é segredo)

A chave de API web do Firebase identifica o projeto, não autoriza nada sozinha. Ela vai no env da API (`PRAXIS_FIREBASE_*`, ver `docs/ACESSO.md`), que a entrega ao navegador por `/api/auth/config`.

| Campo | Valor | Env da API |
|---|---|---|
| projectId | `dopraxis` | `PRAXIS_FIREBASE_PROJECT_ID` |
| apiKey | `AIzaSyAlIQNzhDMT2x9NZdBsY89ib6niTNcUfZc` | `PRAXIS_FIREBASE_API_KEY` |
| authDomain | `dopraxis.firebaseapp.com` | `PRAXIS_FIREBASE_AUTH_DOMAIN` |
| appId | `1:631053820499:web:cb198cf95582810a4e1ca6` | (não usado pela API) |
| messagingSenderId / projectNumber | `631053820499` | (não usado) |

App web registrado: "Praxis Web".

## Authentication (conferido pela Admin API em 14/12)

- Provedores ligados: **E-mail/senha** (com senha) e **Google**. Anônimo e telefone desligados.
- Uma conta por e-mail: sim (`allowDuplicateEmails: false`).
- Domínios autorizados: `dopraxis.firebaseapp.com`, `dopraxis.web.app`, `onepraxis.app` (desde 15/12/2026; `dopraxis.vercel.app` e `www.onepraxis.app` saíram). **Sem `localhost`** (teste local usa o Auth Emulator com projeto `demo-`).
- Tipo: Firebase Auth com Identity Platform (o provisionamento da CLI ativa esse modo). No Spark: até 50 mil usuários ativos por mês sem custo.
- Tela de consentimento do Google: nome "Praxis", e-mail de suporte = conta do João.

## O que falta (fora da CLI)

1. Console do Firebase › Authentication › Templates: conferir o modelo de verificação de e-mail (o front já pede `pt-BR` com `auth.languageCode`).
2. Google Cloud console › APIs e serviços › Tela de permissão OAuth (projeto `dopraxis`): logo, links `/termos` e `/privacidade`, domínio da página inicial. Logo pede verificação da marca, que pede domínio próprio.
3. Na promoção (A.N.A.): restringir a chave web por referenciador (desde 15/12/2026 só `https://onepraxis.app/*` e `https://dopraxis.firebaseapp.com/*`) e às APIs Identity Toolkit e Token Service; testar o login real logo em seguida.
4. Domínio próprio: **`onepraxis.app`** (decisão do João, 14/12/2026; comprado na Hostinger). Na promoção, depois do DNS no ar: incluir `onepraxis.app` nos domínios autorizados (feito; o `www` só redireciona e não precisa).
5. Tela de permissão OAuth com o domínio: página inicial `https://onepraxis.app`, política `https://onepraxis.app/privacidade`, termos `https://onepraxis.app/termos`, domínio autorizado `onepraxis.app`. Passo a passo do console: `docs/launch-foundation/PROMOCAO-1.9-ROTEIRO.md` (etapa J).

O id do projeto continua `dopraxis` (nome interno). Para o usuário ele só aparece no endereço `dopraxis.firebaseapp.com` do popup do Google, que some quando o `authDomain` passar para `onepraxis.app` (etapa K do roteiro).
