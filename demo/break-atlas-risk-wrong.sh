#!/usr/bin/env bash
# Atlas: gives pricing a risk-check address that does not exist.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas set env deployment/pricing RISK_URL=http://risk:8080/v9/score
broken "Atlas pricing, by a wrong setting" "no prices at all" http://127.0.0.1:8088
