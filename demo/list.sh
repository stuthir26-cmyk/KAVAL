#!/usr/bin/env bash
# Shows every fault you can start.
cd "$(dirname "$0")"
for f in break-*.sh; do printf '  ./demo/%-38s %s\n' "$f" "$(sed -n '2s/^# //p' "$f")"; done
