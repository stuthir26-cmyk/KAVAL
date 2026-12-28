import { minimum, normal, type Release } from "./contract";
import { simulate } from "./server/booking";
import { check } from "../shared";

// Only these reviewed expressions can ever be rendered or loaded. A model never supplies executable code.
export const guards = ["seconds >= " + minimum, "seconds > " + (minimum - 1)];
export type Edit = { seconds: number; condition: string };
export function validEdit(edit: Edit, expected: number) {
  return (
    edit?.seconds === expected &&
    guards.includes(edit.condition) &&
    Object.keys(edit).sort().join(",") === "condition,seconds"
  );
}
export function source(condition: string) {
  check(guards.includes(condition), "Unsupported validator.");
  return (
    "export function accepts(seconds) {\n  return Number.isInteger(seconds) && " +
    condition +
    " && seconds <= 900;\n}\n"
  );
}
export async function loadValidator(code: string) {
  check(
    guards.some((g) => source(g) === code),
    "Unexpected validator source.",
  );
  const mod = await import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
  );
  return mod.accepts as (seconds: number) => boolean;
}
export type Fixture = {
  original: number;
  elapsed: number;
  label: string;
  alternate: number;
};
export function runChecks(
  release: Release,
  accepts: (n: number) => boolean,
  fixture: Fixture,
) {
  const purchase = simulate(release, fixture.elapsed);
  const cases = [
    ["Same checkout delay succeeds", !!purchase.ticket],
    ["Release retains the venue label", release.label === fixture.label],
    ["Restored duration matches the baseline", release.seconds === normal],
    ["Reject original " + fixture.original + "s", !accepts(fixture.original)],
    ["Reject unseen " + fixture.alternate + "s", !accepts(fixture.alternate)],
    [
      "Accept policy boundary " + minimum + "s",
      accepts(minimum) &&
        !!simulate({ ...release, seconds: minimum }, (minimum - 1) * 1000)
          .ticket,
    ],
    ["Accept known good release", accepts(normal)],
    [
      "Refuse fractional seconds and out-of-range holds",
      !accepts(30.5) && !accepts(901) && !accepts(0),
    ],
  ] as const;
  return cases.map(([name, pass]) => ({ name, pass }));
}
