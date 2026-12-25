#!/bin/sh
set -eu

echo "Resyncing system time..."
sntp -sS time.apple.com
echo "Time resynced."
