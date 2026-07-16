#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

[ -d .venv ] || python3 -m venv .venv
./.venv/bin/pip install -q "fastapi" "uvicorn[standard]" "httpx"

[ -f .env ] || { echo "CLAWBY_API_KEY=pk_xxx" > .env; echo "PORT=8800" >> .env; echo ">>> edit .env and set CLAWBY_API_KEY"; }
set -a; source .env; set +a

# The app's httpx must connect to Clawby directly (a SOCKS proxy needs socksio and
# breaks it) — strip proxy env before launching.
unset ALL_PROXY all_proxy HTTP_PROXY http_proxy HTTPS_PROXY https_proxy

echo ">>> Money is Water on http://127.0.0.1:${PORT:-8800}"
exec ./.venv/bin/uvicorn app:app --host 127.0.0.1 --port "${PORT:-8800}"
