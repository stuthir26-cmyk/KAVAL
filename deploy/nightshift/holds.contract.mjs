// Kaval's own check of a patched seat-hold file, written by people, not by Gemini.
import * as original from "./original.mjs";
import * as after from "./holds.mjs";

const MINUTE = 60000;
const problems = [];
for (const now of [0, 1000, 1798480000000]) {
  for (const row of "ABCDE") {
    for (const n of [1, 7, 12]) {
      const seat = row + n;
      const name = `holdUntil("${seat}", ${now})`;
      let length;
      try {
        length = after.holdUntil(seat, now) - now;
      } catch (e) {
        problems.push(`${name} crashes: ${e.message}`);
        continue;
      }
      const usual = original.holdUntil(seat, now) - now;
      if (!Number.isFinite(length)) problems.push(`${name} is not a time.`);
      else if (length < usual) problems.push(`${name} holds the seat for ${length / 1000} s, less than the usual ${usual / 1000} s.`);
      else if (length > 15 * MINUTE) problems.push(`${name} blocks the seat for ${length / MINUTE} minutes; the limit is 15.`);
      else if (!"AB".includes(row) && length !== usual) problems.push(`${name} changed to ${length / 1000} s, but only the front rows should change.`);
    }
  }
}
for (const p of problems.slice(0, 8)) console.log(p);
process.exit(problems.length ? 1 : 0);
