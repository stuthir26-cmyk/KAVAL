#!/usr/bin/env bash
# Night Shift: points the tickets service at a database that does not exist.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift set env deployment/tickets DB_HOST=database-old
broken "Night Shift tickets, by a wrong database address" "seats can be held, but confirming fails" http://127.0.0.1:8089
