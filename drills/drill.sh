#!/usr/bin/env bash
# Kaval finale drills. These live outside Kaval on purpose: Kaval never sees this file,
# so nobody can say it knew the answer. Each drill is an ordinary bad change.
#
#   drills/drill.sh L1|L2|L3|L4|L5     break the shop
#   drills/drill.sh decoy              release a broken email version (harmless; old copy keeps running)
#   drills/drill.sh reset L1|...|decoy|all
#
# Tune L3 and L4 with CART_MEM and CATALOG_CPU until the fault is clear but the service still starts.
set -euo pipefail
NS="${KAVAL_SHOP_NAMESPACE:-otel-demo}"
CART_MEM="${CART_MEM:-70Mi}"       # stock: 160Mi
CATALOG_CPU="${CATALOG_CPU:-15m}"  # stock: no CPU limit
k() { kubectl -n "$NS" "$@"; }

flag() { # flag <defaultVariant> for paymentFailure in flagd's file, then reload flagd
  k get configmap flagd-config -o json \
    | node -e '
      let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
        const cm = JSON.parse(s); const f = JSON.parse(cm.data["demo.flagd.json"]);
        f.flags.paymentFailure.defaultVariant = process.argv[1];
        cm.data["demo.flagd.json"] = JSON.stringify(f, null, 2);
        delete cm.metadata.resourceVersion; delete cm.metadata.managedFields;
        process.stdout.write(JSON.stringify(cm));
      });' "$1" \
    | k apply -f - >/dev/null
  k rollout restart deployment/flagd >/dev/null
}

case "${1:-}" in
  L1) k set env deployment/checkout PAYMENT_ADDR=payment-v2:8080 ;;            # wrong address for payment
  L2) k scale deployment/payment --replicas=0 ;;                               # payment switched off
  L3) k set resources deployment/cart --limits=memory="$CART_MEM" ;;          # cart memory limit cut
  L4) k set resources deployment/product-catalog --limits=cpu="$CATALOG_CPU" ;; # catalog CPU limit cut
  L5) flag "100%" ;;                                                           # shop's built-in payment failure (code fault)
  decoy) k set image deployment/email email=ghcr.io/open-telemetry/demo:2.0.2-email-does-not-exist ;;
  reset)
    case "${2:-all}" in
      L1) k set env deployment/checkout PAYMENT_ADDR=payment:8080 ;;
      L2) k scale deployment/payment --replicas=1 ;;
      L3) k set resources deployment/cart --limits=memory=160Mi ;;
      L4) k patch deployment/product-catalog --type=json -p '[{"op":"remove","path":"/spec/template/spec/containers/0/resources/limits/cpu"}]' 2>/dev/null || true ;;
      L5) flag "off" ;;
      decoy) k set image deployment/email email=ghcr.io/open-telemetry/demo:2.0.2-email ;;
      all) for d in L1 L2 L3 L4 L5 decoy; do "$0" reset "$d" >/dev/null 2>&1 || true; done; echo "Shop reset." ;;
      *) echo "unknown drill $2"; exit 1 ;;
    esac ;;
  *) echo "usage: $0 L1|L2|L3|L4|L5|decoy|reset <drill|all>"; exit 1 ;;
esac
