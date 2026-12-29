#!/usr/bin/env bash
# Night Shift: points the seats service at a database that does not exist.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift set env deployment/seats DB_HOST=database-old
broken "Night Shift seats, by a wrong database address" "the seat map stops loading" http://127.0.0.1:8089
