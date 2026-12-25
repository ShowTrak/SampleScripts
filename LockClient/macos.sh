#!/bin/sh
set -eu

echo "Locking workstation..."
"/System/Library/CoreServices/Menu Extras/User.menu/Contents/Resources/CGSession" -suspend
