#!/bin/bash
# VoiceOS MCP launcher for Todoist.
DIR="$(cd "$(dirname "$0")" && pwd)"

# Find node — checks nvm, Homebrew, and system paths automatically.
NODE=$(command -v node 2>/dev/null \
  || ls "$HOME/.nvm/versions/node/"*/bin/node 2>/dev/null | sort -V | tail -1 \
  || ls /opt/homebrew/opt/node*/bin/node 2>/dev/null | tail -1 \
  || ls /usr/local/bin/node 2>/dev/null \
  || echo "")
if [ -z "$NODE" ]; then
  echo "Error: node not found. Install Node.js from https://nodejs.org" >&2
  exit 1
fi
# VoiceOS spawns this with a minimal GUI PATH (no nvm/brew). Put node's bin dir
# on PATH so `#!/usr/bin/env node` shebangs in child processes resolve.
NODE_BIN_DIR="$(dirname "$NODE")"
export PATH="$NODE_BIN_DIR:$PATH"

# Load the Todoist API token. Precedence: existing env > ~/.config/todoist/token.
TOKEN_FILE="${TODOIST_TOKEN_FILE:-$HOME/.config/todoist/token}"
if [ -z "$TODOIST_API_TOKEN" ] && [ -f "$TOKEN_FILE" ]; then
  TODOIST_API_TOKEN="$(tr -d ' \t\r\n' < "$TOKEN_FILE")"
fi
export TODOIST_API_TOKEN
if [ -z "$TODOIST_API_TOKEN" ]; then
  echo "Warning: TODOIST_API_TOKEN empty. Put your token in $TOKEN_FILE (chmod 600)." >&2
fi

# Install deps on first run if needed.
if [ ! -d "$DIR/node_modules/@modelcontextprotocol" ]; then
  echo "Installing dependencies…" >&2
  (cd "$DIR" && "$NODE_BIN_DIR/npm" install --silent) >&2
fi

exec "$NODE" "$DIR/node_modules/.bin/tsx" "$DIR/mcp-server.ts"
