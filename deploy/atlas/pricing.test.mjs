// Tests every pricing release must pass before it ships.
import assert from "node:assert/strict";
import { test } from "node:test";
import { priceFor } from "./pricing.mjs";

test("a price is a whole number of rupees", () => {
  assert.ok(Number.isInteger(priceFor("Explorer", 1.17)));
});

test("a riskier trip costs more", () => {
  assert.ok(priceFor("Explorer", 1.4) > priceFor("Explorer", 1));
});
