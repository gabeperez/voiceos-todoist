#!/bin/bash
# Install the Reminders -> Todoist sync as a launchd agent (runs every 5 min).
# Generates the plist with absolute paths for THIS machine, then loads it.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="com.voiceos.todoist-sync"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

mkdir -p "$HOME/Library/LaunchAgents"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$DIR/run-sync.sh</string>
    </array>
    <key>StartInterval</key>
    <integer>300</integer>
    <key>RunAtLoad</key>
    <true/>
    <key>StandardOutPath</key>
    <string>$DIR/sync.log</string>
    <key>StandardErrorPath</key>
    <string>$DIR/sync.err.log</string>
    <key>ProcessType</key>
    <string>Background</string>
</dict>
</plist>
EOF

# Reload if already loaded.
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "Loaded launchd agent: $LABEL"
echo "  plist: $PLIST"
echo "  logs:  $DIR/sync.log  /  $DIR/sync.err.log"
echo "Runs every 5 minutes (and once now). To stop: sync/uninstall-launchd.sh"
