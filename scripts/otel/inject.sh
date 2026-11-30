#!/usr/bin/env bash
# Inject reproducible faults into the local OpenTelemetry Demo (Docker Compose)
# to record Set A scenarios across >= 3 fault types (bad_config, latency,
# resource_exhaustion, crash).
#
# Usage:
#   bash scripts/otel/inject.sh R01
#   bash scripts/otel/inject.sh reset
set -euo pipefail

OTEL_DIR="${OTEL_DEMO_DIR:-.kaval/opentelemetry-demo}"
FLAG_FILE="$OTEL_DIR/src/flagd/demo.flagd.json"
COMPOSE="docker compose -f $OTEL_DIR/docker-compose.yml"

if [ ! -f "$OTEL_DIR/docker-compose.yml" ]; then
  echo "error: $OTEL_DIR/docker-compose.yml not found. Run: bash scripts/otel/up.sh" >&2
  exit 1
fi

set_flag() {
  local flag="$1"
  local variant="$2"
  node -e '
    const fs = require("fs");
    const [file, flag, variant] = process.argv.slice(1);
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!data.flags || !data.flags[flag]) {
      console.error("Unknown flagd flag:", flag);
      process.exit(1);
    }
    data.flags[flag].defaultVariant = variant;
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
  ' "$FLAG_FILE" "$flag" "$variant"
  echo "flagd: $flag -> $variant"
}

case "${1:-}" in
  # bad_config / feature-flag failures
  R01) set_flag cartFailure on ;;
  R02) set_flag paymentFailure "100%" ;;
  R03) set_flag productCatalogFailure on ;;
  R04) set_flag adFailure on ;;
  R05) set_flag emailMemoryLeak "10x" ;;
  # latency / downstream degradation
  R06) set_flag imageSlowLoad "5sec" ;;
  R07) set_flag kafkaQueueProblems "1000" ;;
  # resource_exhaustion
  R08) set_flag adHighCpu on ;;
  R09) set_flag recommendationCacheFailure on ;;
  # crash / container stop
  R10) $COMPOSE stop valkey-cart ;;
  R11) $COMPOSE stop quote ;;
  R12) $COMPOSE stop currency ;;
  reset)
    for pair in \
      "cartFailure:off" \
      "paymentFailure:off" \
      "productCatalogFailure:off" \
      "adFailure:off" \
      "emailMemoryLeak:off" \
      "imageSlowLoad:off" \
      "kafkaQueueProblems:off" \
      "adHighCpu:off" \
      "recommendationCacheFailure:off"; do
      set_flag "${pair%%:*}" "${pair##*:}" || true
    done
    $COMPOSE start valkey-cart quote currency >/dev/null 2>&1 || true
    echo "Reset all flagd faults and restarted stopped containers."
    exit 0
    ;;
  *)
    echo "usage: $0 R01..R12|reset"
    exit 1
    ;;
esac

echo "Injected ${1}. Wait ~9 minutes, then record:"
echo "  npx tsx scripts/record-fixture.ts ${1} --stack otel"
