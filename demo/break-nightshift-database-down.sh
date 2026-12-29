#!/usr/bin/env bash
# Night Shift: switches the database off. Tickets are kept on disk.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift scale deployment/database --replicas=0
broken "Night Shift database, switched off" "the seat map stops loading" http://127.0.0.1:8089
