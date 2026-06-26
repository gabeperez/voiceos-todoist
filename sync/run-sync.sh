#!/bin/bash
# launchd-friendly wrapper for the Reminders -> Todoist sync.
DIR="$(cd "$(dirname "$0")" && pwd)"

NODE=$(command -v node 2>/dev/null \
  || ls "$HOME/.nvm/versions/node/"*/bin/node 2>/dev/null | sort -V | tail -1 \
  || ls /opt/homebrew/opt/node*/bin/node 2>/dev/null | tail -1 \
  || ls /usr/local/bin/node 2>/dev/null \
  || echo "")
if [ -z "$NODE" ]; then
  echo "Error: node not found." >&2
  exit 1
fi
export PATH="$(dirname "$NODE"):$PATH"

# Optional overrides — uncomment / edit to taste:
# export SYNC_LISTS="Inbox,Work"      # only sync these Reminders lists
# export TODOIST_PROJECT="Inbox"      # force all into one Todoist project
# export SYNC_COMPLETIONS="false"     # don't close Todoist tasks on completion
# export SYNC_DUE="false"             # don't copy due dates

exec "$NODE" "$DIR/sync-reminders-to-todoist.mjs"
