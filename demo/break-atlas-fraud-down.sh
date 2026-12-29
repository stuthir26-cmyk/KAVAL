#!/usr/bin/env bash
# Atlas: switches off the fraud check, two steps away from where customers see the failure.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas scale deployment/fraud --replicas=0
broken "Atlas fraud check, switched off" "prices work, but paying fails" http://127.0.0.1:8088
