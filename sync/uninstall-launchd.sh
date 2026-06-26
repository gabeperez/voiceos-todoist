#!/bin/bash
# Stop and remove the Reminders -> Todoist launchd agent.
LABEL="com.voiceos.todoist-sync"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
if [ -f "$PLIST" ]; then
  launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed launchd agent: $LABEL"
else
  echo "No launchd agent installed ($LABEL)."
fi
