// Online Boutique (GoogleCloudPlatform/microservices-demo) call graph.
// Edge A -> B means "A calls B" (B is a dependency of A).

export const SERVICES = [
  "frontend",
  "checkoutservice",
  "cartservice",
  "redis-cart",
  "productcatalogservice",
  "currencyservice",
  "paymentservice",
  "shippingservice",
  "emailservice",
  "recommendationservice",
  "adservice",
] as const;

export const CALLS: Record<string, string[]> = {
  frontend: [
    "productcatalogservice",
    "currencyservice",
    "cartservice",
    "recommendationservice",
    "shippingservice",
    "checkoutservice",
    "adservice",
  ],
  checkoutservice: [
    "productcatalogservice",
    "currencyservice",
    "cartservice",
    "shippingservice",
    "emailservice",
    "paymentservice",
  ],
  cartservice: ["redis-cart"],
  recommendationservice: ["productcatalogservice"],
  "redis-cart": [],
  productcatalogservice: [],
  currencyservice: [],
  paymentservice: [],
  shippingservice: [],
  emailservice: [],
  adservice: [],
};

export type CallGraph = Record<string, string[]>;

export function dependenciesOf(service: string, g: CallGraph = CALLS): string[] {
  return g[service] ?? [];
}

export function callersOf(service: string, g: CallGraph = CALLS): string[] {
  return Object.keys(g).filter((s) => g[s].includes(service));
}

/** All services that transitively depend on `service`, nearest first, with hop distance. */
export function upstreamOf(service: string, g: CallGraph = CALLS): { service: string; hops: number }[] {
  const out: { service: string; hops: number }[] = [];
  const seen = new Set([service]);
  let frontier = [service];
  let hops = 0;
  while (frontier.length) {
    hops++;
    const next: string[] = [];
    for (const s of frontier) {
      for (const c of callersOf(s, g)) {
        if (!seen.has(c)) {
          seen.add(c);
          out.push({ service: c, hops });
          next.push(c);
        }
      }
    }
    frontier = next;
  }
  return out;
}

/** All transitive dependencies of `service`. */
export function downstreamOf(service: string, g: CallGraph = CALLS): string[] {
  const out = new Set<string>();
  const stack = [...dependenciesOf(service, g)];
  while (stack.length) {
    const s = stack.pop()!;
    if (out.has(s)) continue;
    out.add(s);
    stack.push(...dependenciesOf(s, g));
  }
  return [...out];
}

/** The call graph for a telemetry window: its own if recorded with one, else Online Boutique. */
export function graphOf(t: { topology?: CallGraph }): CallGraph {
  return t.topology && Object.keys(t.topology).length ? t.topology : CALLS;
}
