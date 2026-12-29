#!/usr/bin/env bash
# Puts both shops back to their normal versions and settings. Tickets and policies are kept.
source "$(dirname "$0")/common.sh"
k -n atlas set env deployment/documents SUPPORT_NOTE- >/dev/null
k -n nightshift set env deployment/tickets SUPPORT_NOTE- >/dev/null
k apply -f deploy/atlas/database.yaml -f deploy/nightshift/database.yaml -f deploy/atlas/services.yaml -f deploy/atlas/payment.yaml -f deploy/nightshift/services.yaml | grep -v unchanged || echo "Nothing needed changing."
for ns in atlas nightshift; do
  k wait --for=condition=Available deployment --all -n "$ns" --timeout=90s >/dev/null
done
echo
echo "Both shops are back to normal. If anything changed above, wait 4 minutes before breaking that shop again."
echo "Close any open incident in Kaval first, or the next alert will join it."
