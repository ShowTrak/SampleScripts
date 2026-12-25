#!/bin/sh
set -eu

echo "Signing out current user session..."
osascript -e "tell application \"System Events\" to log out"
