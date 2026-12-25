#!/bin/sh
set -eu

HOST_NAME="$(scutil --get LocalHostName 2>/dev/null || hostname)"
OUT="/tmp/systeminfo_${HOST_NAME}.txt"

echo "Collecting system information to $OUT ..."
{
  echo "Hostname: $HOST_NAME"
  # macOS's date has no -Is (it fails, and the line came out empty). This
  # prints the same thing, 2026-12-25T19:01:32+00:00, on every macOS.
  echo "Date: $(date "+%Y-%m-%dT%H:%M:%S%z" | sed 's/\(..\)$/:\1/')"
  sw_vers
  echo
  uname -a
  echo
  system_profiler SPHardwareDataType SPSoftwareDataType
  echo
  df -h
} > "$OUT"

echo "System information saved to $OUT"
