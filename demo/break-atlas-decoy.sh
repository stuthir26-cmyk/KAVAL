#!/usr/bin/env bash
# Atlas: a harmless change to documents, then the real fault in checkout.
source "$(dirname "$0")/common.sh"
settled atlas
# A harmless change first. A careless investigator would blame it.
k -n atlas set env deployment/documents SUPPORT_NOTE=holiday-hours
k -n atlas rollout status deployment/documents --timeout=60s >/dev/null
sleep 15
k -n atlas set env deployment/checkout PAYMENT_URL=http://payment:8080/v2/authorize
broken "Atlas checkout. Documents also changed, but that is a false clue" "prices work, but paying fails" http://127.0.0.1:8088
