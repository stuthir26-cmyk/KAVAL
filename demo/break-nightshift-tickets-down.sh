#!/usr/bin/env bash
# Night Shift: switches the tickets service off.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift scale deployment/tickets --replicas=0
broken "Night Shift tickets, switched off" "seats can be held, but confirming fails" http://127.0.0.1:8089
