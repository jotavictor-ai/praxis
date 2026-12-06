#!/usr/bin/env bash
# Abre o gzip em temporário e o banco atual em modo leitura.
set -euo pipefail
if [[ $# != 1 ]]; then
  echo "Uso: $0 <arquivo.db.gz>" >&2
  exit 2
fi
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_DIR="${PRAXIS_API_DIR:-$ROOT/api}"
nome="$(basename -- "$1")"
if [[ "$nome" =~ ^praxis-user-([a-zA-Z0-9_-]+)-[0-9]{8}_[0-9]{6}\.db\.gz$ ]]; then
  banco="${PRAXIS_DATA_DIR:-$API_DIR/data}/users/${BASH_REMATCH[1]}.db"
else
  banco="${FORJA_DB:-${PRAXIS_DB:-$API_DIR/praxis.db}}"
  if [[ -z "${FORJA_DB:-}${PRAXIS_DB:-}" && ! -f "$banco" && -f "$API_DIR/forja.db" ]]; then
    banco="$API_DIR/forja.db"
  fi
fi
exec python3 "$ROOT/api/scripts/backup_files.py" comparar "$1" "$banco"
