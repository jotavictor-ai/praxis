# Alias de publicação da Praxis

Conferido em 06/12/2026 na base `275f043`. Desde 15/12/2026 a Praxis responde só em `onepraxis.app` (domínio do João, escolhido em 14/12/2026); `www.onepraxis.app` só redireciona para ele. `dopraxis.vercel.app`, `praxis-jota.vercel.app` e `dopraxis.app` saíram, e os endereços `*.vercel.app` do projeto ficam atrás da proteção de deploy da Vercel. O app, o smoke e o watchdog usam `onepraxis.app`. [Publicação do front](../scripts/deploy-praxis-front.sh) · [Smoke](../scripts/smoke-praxis-prod.sh)

O comando `npm run deploy:prod` procura primeiro o host imutável `praxis-…-jotaai.vercel.app` na saída do próprio deploy. Se não o encontrar, consulta a listagem de deploys de produção prontos. Sem host, o script encerra com erro. Com host, tenta atribuir o alias e tolera uma falha nessa etapa.

Depois da publicação, confira na Vercel qual revisão o alias atende e rode o smoke pelo alias. Para restaurar o front anterior, atribua o mesmo alias ao host imutável da última revisão funcional e confira o resultado. [Como publicar e conferir o alias](COMO-RODAR.md#publicação-alias-e-smoke)
