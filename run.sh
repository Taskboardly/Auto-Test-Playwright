#!/usr/bin/env bash
# Menu chạy E2E test 1 lệnh (Linux / macOS). Windows dùng run.bat hoặc run.ps1.
#   ./run.sh                → mở menu
#   ./run.sh --help         → xem cờ chạy không menu (--project, --case, --yes ...)
set -e

# Luôn chạy từ thư mục chứa file này (dù gọi từ đâu).
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "[LỖI] Chưa cài Node.js (cần bản >= 20). Tải tại https://nodejs.org rồi chạy lại." >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "${NODE_MAJOR}" -lt 20 ]; then
  echo "[LỖI] Node.js hiện tại là $(node -v), cần bản >= 20." >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[LỖI] Chưa cài thư viện. Chạy: npm install && npm run install:browsers" >&2
  exit 1
fi

exec npx tsx core/cli/run.ts "$@"
