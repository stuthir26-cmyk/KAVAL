#!/usr/bin/env bash
# Night Shift: ships a release with a real code bug. Kaval offers the undo, then Gemini writes the fix.
source "$(dirname "$0")/common.sh"
settled nightshift
npm run -s nightshift:release -- frontrow
broken "Night Shift seats, by a bad release" "every seat hold expires at once" http://127.0.0.1:8089
