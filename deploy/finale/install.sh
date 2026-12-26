#!/usr/bin/env bash
# Kaval finale: one repeatable install of the shop (OpenTelemetry Demo, pinned), its
# monitoring with three alerts, and Kaval inside the cluster.
#
#   ./deploy/finale/install.sh            full install (kind cluster "kaval")
#   ./deploy/finale/install.sh secrets    only (re)write the secrets and restart Kaval
#   ./deploy/finale/install.sh kaval      only rebuild and redeploy Kaval
#
# Needs: docker, kind, kubectl, openssl. Give Docker 11-12 GB of memory.
# Runs on Linux, macOS, or Windows through WSL 2.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd ../.. && pwd)"

DEMO_VERSION="2.1.3"
DEMO_SHA256="a1cef96cf30f65e9a91f3e434db1e668526df1d214b115ea90fc13854ec9df0c"
DEMO_URL="https://raw.githubusercontent.com/open-telemetry/opentelemetry-demo/${DEMO_VERSION}/kubernetes/opentelemetry-demo.yaml"
CLUSTER="${KAVAL_CLUSTER:-kaval}"
NS=otel-demo
SHOP="accounting ad cart checkout currency email fraud-detection frontend frontend-proxy image-provider kafka payment product-catalog quote recommendation shipping"

say() { printf '\n== %s\n' "$*"; }
need() { command -v "$1" >/dev/null || { echo "Missing $1. Install it first."; exit 1; }; }

cluster() {
  need kind
  if ! kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then
    say "Creating kind cluster $CLUSTER"
    kind create cluster --name "$CLUSTER" --wait 120s
  fi
  kubectl config use-context "kind-$CLUSTER" >/dev/null
}

manifest() {
  mkdir -p vendor
  local f="vendor/opentelemetry-demo-${DEMO_VERSION}.yaml"
  if [ ! -s "$f" ]; then
    say "Downloading OTel Demo ${DEMO_VERSION} manifest"
    curl -fsSL "$DEMO_URL" -o "$f"
  fi
  echo "${DEMO_SHA256}  $f" | sha256sum -c - >/dev/null || { echo "Manifest checksum mismatch: $f"; exit 1; }
  echo "$f"
}

secrets() {
  # deploy/finale/.secrets.env and access-codes.txt are git-ignored. Never commit them.
  if [ ! -f .secrets.env ]; then
    {
      echo "KAVAL_SECRET=$(openssl rand -hex 32)"
      echo "KAVAL_WEBHOOK_TOKEN=$(openssl rand -hex 24)"
      echo "GEMINI_API_KEY=${GEMINI_API_KEY:-}"
    } > .secrets.env
    echo "Wrote deploy/finale/.secrets.env. Put your Gemini key in it, then run: $0 secrets"
  fi
  if [ ! -f access-codes.txt ]; then
    {
      echo "# name role code   (role is approver or viewer; one person per line)"
      echo "Approver approver $(openssl rand -hex 4)"
      echo "Judge viewer $(openssl rand -hex 4)"
    } > access-codes.txt
    echo "Wrote deploy/finale/access-codes.txt with sample codes. Edit names and codes as you like."
  fi
  # shellcheck disable=SC1091
  set -a; . ./.secrets.env; set +a
  local codes
  codes="$(grep -v '^\s*#' access-codes.txt | awk 'NF>=3 {printf "%s%s:%s:%s", sep, $1, $2, $3; sep=","}')"
  kubectl create namespace kaval --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  kubectl -n "$NS" create secret generic kaval-webhook --from-literal=token="$KAVAL_WEBHOOK_TOKEN" --dry-run=client -o yaml | kubectl apply -f -
  kubectl -n kaval create secret generic kaval-secrets \
    --from-literal=KAVAL_SECRET="$KAVAL_SECRET" \
    --from-literal=KAVAL_WEBHOOK_TOKEN="$KAVAL_WEBHOOK_TOKEN" \
    --from-literal=KAVAL_ACCESS_CODES="$codes" \
    --from-literal=GEMINI_API_KEY="${GEMINI_API_KEY:-}" \
    --dry-run=client -o yaml | kubectl apply -f -
}

shop() {
  local f; f="$(manifest | tail -1)"
  say "Installing the shop and its monitoring"
  kubectl apply -f "$f"
  kubectl apply -f collector-config.yaml -f prometheus-config.yaml -f alertmanager.yaml

  say "Trimming: no simulated browsers, 20 shoppers"
  kubectl -n "$NS" set env deployment/load-generator LOCUST_USERS=20 LOCUST_SPAWN_RATE=5 LOCUST_BROWSER_TRAFFIC_ENABLED=false

  say "Metrics every 15 seconds (was 60)"
  for d in $SHOP; do
    kubectl -n "$NS" set env "deployment/$d" OTEL_METRIC_EXPORT_INTERVAL=15000 >/dev/null
  done
  kubectl -n "$NS" rollout restart deployment/otel-collector deployment/prometheus
}

kaval() {
  need docker
  say "Building Kaval"
  docker build -f "$ROOT/deploy/finale/Dockerfile" -t kaval:local "$ROOT"
  if kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then kind load docker-image kaval:local --name "$CLUSTER"; fi
  kubectl apply -f kaval.yaml
  kubectl -n kaval rollout restart deployment/kaval
}

wait_ready() {
  say "Waiting for everything to start (first time: several minutes)"
  kubectl -n "$NS" rollout status deployment --timeout=600s
  kubectl -n kaval rollout status deployment/kaval --timeout=300s
}

case "${1:-all}" in
  secrets) secrets; kubectl -n kaval rollout restart deployment/kaval 2>/dev/null || true ;;
  kaval) kaval; wait_ready ;;
  all)
    need kubectl; need openssl; need curl
    cluster
    shop
    secrets
    kaval
    wait_ready
    say "Done. Next: ./deploy/finale/expose.sh, then open http://localhost:8080 (shop) and http://localhost:3000 (Kaval)."
    say "Quiet-shop check: place one order, then wait 15 minutes with no alert firing (Kaval's Live view shows it)."
    ;;
  *) echo "usage: $0 [all|secrets|kaval]"; exit 1 ;;
esac
