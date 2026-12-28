import assert from "node:assert/strict";
import { SYNTHETIC_SCENARIOS } from "../src/fixtures";
import { serviceMap } from "../src/lib/service-map";
import { focusServices, mapLayout } from "../src/lib/map-layout";
import { lanesOf } from "../src/lib/lanes";
import { readReplayPosition, replayLink, type ReplayPosition } from "../src/lib/replay-link";

for (const s of SYNTHETIC_SCENARIOS) {
  const t = s.telemetry;
  const d = serviceMap(t);
  assert.deepEqual(
    d.services.map((x) => x.id),
    t.services,
  );
  assert.equal(d.services.flatMap((x) => x.alerts).length, t.alerts.length);
  const focus = focusServices(d.services);
  for (const lane of lanesOf(t).lanes) {
    const node = d.services.find((x) => x.id === lane.service)!;
    assert.equal(node.onset?.index ?? null, lane.onset);
    if (node.alerts.length || node.onset) assert.ok(focus.includes(node));
  }
  for (const group of [d.services, focus]) {
    for (const compact of [true, false]) {
      const g = mapLayout(group, compact);
      assert.equal(g.nodes.length, group.length);
      for (const [index, n] of g.nodes.entries()) {
        assert.ok(n.x >= 0 && n.y >= 0 && n.x + g.w <= g.width && n.y + g.h <= g.height);
        for (const other of g.nodes.slice(index + 1)) {
          assert.ok(Math.abs(n.x - other.x) >= g.w || Math.abs(n.y - other.y) >= g.h, "Nodes overlap");
        }
      }
      for (const e of g.edges) {
        assert.ok(group.find((n) => n.id === e.from)?.calls.includes(e.to));
        assert.ok(!/NaN|undefined/.test(e.d));
      }
    }
  }
}
const sample = SYNTHETIC_SCENARIOS.find((s) => s.id === "S04")!.telemetry;
const d = serviceMap(sample);
const at = (id: string) => d.services.find((s) => s.id === id)!.onset!.index;
assert.equal(at("redis-cart"), 36);
assert.equal(at("cartservice"), 37);
assert.equal(at("checkoutservice"), 38);
assert.equal(d.step, 15);
assert.ok(!("truth" in d) && !("logs" in d) && !("changes" in d));
const decoy = serviceMap(SYNTHETIC_SCENARIOS.find((s) => s.id === "D1")!.telemetry);
const noise = decoy.services.find((s) => s.id === "recommendationservice")!;
assert.equal(noise.alerts.length, 33);
assert.equal(noise.onset, null);

// A custom deployment can have missing samples and partial, cyclic topology.
const alt = serviceMap({ ...sample, services: ["a", "b"], topology: { a: ["b", "b", "c"], b: ["a"] }, metrics: {}, alerts: [] });
assert.deepEqual(alt.services[0].calls, ["b"]);
assert.deepEqual(alt.services[0].latency, []);
assert.equal(mapLayout(alt.services, false).edges.length, 2);
console.log("PASS  Service map topology, timing, decoys and layouts on all replay fixtures");
for (const view of ["path", "all", "lanes"] as const) {
  for (const sample of [0, 36, 59]) {
    const saved: ReplayPosition = { id: "S04", sample, service: "redis-cart", view };
    const link = new URL(replayLink("https://example.test", "S04", saved));
    assert.deepEqual(readReplayPosition(link.searchParams), saved);
    assert.equal(replayLink(link.origin, "S03", saved), "https://example.test/workspace?incident=S03");
  }
}
for (const sample of ["", "-1", "1.5", "123456789", "NaN"]) {
  assert.equal(readReplayPosition(new URLSearchParams({ incident: "S04", sample, service: "redis-cart" })), null);
}
console.log("PASS  Replay links retain the selected service, sample and view and reject invalid samples");
