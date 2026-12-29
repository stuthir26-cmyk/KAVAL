#!/usr/bin/env bash
# Atlas: gives policy a document-printing address that does not exist.
source "$(dirname "$0")/common.sh"
settled atlas
k -n atlas set env deployment/policy DOCUMENTS_URL=http://documents:8080/v2/render
broken "Atlas policy, by a wrong setting" "prices work, but buying fails" http://127.0.0.1:8088
