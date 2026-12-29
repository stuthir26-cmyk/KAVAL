#!/usr/bin/env bash
# Atlas: switches the database off. Quotes and policies are kept on disk.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas scale deployment/database --replicas=0
broken "Atlas database, switched off" "no prices at all" http://127.0.0.1:8088
