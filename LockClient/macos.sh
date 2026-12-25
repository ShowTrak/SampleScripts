#!/bin/sh
set -eu

# macOS no longer has a command that locks the screen from a script (the one
# this used, CGSession, is gone), so this turns the display off instead. That
# locks the Mac only when it asks for a password as soon as the display turns
# off: System Settings > Lock Screen > "Require password after screen saver
# begins or display is turned off" set to "Immediately". Otherwise the display
# just goes dark and any key brings it back, unlocked.

echo "Turning the display off..."
pmset displaysleepnow

# Say whether that locked this Mac, so the result never reads as "locked" on a
# Mac that is not. macOS keeps the answer in its registry as IOConsoleLocked.
# Locking takes a moment, so look for a few seconds before saying it did not.
console_locked() {
  ioreg -n Root -d1 2>/dev/null | grep -o '"IOConsoleLocked" = [A-Za-z]*' | head -n 1 || true
}

TRIES=0
STATE="$(console_locked)"
while [ "$STATE" = '"IOConsoleLocked" = No' ] && [ "$TRIES" -lt 5 ]; do
  sleep 1
  TRIES=$((TRIES + 1))
  STATE="$(console_locked)"
done

case "$STATE" in
  '"IOConsoleLocked" = Yes')
    echo "This Mac is locked."
    ;;
  '"IOConsoleLocked" = No')
    echo "The display is off, but this Mac did not lock."
    echo "It locks only if it asks for a password as soon as the display turns off: System Settings > Lock Screen > Require password after screen saver begins or display is turned off > Immediately."
    ;;
  *)
    echo "This locks the Mac only if it asks for a password as soon as the display turns off."
    ;;
esac
