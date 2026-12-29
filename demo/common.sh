# Shared by the scripts in this folder. Not meant to be run by itself.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
FORCE=false
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=true ;;
    *) echo "Unknown option: $arg (only --force is allowed)"; exit 1 ;;
  esac
done

k() { kubectl --context kind-atlas "$@"; }

# Kaval compares the outage with the minutes before it, so a shop that just changed is a bad start.
settled() {
  local ns=$1 newest age
  if ! newest=$(k get pods -n "$ns" --sort-by=.metadata.creationTimestamp -o jsonpath='{.items[-1:].metadata.creationTimestamp}' 2>/dev/null) || [ -z "$newest" ]; then
    echo "Cannot reach $ns on the cluster. Is Docker Desktop running?"
    exit 1
  fi
  age=$(($(date +%s) - $(date -d "$newest" +%s)))
  if [ "$age" -lt 240 ] && [ "$FORCE" = false ]; then
    echo "$ns changed $((age / 60)) min $((age % 60)) s ago. Wait $(((240 - age) / 60 + 1)) more min so Kaval knows what normal looks like."
    echo "To break it anyway: $0 --force"
    exit 1
  fi
}

broken() {
  echo
  echo "BROKEN: $1"
  echo "Customer sees: $2"
  echo "Shop:  $3"
  echo "Kaval: http://127.0.0.1:3290 on the laptop running it  (incident in about 15 s, verdict about 20 s later)"
}
