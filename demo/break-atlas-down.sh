#!/usr/bin/env bash
# Atlas: switches the payment service off.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas scale deployment/payment --replicas=0
broken "Atlas payment, switched off" "prices work, but paying fails" http://127.0.0.1:8088
