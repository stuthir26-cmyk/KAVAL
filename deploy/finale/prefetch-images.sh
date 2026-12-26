#!/usr/bin/env bash
# Download every image before the venue, and copy them into the kind cluster, so the shop
# starts with Wi-Fi off. Then restart the laptop with Wi-Fi off and run install.sh again.
set -euo pipefail
cd "$(dirname "$0")"
CLUSTER="${KAVAL_CLUSTER:-kaval}"
f="vendor/opentelemetry-demo-2.1.3.yaml"
[ -s "$f" ] || { echo "Run install.sh once first (it downloads $f)."; exit 1; }
images="$( (grep -hoE "image: *['\"]?[^'\" ]+" "$f" alertmanager.yaml | sed -E "s/image: *['\"]?//") | sort -u)"
for i in $images; do
  echo "== $i"
  docker image inspect "$i" >/dev/null 2>&1 || docker pull "$i"
  kind load docker-image "$i" --name "$CLUSTER"
done
echo "All images are in the cluster. Also keep kaval:local (built by install.sh)."
