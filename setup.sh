#!/bin/bash
# Todoist for VoiceOS — one-shot installer.
# Saves your API token, installs deps, registers the integration in VoiceOS,
# and (optionally) sets up the Apple Reminders -> Todoist sync.

DIR="$(cd "$(dirname "$0")" && pwd)"
TOKEN_DIR="$HOME/.config/todoist"
TOKEN_FILE="$TOKEN_DIR/token"
API="https://api.todoist.com/api/v1"

bold() { printf '\033[1m%s\033[0m\n' "$1"; }
ok()   { printf '\033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '\033[33m!\033[0m %s\n' "$1"; }
err()  { printf '\033[31m✗\033[0m %s\n' "$1"; }

echo
bold "Todoist for VoiceOS — setup"
echo "This will add voice control of Todoist to VoiceOS, plus an optional"
echo "one-way Apple Reminders → Todoist sync."
echo

# ---- 1. node ----------------------------------------------------------------
NODE=$(command -v node 2>/dev/null \
  || ls "$HOME/.nvm/versions/node/"*/bin/node 2>/dev/null | sort -V | tail -1 \
  || ls /opt/homebrew/opt/node*/bin/node 2>/dev/null | tail -1 \
  || echo "")
if [ -z "$NODE" ]; then
  err "Node.js not found. Install it from https://nodejs.org and re-run setup.sh"
  exit 1
fi
export PATH="$(dirname "$NODE"):$PATH"
ok "Found Node.js: $("$NODE" --version)"

# ---- 2. API token -----------------------------------------------------------
validate_token() {
  # $1 = token; returns 0 if the API accepts it.
  code=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $1" "$API/projects?limit=1")
  [ "$code" = "200" ]
}

need_token=1
if [ -s "$TOKEN_FILE" ]; then
  existing=$(tr -d ' \t\r\n' < "$TOKEN_FILE")
  if validate_token "$existing"; then
    ok "A valid Todoist token is already saved."
    printf "  Replace it? [y/N] "
    read -r ans
    case "$ans" in [Yy]*) need_token=1 ;; *) need_token=0 ;; esac
  fi
fi

if [ "$need_token" = "1" ]; then
  echo
  bold "Get your Todoist API token"
  echo "  1. Open: https://app.todoist.com/app/settings/integrations/developer"
  echo "     (Todoist → Settings → Integrations → Developer)"
  echo "  2. Copy the 'API token' value."
  echo
  while :; do
    printf "Paste your Todoist API token: "
    read -r token
    token=$(printf '%s' "$token" | tr -d ' \t\r\n')
    if [ -z "$token" ]; then warn "Empty — try again."; continue; fi
    printf "Validating… "
    if validate_token "$token"; then
      echo "ok"
      mkdir -p "$TOKEN_DIR"
      printf '%s' "$token" > "$TOKEN_FILE"
      chmod 600 "$TOKEN_FILE"
      ok "Token saved to $TOKEN_FILE (chmod 600)."
      break
    else
      err "Todoist rejected that token. Check you copied the whole value and try again."
    fi
  done
fi

# ---- 3. dependencies --------------------------------------------------------
echo
printf "Installing dependencies… "
(cd "$DIR" && "$(dirname "$NODE")/npm" install --silent) && echo "done" || { err "npm install failed"; exit 1; }
ok "Dependencies installed."

# ---- 4. register in VoiceOS -------------------------------------------------
echo
chmod +x "$DIR/start.sh" "$DIR/sync/run-sync.sh" "$DIR/sync/install-launchd.sh" "$DIR/sync/uninstall-launchd.sh" 2>/dev/null
if "$NODE" "$DIR/register-voiceos.mjs" "$DIR/start.sh"; then
  ok "Registered with VoiceOS."
else
  warn "Could not auto-register. Add it manually in VoiceOS:"
  echo "    Settings → Integrations → Custom Integrations → Add"
  echo "    Transport: stdio   Command: $DIR/start.sh"
fi

# ---- 5. optional Reminders sync ---------------------------------------------
echo
bold "Optional: Apple Reminders → Todoist sync"
echo "Mirrors incomplete reminders into Todoist on a 5-minute timer (one-way)."
printf "Set this up now? [y/N] "
read -r ans
case "$ans" in
  [Yy]*)
    echo
    echo "Previewing what would sync (no changes yet)…"
    (cd "$DIR" && DRY_RUN=true "$NODE" sync/sync-reminders-to-todoist.mjs) || \
      warn "Could not read Reminders (you may need to approve the Automation prompt)."
    echo
    printf "Proceed: do the first real sync now and enable the 5-min timer? [y/N] "
    read -r ans2
    case "$ans2" in
      [Yy]*)
        (cd "$DIR" && "$NODE" sync/sync-reminders-to-todoist.mjs) && ok "First sync complete."
        "$DIR/sync/install-launchd.sh" && ok "Auto-sync enabled."
        ;;
      *) echo "Skipped. Enable later with: sync/install-launchd.sh" ;;
    esac
    ;;
  *) echo "Skipped. You can set it up later with: sync/install-launchd.sh" ;;
esac

# ---- done -------------------------------------------------------------------
echo
bold "All set."
echo "• Restart VoiceOS (or toggle the Todoist integration) to load it."
echo "• Try: \"add "buy milk" to Todoist tomorrow at 9am\""
echo "• Uninstall anytime: ./uninstall.sh"
echo
