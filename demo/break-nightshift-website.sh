#!/usr/bin/env bash
# Night Shift: gives the website a booking address that does not exist.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift set env deployment/boxoffice BOOKING_URL=http://booking:8080/v2/confirm
broken "Night Shift website, by a wrong setting" "seats can be held, but confirming fails" http://127.0.0.1:8089
