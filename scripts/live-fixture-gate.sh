#!/usr/bin/env bash
# Run the two generated-fixture journeys against the throwaway Foundry server.
# Prints URL and the suite summary. Does not print secret values or home paths.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
S="$REPO/.claude/skills/verify-foundry-importer/scripts"
ROOT="${FOUNDRY_VERIFY_ROOT:-$HOME/foundry-verify}"

if ! command -v google-chrome >/dev/null 2>&1 && [ ! -x /usr/bin/google-chrome ]; then
  echo "google-chrome is not on PATH." >&2
  exit 1
fi
if [ -z "${CHROME_PATH:-}" ]; then
  if [ -x /usr/bin/google-chrome ]; then
    export CHROME_PATH=/usr/bin/google-chrome
  else
    export CHROME_PATH="$(command -v google-chrome)"
  fi
fi

if [ ! -d "$REPO/node_modules" ]; then
  echo "Run pnpm install and pnpm build before the live fixture gate." >&2
  exit 1
fi
if [ ! -d "$S/node_modules/playwright-core" ]; then
  npm ci --prefix "$S"
fi

cd "$REPO"
bash "$REPO/scripts/cloud-agent-install.sh" --foundry-cache
pnpm build

set +e
up="$(bash "$REPO/scripts/foundry-verify-server.sh" up)"
up_status=$?
set -e
printf '%s\n' "$up" | grep -E '^(URL|SAMPLES)' || true
if [ "$up_status" -ne 0 ]; then
  printf '%s\n' "$up" | sed -n '/^RUN=/d; /^EVIDENCE=/d; /^URL=/d; p' >&2
  exit "$up_status"
fi

url="$(printf '%s\n' "$up" | sed -n 's/^URL=//p' | head -1)"
evidence="$(printf '%s\n' "$up" | sed -n 's/^EVIDENCE=//p' | head -1)"
if [ -z "$url" ] || [ -z "$evidence" ]; then
  echo "foundry-verify-server.sh up did not print URL and EVIDENCE." >&2
  exit 1
fi

status=0
node "$S/suite.mjs" --url "$url" --evidence "$evidence" --only fixture-import,fixture-blocked || status=$?
bash "$REPO/scripts/foundry-verify-server.sh" down >/dev/null || true
echo "FIXTURE_EVIDENCE_READY"
exit "$status"
