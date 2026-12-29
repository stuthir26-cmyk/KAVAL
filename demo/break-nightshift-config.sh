#!/usr/bin/env bash
# Night Shift: gives booking a payment address that does not exist.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift set env deployment/booking PAYMENT_URL=http://payment:8080/v2/charge
broken "Night Shift booking, by a wrong setting" "seats can be held, but not paid for" http://127.0.0.1:8089
