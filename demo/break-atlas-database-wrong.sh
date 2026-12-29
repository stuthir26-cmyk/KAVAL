#!/usr/bin/env bash
# Atlas: points the policy service at a database that does not exist.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas set env deployment/policy DB_HOST=database-old
broken "Atlas policy, by a wrong database address" "prices work, but buying fails" http://127.0.0.1:8088
