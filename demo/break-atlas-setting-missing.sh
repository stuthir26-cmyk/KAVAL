#!/usr/bin/env bash
# Atlas: deletes a setting that pricing needs.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas set env deployment/pricing RISK_URL-
broken "Atlas pricing, by a missing setting" "no prices at all" http://127.0.0.1:8088
