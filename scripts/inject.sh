#!/usr/bin/env bash
# Reproduce a scenario on YOUR OWN kind/minikube cluster running Online Boutique.
# Usage: ./scripts/inject.sh S04        ./scripts/inject.sh reset
# Never point this at a cluster you do not own.
set -euo pipefail
NS=${KAVAL_NAMESPACE:-default}
IMG=gcr.io/google-samples/microservices-demo
case "${1:-}" in
  S01) kubectl -n $NS patch deploy cartservice --type=json -p='[{"op":"add","path":"/spec/template/spec/containers/0/command","value":["/bin/false"]}]' ;;
  S02) kubectl -n $NS patch deploy currencyservice --type=json -p='[{"op":"add","path":"/spec/template/spec/containers/0/command","value":["node","-e","process.exit(1)"]}]' ;;
  S03) kubectl -n $NS scale deploy productcatalogservice --replicas=0 ;;
  S04) kubectl apply -f chaos/redis-latency.yaml ;;
  S05) kubectl apply -f chaos/payment-latency.yaml ;;
  S06) kubectl apply -f chaos/shipping-latency.yaml && kubectl -n $NS scale deploy otel-collector --replicas=0 || true ;;
  S07) kubectl -n $NS set env deploy/checkoutservice PAYMENT_SERVICE_ADDR=paymentservice-v2:50051 ;;
  S08) kubectl -n $NS set image deploy/recommendationservice server=$IMG/recommendationservice:v9.9.9 ;;
  S09) kubectl -n $NS set env deploy/adservice AD_CONTEXT_V2=true ;;
  S10) kubectl -n $NS set resources deploy/adservice --limits=memory=180Mi ;;
  S11) kubectl apply -f chaos/catalog-cpu-stress.yaml ;;
  S12) kubectl -n $NS set env deploy/cartservice REDIS_POOL_SIZE=4 ;;
  D1)  kubectl -n $NS patch deploy emailservice --type=json -p='[{"op":"add","path":"/spec/template/spec/containers/0/command","value":["python","-c","exit(1)"]}]' ;;
  D2)  kubectl apply -f chaos/currency-latency.yaml ;;
  reset)
    kubectl delete -f chaos/ --ignore-not-found
    for d in cartservice currencyservice emailservice checkoutservice recommendationservice adservice productcatalogservice; do
      kubectl -n $NS rollout undo deploy/$d >/dev/null 2>&1 || true
    done
    kubectl -n $NS scale deploy productcatalogservice --replicas=1 ;;
  *) echo "usage: $0 S01..S12|D1|D2|reset"; exit 1 ;;
esac
echo "Injected ${1}. Wait ~9 minutes, then run: npx tsx scripts/record-fixture.ts ${1}"
