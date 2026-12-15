# Alias de publicação da Praxis

Conferido em 06/12/2026 na base `275f043`. O alias usado pelo app e pelo smoke é `dopraxis.vercel.app`. O script prevê `onepraxis.app` (domínio escolhido pelo João em 14/12/2026, no lugar do antigo `dopraxis.app`) como domínio de marca após a configuração de DNS. [Publicação do front](../scripts/deploy-praxis-front.sh) · [Smoke](../scripts/smoke-praxis-prod.sh)

O comando `npm run deploy:prod` procura primeiro o host imutável `praxis-…-jotaai.vercel.app` na saída do próprio deploy. Se não o encontrar, consulta a listagem de deploys de produção prontos. Sem host, o script encerra com erro. Com host, tenta atribuir o alias e tolera uma falha nessa etapa.

Depois da publicação, confira na Vercel qual revisão o alias atende e rode o smoke pelo alias. Para restaurar o front anterior, atribua o mesmo alias ao host imutável da última revisão funcional e confira o resultado. [Como publicar e conferir o alias](COMO-RODAR.md#publicação-alias-e-smoke)
