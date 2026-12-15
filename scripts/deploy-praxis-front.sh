#!/usr/bin/env bash
# Build + Vercel prod + aliases canônicos Praxis.
set -euo pipefail
# Prefer root Vercel auth when present (hermes home auth drifts/expires often).
if [[ -f /root/.local/share/com.vercel.cli/auth.json ]]; then
  export HOME=/root
elif [[ -z "${HOME:-}" ]]; then
  export HOME=/root/.hermes/home
fi
cd "$(dirname "$0")/.."
npm run prepush:check
# A URL do deploy sai da própria saída do `vercel --prod` (o `vercel ls` já abortou com
# código 134 duas vezes depois de um deploy pronto, deixando o alias no deploy anterior).
OUT=$(vercel --prod --yes | tee /dev/stderr)
DEP=$(grep -oE 'praxis-[a-z0-9]+-jotaai\.vercel\.app' <<<"$OUT" | tail -1 || true)
[[ -n "$DEP" ]] || DEP=$(vercel ls --yes 2>&1 | awk '/● Ready.*Production/ {print $3; exit}')
[[ -n "$DEP" ]] || { echo "FAIL: não achei deploy Production" >&2; exit 1; }
# Endereço único da Praxis desde 15/12/2026 (domínio do projeto; o --prod já costuma apontar,
# o alias explícito garante). Nenhum *.vercel.app recebe alias manual.
vercel alias set "$DEP" onepraxis.app || true
echo "OK: alias → $DEP"
echo "Prod: https://onepraxis.app"
