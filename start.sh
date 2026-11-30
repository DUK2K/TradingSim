#!/bin/bash
# Linux (or any Unix shell): ./start.sh starts TradingSim and opens it in your browser.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "TradingSim needs Node.js 22.13 or later."
  echo "Download the LTS version from https://nodejs.org/ , install it, then double-click this file again."
  read -r -p "Press Return to close."
  exit 1
fi
node scripts/launch.mjs "$@"
status=$?
if [ $status -ne 0 ]; then read -r -p "Press Return to close."; fi
exit $status
