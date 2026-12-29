// Generated synthetic fixtures (Set B) + real recorded fixtures (Set A).
import type { Scenario } from "@/lib/types";
import S01 from "./S01.json";
import S03 from "./S03.json";
import S04 from "./S04.json";
import S07 from "./S07.json";
import S08 from "./S08.json";
import S10 from "./S10.json";
import D1 from "./D1.json";
import { RECORDED_SCENARIOS } from "./recorded";

export const SYNTHETIC_SCENARIOS: Scenario[] = [
  S01,
  S03,
  S04,
  S07,
  S08,
  S10,
  D1,
] as unknown as Scenario[];

export { RECORDED_SCENARIOS };

export const SCENARIOS: Scenario[] = [...RECORDED_SCENARIOS, ...SYNTHETIC_SCENARIOS];

export function isRecordedScenario(s: Pick<Scenario, "provenance" | "telemetry">): boolean {
  const src = s.telemetry?.source ?? "";
  return src.startsWith("recorded") || /^recorded\b/i.test(s.provenance ?? "");
}
