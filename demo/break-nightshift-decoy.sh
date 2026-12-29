#!/usr/bin/env bash
# Night Shift: a harmless change to tickets, then the real fault in booking.
source "$(dirname "$0")/common.sh"
settled nightshift
# A harmless change first. A careless investigator would blame it.
k -n nightshift set env deployment/tickets SUPPORT_NOTE=holiday-hours
k -n nightshift rollout status deployment/tickets --timeout=60s >/dev/null
sleep 15
k -n nightshift set env deployment/booking PAYMENT_URL=http://payment:8080/v2/charge
broken "Night Shift booking. Tickets also changed, but that is a false clue" "seats can be held, but confirming fails" http://127.0.0.1:8089
