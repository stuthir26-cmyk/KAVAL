#!/usr/bin/env bash
# Night Shift: switches the payment service off.
source "$(dirname "$0")/common.sh"
settled nightshift
k -n nightshift scale deployment/payment --replicas=0
broken "Night Shift payment, switched off" "seats can be held, but not paid for" http://127.0.0.1:8089
