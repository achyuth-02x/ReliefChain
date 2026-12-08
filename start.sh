#!/usr/bin/env bash
# One-command start for macOS / Linux.
#   ./start.sh            setup (first run only) + start everything
#   ./start.sh --no-chain start without the local blockchain
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. On macOS: brew install node@22   (or https://nodejs.org)"; exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "⚠ python3 not found: the AI service will be skipped. On macOS: brew install python@3.12"
fi
if [ ! -d backend/node_modules ] || [ ! -d frontend/node_modules ] || [ ! -d blockchain/node_modules ]; then
  npm run setup
fi
exec node scripts/demo.mjs "$@"
