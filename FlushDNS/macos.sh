#!/bin/sh
set -eu

echo "Flushing DNS cache..."
dscacheutil -flushcache
killall -HUP mDNSResponder
echo "DNS cache flushed successfully."
