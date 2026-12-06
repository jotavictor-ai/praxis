#!/usr/bin/env bash
# Backup online do SQLite. O cron existente chama este script às 03h15.
# Principal: 7 diários, 4 domingos, 12 primeiros do mês. Outras contas em users/.
set -euo pipefail
umask 077
shopt -s nullglob
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$(dirname "$SCRIPT_DIR")"
DB="${FORJA_DB:-${PRAXIS_DB:-$API_DIR/praxis.db}}"
if [[ -z "${FORJA_DB:-}${PRAXIS_DB:-}" && ! -f "$DB" && -f "$API_DIR/forja.db" ]]; then
  DB="$API_DIR/forja.db"
fi
DB="$(realpath -m -- "$DB")"
BACKUP_DIR="${BACKUP_DIR:-$API_DIR/backups}"
USERS_DB_DIR="${PRAXIS_DATA_DIR:-$API_DIR/data}/users"
mkdir -p "$BACKUP_DIR"
# Uma execução manual e o cron podem coincidir. O diretório é a trava comum.
exec 9<"$BACKUP_DIR"
flock -x 9
WORK="$(mktemp -d "$BACKUP_DIR/.backup.XXXXXXXX")"
read -r STAMP WEEKDAY MONTHDAY <<< "$(date '+%Y%m%d_%H%M%S %u %d')"
DAILY_NAME="praxis-$STAMP.db.gz"
USER_COUNT=0
REASON="Não foi possível preparar a pasta de backup."

registrar() {
  python3 "$SCRIPT_DIR/backup_files.py" registrar "$WORK" "$BACKUP_DIR" "$DB" "$DAILY_NAME" "$USER_COUNT" "$1"
}
finalizar() {
  local status=$?
  if ((status != 0)); then
    echo "[praxis-backup] $REASON" >&2
    registrar "$REASON" || echo "[praxis-backup] Não foi possível registrar a falha." >&2
  fi
  rm -rf -- "$WORK"
  exit "$status"
}
trap finalizar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$BACKUP_DIR"/{daily,weekly,monthly} "$WORK/users" "$WORK/contagens"

# A cópia online inclui o WAL. Só publicamos o conjunto depois de reabrir cada gzip.
snapshot() {
  local source="$1" archive="$2" who="$3" counts="$4"
  REASON="Não foi possível copiar o banco $who."
  [[ -f "$source" ]] || return 1
  source="$(realpath -- "$source")"
  (cd "$WORK" && sqlite3 -readonly -bail "$source" '.timeout 5000' '.backup snapshot.db')
  gzip -c -- "$WORK/snapshot.db" > "$archive"
  rm -- "$WORK/snapshot.db"
  if ! python3 "$SCRIPT_DIR/backup_files.py" verificar "$archive" > "$counts" 2> "$WORK/erro"; then
    REASON="Falha no banco $who. $(cat "$WORK/erro")"
    return 1
  fi
}

snapshot "$DB" "$WORK/$DAILY_NAME" principal "$WORK/contagens.json"
if [[ ( -e "$USERS_DB_DIR" || -L "$USERS_DB_DIR" ) && ( ! -d "$USERS_DB_DIR" || ! -r "$USERS_DB_DIR" || ! -x "$USERS_DB_DIR" ) ]]; then
  REASON="Não foi possível ler a pasta dos bancos das contas."
  exit 1
fi
for user_db in "$USERS_DB_DIR"/*.db; do
  user_id="$(basename "$user_db" .db)"
  snapshot "$user_db" "$WORK/users/praxis-user-$user_id-$STAMP.db.gz" "de uma conta" "$WORK/contagens/$user_id.json"
  USER_COUNT=$((USER_COUNT + 1))
done

REASON="Não foi possível guardar ou rotacionar os arquivos verificados."
publicar() {
  local arquivo="$1" diarios="$2" faixas="$3" prefixo="$4" nome
  nome="$(basename "$arquivo")"
  mkdir -p -- "$diarios" "$faixas"/{weekly,monthly}
  mv -- "$arquivo" "$diarios/$nome"
  if [[ "$WEEKDAY" == 7 ]]; then
    cp -- "$diarios/$nome" "$WORK/copia.gz"
    mv -- "$WORK/copia.gz" "$faixas/weekly/$nome"
  fi
  if [[ "$MONTHDAY" == 01 ]]; then
    cp -- "$diarios/$nome" "$WORK/copia.gz"
    mv -- "$WORK/copia.gz" "$faixas/monthly/$nome"
  fi
  python3 "$SCRIPT_DIR/backup_files.py" rotacionar "$diarios" "$faixas" "$prefixo"
}
publicar "$WORK/$DAILY_NAME" "$BACKUP_DIR/daily" "$BACKUP_DIR" ""
for archive in "$WORK/users"/*.db.gz; do
  name="$(basename "$archive")"
  publicar "$archive" "$BACKUP_DIR/users" "$BACKUP_DIR/users" "${name%-$STAMP.db.gz}"
done

REASON="Não foi possível registrar o resultado do backup."
registrar ""
echo "[praxis-backup] Backup verificado. Banco principal e $USER_COUNT banco(s) de outras contas."
if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  REASON="A cópia local foi verificada, mas o envio da cópia externa falhou."
  rclone copy "$BACKUP_DIR" "$RCLONE_REMOTE" --exclude '/.backup.*/**' --quiet
fi
