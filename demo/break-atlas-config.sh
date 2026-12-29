#!/usr/bin/env bash
# Atlas: gives checkout a payment address that does not exist.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas set env deployment/checkout PAYMENT_URL=http://payment:8080/v2/authorize
broken "Atlas checkout, by a wrong setting" "prices work, but paying fails" http://127.0.0.1:8088
