# Checklist de operação da Praxis

Conferido em 06/12/2026 na base `275f043`. João usa esta lista para acompanhar a rotina e conferir se consegue recuperar os dados do app. [Guia de operação](COMO-RODAR.md)

## Conferência automática

O comando `npm run prepush:check` roda o lint, a checagem da documentação e o build. Na VPS, `npm run checklist:10` consulta o ambiente de operação. O comando `npm run smoke:prod` verifica o host configurado. Com as credenciais de teste, também exercita a sessão. [Scripts do projeto](../package.json) · [Verificações do smoke](../scripts/smoke-praxis-prod.sh)

## No dia

- [ ] Abrir **Hoje** e conferir se o bloco **Agora** faz sentido.
- [ ] Marcar os hábitos essenciais ou registrar os que ficaram para outro dia.
- [ ] Rever **O que estou evitando?** e registrar a decisão.
- [ ] Fazer uma captura por voz ou criar e concluir uma tarefa.

## Na semana

- [ ] Abrir **Revisar**, consultar os números da semana e salvar a reflexão.
- [ ] Conferir o resultado do smoke no alias `dopraxis.vercel.app`.
- [ ] Abrir **Configurações**, conferir **Backup verificado** e a data da cópia. Em caso de falha, conferir a última cópia bem-sucedida. O cron previsto é diário às 03h15. [Painel de backup](../src/components/settings/BackupCard.jsx) · [Rotina de cópia](../scripts/install-praxis-backup-cron.sh)

## Operação na VPS

| Item | Comando ou referência |
| --- | --- |
| Backup manual | `npm run backup:local` |
| Ensaio de restauração | [Conferir o gzip e as contagens](COMO-RODAR.md#backup-e-restauração-na-cópia) |
| Saúde da API | O cron chama `scripts/praxis-health-watchdog.sh` a cada cinco minutos. [Instalador](../scripts/install-praxis-health-cron.sh) |
| Publicação de API e front | [Guia de operação](COMO-RODAR.md#publicação-alias-e-smoke) |
| Conferência do alias após publicar | [Alias de publicação](PRAXIS-DEPLOY-ALIASES.md) |

## Critérios do checklist 10/10

| Critério | Onda de origem |
| --- | --- |
| Login, sessão e resposta 401 para o acesso anônimo à API privada | 1 |
| Bloco Agora com tarefas e hábitos do dia | 8 a 12 |
| Recorrência de tarefas | 14 |
| Captura por voz, fila e nova tentativa em `/capturas` | 15 |
| O que estou evitando e Praxis IA | 16 |
| Navegação no celular e PWA | 17 |
| Backup do SQLite e consulta aos metadados pela API | 18 |
| Smoke e conferência antes da publicação | 13 a 18 |

## Uso pelo João

- [ ] Registrar 14 dias de uso no celular.
- [ ] Conferir se uma captura cuja transcrição falhou pode ser retomada na fila de capturas.

A nota operacional 10/10 exige as conferências automáticas, a revisão semanal e os 14 dias de uso.
