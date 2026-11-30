#!/usr/bin/env bash
# Start the OpenTelemetry Astronomy Shop Demo locally via Docker Compose for
# recording Set A fixtures or running Kaval in LiveSource mode.
# Never point this at a production environment.
set -euo pipefail

OTEL_DIR="${OTEL_DEMO_DIR:-.kaval/opentelemetry-demo}"
OTEL_REPO="https://github.com/open-telemetry/opentelemetry-demo.git"
OTEL_TAG="${OTEL_DEMO_TAG:-2.1.3}"

if ! command -v docker >/dev/null 2>&1; then
  echo "error: docker is required to run the OpenTelemetry Demo." >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "error: docker compose v2 is required." >&2
  exit 1
fi

if [ ! -d "$OTEL_DIR/.git" ]; then
  mkdir -p "$(dirname "$OTEL_DIR")"
  git clone --depth 1 --branch "$OTEL_TAG" "$OTEL_REPO" "$OTEL_DIR"
fi

echo "Starting OpenTelemetry Demo ($OTEL_TAG) in $OTEL_DIR..."
docker compose -f "$OTEL_DIR/docker-compose.yml" up -d

cat <<'EOF'

OpenTelemetry Demo started. Typical local endpoints:
  Frontend / Loadgen: http://localhost:8080
  flagd UI:           http://localhost:8080/feature
  Prometheus:         http://localhost:8080/prometheus  (or http://localhost:9090)
  Jaeger:             http://localhost:8080/jaeger/ui   (or http://localhost:16686)
  OpenSearch:         http://localhost:9200

Wait ~6 minutes for a clean baseline window, then inject a fault with:
  bash scripts/otel/inject.sh R01
EOF
