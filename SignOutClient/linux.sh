#!/bin/sh
set -eu

echo "Signing out current user session..."
if command -v loginctl >/dev/null 2>&1; then
  loginctl terminate-user "$USER"
else
  echo "loginctl not found; cannot sign out automatically."
  exit 1
fi
