import { Graph, layout, type Point } from "@dagrejs/dagre";
import type { Service } from "./service-map";

// Keep the node set stable while scrubbing. Include alert-only decoys and a
// couple of quiet neighbors so an isolated failure has context.
export function focusServices(services: Service[]) {
  const active = services.filter((s) => s.onset || s.alerts.length);
  if (!active.length) return services;
  const ids = new Set(active.map((s) => s.id));
  const nearby = services.filter((s) => !ids.has(s.id) && (s.calls.some((c) => ids.has(c)) || active.some((a) => a.calls.includes(s.id))));
  nearby.sort((a, b) => Number(b.calls.some((c) => ids.has(c))) - Number(a.calls.some((c) => ids.has(c))));
  return active.concat(nearby.slice(0, Math.max(0, 6 - active.length)));
}

export function label(id: string) {
  const name = id
    .replace(/service$/, "")
    .replace(/^productcatalog$/, "product catalog")
    .replace(/^recommendation$/, "recommender");
  return name ? name[0].toUpperCase() + name.slice(1).replaceAll("-", " ") : id;
}

// Round the bends while retaining the routing points around intermediate nodes.
function edgePath(points: Point[]) {
  const last = points[points.length - 1];
  let d = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i],
      q = points[i + 1];
    d += ` Q${p.x},${p.y} ${(p.x + q.x) / 2},${(p.y + q.y) / 2}`;
  }
  return d + ` L${last.x},${last.y}`;
}

export function mapLayout(services: Service[], compact: boolean) {
  const g = new Graph();
  const w = compact ? 136 : 156,
    h = compact ? 56 : 64;
  g.setGraph({
    rankdir: compact ? "TB" : "LR",
    nodesep: compact || services.length > 6 ? 16 : 28,
    ranksep: compact ? 36 : 60,
    marginx: 16,
    marginy: 16,
  });
  for (const { id } of services) g.setNode(id, { width: w, height: h });
  for (const s of services) {
    for (const dep of s.calls) if (g.hasNode(dep)) g.setEdge(s.id, dep, {});
  }
  layout(g);
  const nodes = services.map((service) => {
    const { x, y } = g.node(service.id);
    return { service, x: x - w / 2, y: y - h / 2 };
  });
  const edges = g.edges().map((e) => {
    const pts = g.edge(e).points as Point[];
    const a = g.node(e.v),
      b = g.node(e.w);
    // Keep calls between adjacent ranks inside the gutter. Diagonal lines
    // from the top of a card can otherwise cross an unrelated sibling.
    if (!compact && pts.length === 3 && a.x < b.x) {
      const offset = Math.max(-20, Math.min(20, (b.y - a.y) / 6));
      const x1 = a.x + w / 2,
        x2 = b.x - w / 2,
        y1 = a.y + offset,
        y2 = b.y - offset;
      const cx = (x1 + x2) / 2 + offset * 0.4;
      const d = `M${x1},${y1} C${cx},${y1} ${cx},${y2} ${x2},${y2}`;
      return { from: e.v, to: e.w, d };
    }
    return { from: e.v, to: e.w, d: edgePath(pts) };
  });
  return { nodes, edges, w, h, width: g.graph().width as number, height: g.graph().height as number };
}
