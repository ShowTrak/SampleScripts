#!/bin/sh
set -eu

# Locks the screen, then checks that the Mac really is locked, so the result
# never reads as "locked" on a Mac that is not. The script fails when the Mac
# did not lock, and also when macOS does not say either way.
#
# 1. The lock behind "Lock Screen" in the Apple menu. It locks at once and
#    needs no setting. Apple does not document it, so a later macOS may be
#    without it.
# 2. If the Mac is not locked after that, the display is turned off. That
#    locks a Mac only when it asks for a password as soon as the display turns
#    off: System Settings > Lock Screen > "Require password after screen saver
#    begins or display is turned off" set to "Immediately".

# What macOS says about the login session: Yes (locked), No, or nothing.
console_locked() {
  ioreg -n Root -d1 2>/dev/null | sed -n 's/.*"IOConsoleLocked" = \([A-Za-z]*\).*/\1/p' | head -n 1
}

# Looks now and then once a second, up to $1 more times, until the Mac is
# locked: locking takes a moment. Leaves the last answer in STATE.
wait_for_lock() {
  LOOKS_LEFT="$1"
  STATE="$(console_locked)"
  while [ "$STATE" = "No" ] && [ "$LOOKS_LEFT" -gt 0 ]; do
    sleep 1
    LOOKS_LEFT=$((LOOKS_LEFT - 1))
    STATE="$(console_locked)"
  done
}

echo "Locking the screen..."
osascript -l JavaScript -e 'ObjC.import("Foundation"); $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/login.framework").load; ObjC.bindFunction("SACLockScreenImmediate", ["int", []]); $.SACLockScreenImmediate()' >/dev/null 2>&1 || true
wait_for_lock 2

if [ "$STATE" != "Yes" ]; then
  if [ "$STATE" = "No" ]; then
    echo "That did not lock this Mac. Turning the display off instead..."
  else
    echo "macOS does not say whether that locked this Mac. Turning the display off as well..."
  fi
  pmset displaysleepnow || echo "The display could not be turned off." >&2
  wait_for_lock 4
fi

case "$STATE" in
  Yes)
    echo "This Mac is locked."
    ;;
  No)
    echo "This Mac did not lock. The lock command did not work here, and turning the display off locks a Mac only if it asks for a password as soon as the display turns off: System Settings > Lock Screen > Require password after screen saver begins or display is turned off > Immediately." >&2
    exit 1
    ;;
  *)
    echo "Could not confirm that this Mac is locked: macOS did not say whether the screen is locked." >&2
    exit 1
    ;;
esac
