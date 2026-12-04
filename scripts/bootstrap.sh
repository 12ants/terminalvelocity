#!/usr/bin/env bash
# One command from a fresh checkout to a working one, for people and agents alike. Safe to
# re-run: every step is skipped when it has nothing to do.
#
#   scripts/bootstrap.sh              set up, then print `pnpm doctor`'s report
#   scripts/bootstrap.sh --agent      non-interactive and terse; used by the Claude Code
#                                     SessionStart hook (.claude/hooks/session-start.sh)
#   scripts/bootstrap.sh --no-browser skip the Playwright browser (no e2e on this machine)
#
# Steps: check Node, make sure pnpm exists, `pnpm install` when the lockfile changed since
# the last successful install, get a Chromium the e2e suite can launch, and (best effort)
# install rtk, the output-trimming CLI the repo's commands are prefixed with.
#set -euo pipefail


agent=false
browser=true
for arg in "$@"; do
  case "$arg" in
    --agent) agent=true ;;
    --no-browser) browser=false ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "bootstrap: unknown option $arg" >&2; exit 2 ;;
  esac
done

npm i -g pnpm; 
pnpm approve-builds --all; 

cd "$(dirname "$0")/.."

say() { if [ "$agent" = false ]; then echo "==> $*"; fi; }
# macOS ships shasum, not sha256sum; both take the same -c/--status check.
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

# 1. Node. The doctor uses only Node built-ins, so it can run before anything is installed.
if ! command -v node >/dev/null 2>&1; then
  echo "bootstrap: Node is not installed. Install Node 22 (https://nodejs.org or nvm) and re-run." >&2
  exit 1
fi
if ! out=$(node scripts/doctor.mjs --check node --quiet); then echo "$out" >&2; exit 1; fi

# 2. pnpm. A pnpm of another version is fine: it switches itself to packageManager's.
if ! command -v pnpm >/dev/null 2>&1; then
  pinned=$(node -p "require('./package.json').packageManager.split('@')[1]")
  say "Installing pnpm $pinned"
  if command -v corepack >/dev/null 2>&1; then
    # corepack enable writes next to node and fails without write access there; fall back
    # to npm rather than aborting the whole bootstrap.
    if ! { corepack enable && corepack prepare "pnpm@$pinned" --activate; } >/dev/null 2>&1; then
      npm install --global "pnpm@$pinned"
    fi
  else
    npm install --global "pnpm@$pinned"
  fi
fi

# 3. Dependencies, only when something that decides them changed since the last good
# install. The hash file lives in node_modules, so it goes when the packages do and git
# never sees it; it is deleted first so a failed install runs again next time.
hashes=node_modules/.bootstrap.sha256
if ! sha256 --check --status "$hashes" >/dev/null 2>&1; then
  rm -f "$hashes"
  say "Installing dependencies"
  if [ "$agent" = true ]; then
    pnpm install --frozen-lockfile --reporter=silent
  else
    pnpm install --frozen-lockfile
  fi
  sha256 package.json pnpm-lock.yaml pnpm-workspace.yaml scripts/bootstrap.sh > "$hashes"
fi

# 4. A browser for Playwright. An agent's container usually ships a Chromium of another
# revision than the one this repo's Playwright pins; the doctor then exports
# NACKA_E2E_CHROMIUM for the session instead of downloading one.
env_file=""
if [ "$agent" = true ] && [ -n "${CLAUDE_ENV_FILE:-}" ]; then env_file="$CLAUDE_ENV_FILE"; fi
if [ "$browser" = true ]; then
  if ! node scripts/doctor.mjs --check browser --quiet ${env_file:+--export-to "$env_file"} >/dev/null 2>&1; then
    say "Installing Playwright's Chromium"
    if [ "$agent" = true ]; then
      pnpm exec playwright install chromium >/dev/null 2>&1 || true
    else
      pnpm exec playwright install chromium || true
    fi
  fi
fi

# 5. rtk, which CLAUDE.md has every command prefixed with. Purely a convenience, so it is
# attempted once per fresh machine and a failure (offline, blocked host, no curl) is
# swallowed: the doctor still lists it as an advisory item. It lands in ~/.local/bin, which
# is put on PATH for the rest of an agent session through the env file.
rtk_dir="${RTK_INSTALL_DIR:-$HOME/.local/bin}"
if ! command -v rtk >/dev/null 2>&1 && [ ! -x "$rtk_dir/rtk" ] && command -v curl >/dev/null 2>&1; then
  say "Installing rtk"
  curl -fsSL --max-time 60 https://raw.githubusercontent.com/rtk-ai/rtk/master/install.sh 2>/dev/null \
    | RTK_INSTALL_DIR="$rtk_dir" sh >/dev/null 2>&1 || true
fi
if [ -x "$rtk_dir/rtk" ] && ! command -v rtk >/dev/null 2>&1; then
  export PATH="$rtk_dir:$PATH"
  if [ -n "$env_file" ]; then echo "export PATH=\"$rtk_dir:\$PATH\"" >> "$env_file"; fi
fi

# 6. Report. Advisory items (rtk, Cloudflare credentials) never fail the bootstrap.
if [ "$agent" = true ]; then
  # --export-to again: the variable the browser step exported reaches later commands in the
  # session, not this process.
  node scripts/doctor.mjs --quiet ${env_file:+--export-to "$env_file"}
else
  node scripts/doctor.mjs
  echo
  echo "Next: pnpm dev (http://127.0.0.1:7777), pnpm check before you commit, pnpm test:all before you call it done."
fi
