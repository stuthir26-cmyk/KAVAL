#!/usr/bin/env bash
# Opens the shop on :8080 (with /grafana and /jaeger/ui) and Kaval on :3000 on this laptop.
# For phones: run a free Cloudflare quick tunnel per port AFTER the last restart, then make
# the QR codes (the address changes every restart):
#   cloudflared tunnel --url http://localhost:3000
#   cloudflared tunnel --url http://localhost:8080
set -euo pipefail
trap 'kill 0' EXIT
kubectl -n otel-demo port-forward svc/frontend-proxy 8080:8080 &
kubectl -n kaval port-forward svc/kaval 3000:3000 &
echo "Shop: http://localhost:8080   Kaval: http://localhost:3000   (Ctrl+C to stop)"
wait
