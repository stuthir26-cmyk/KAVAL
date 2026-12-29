#!/usr/bin/env bash
# Atlas: ships a release with a real code bug. Kaval offers the undo, then Gemini writes the fix.
source "$(dirname "$0")/common.sh"
settled atlas
npm run -s atlas:release -- offer
broken "Atlas pricing, by a bad release" "no price for the Signature plan" http://127.0.0.1:8088
