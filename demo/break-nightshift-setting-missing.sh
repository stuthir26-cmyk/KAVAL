#!/usr/bin/env bash
# Night Shift: deletes a setting that booking needs.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift set env deployment/booking TICKETS_URL-
broken "Night Shift booking, by a missing setting" "seats can be held, but confirming fails" http://127.0.0.1:8089
