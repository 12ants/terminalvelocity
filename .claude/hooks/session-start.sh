#!/bin/bash
# Claude Code SessionStart hook: brings a cloud session's checkout up to the same state
# scripts/bootstrap.sh gives a developer. Local sessions are left alone; run the script
# yourself there.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}"
exec scripts/bootstrap.sh --agent
