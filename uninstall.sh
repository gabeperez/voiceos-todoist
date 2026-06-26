#!/bin/bash
# Remove Todoist from VoiceOS: unregister the integration, stop the sync timer,
# and optionally delete the saved token + sync state.
DIR="$(cd "$(dirname "$0")" && pwd)"
TOKEN_DIR="$HOME/.config/todoist"

NODE=$(command -v node 2>/dev/null || ls "$HOME/.nvm/versions/node/"*/bin/node 2>/dev/null | sort -V | tail -1 || echo "")

echo "Removing Todoist integration from VoiceOS…"
[ -n "$NODE" ] && "$NODE" "$DIR/register-voiceos.mjs" --remove

echo "Stopping sync timer (if installed)…"
"$DIR/sync/uninstall-launchd.sh"

printf "Also delete saved token + sync state in %s? [y/N] " "$TOKEN_DIR"
read -r ans
case "$ans" in
  [Yy]*) rm -f "$TOKEN_DIR/token" "$TOKEN_DIR/sync-state.json"; echo "Deleted token and sync state." ;;
  *) echo "Kept token and sync state." ;;
esac

echo "Done. Restart VoiceOS to fully unload the integration."
