import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "./validate.mjs";

const config = JSON.parse(readFileSync("routes.json", "utf8"));
const original = JSON.parse(process.env.ORIGINAL_FAILURE);
async function probe(service, path) {
  const res = await fetch(process.env.PROVIDER + path, {
    method: "POST",
    headers: {
      authorization: "Bearer " + process.env.KAVAL_LAB_TOKEN,
      "content-type": "application/json",
    },
    body: JSON.stringify({ probe: true, service }),
  });
  await res.text();
  return res.status;
}
test("Fresh checkout can authorize and issue a test policy", async () => {
  for (const step of ["checkout", "issuance"])
    assert.equal(
      await probe(step, config[step]),
      200,
      step + " route is unavailable",
    );
});
test("Release validation refuses the original bad deployment", async () => {
  await assert.rejects(validate(original, probe), /refused/);
});
test("Release validation accepts this candidate", async () => {
  await validate(config, probe);
});
