// Kaval's own check of a patched pricing file, written by people, not by Gemini.
// It compares the patch with the broken release for every plan and many trips.
import { BASE } from "./original.mjs";
import * as before from "./broken.mjs";
import * as after from "./pricing.mjs";

const problems = [];
if (JSON.stringify(after.BASE) !== JSON.stringify(BASE)) problems.push("The patch changed the base prices.");
for (const plan of Object.keys(BASE)) {
  for (const factor of [1, 1.05, 1.17, 1.4, 2]) {
    const name = `priceFor("${plan}", ${factor})`;
    let old;
    try {
      old = before.priceFor(plan, factor);
    } catch {
      old = null; // this is what the patch must repair
    }
    let now;
    try {
      now = after.priceFor(plan, factor);
    } catch (e) {
      problems.push(`${name} still crashes: ${e.message}`);
      continue;
    }
    const full = Math.round(BASE[plan] * factor);
    if (!Number.isInteger(now) || now <= 0) problems.push(`${name} returned ${now}, not a whole price.`);
    else if (now > full) problems.push(`${name} returned ${now}, more than the full price ${full}.`);
    else if (Number.isInteger(old) && old !== now) problems.push(`${name} changed from ${old} to ${now}, but it already worked.`);
  }
}
for (const p of problems) console.log(p);
process.exit(problems.length ? 1 : 0);
