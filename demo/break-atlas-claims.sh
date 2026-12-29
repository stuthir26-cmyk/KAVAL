#!/usr/bin/env bash
# Atlas: breaks claims only. Buying keeps working.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas set env deployment/claims POLICY_URL=http://policy-old:8080
broken "Atlas claims, by a wrong setting" "nothing on the website (claims have no page yet); only claims fail" http://127.0.0.1:8088
