// Tests every seat-hold release must pass before it ships.
import assert from "node:assert/strict";
import { test } from "node:test";
import { holdUntil } from "./holds.mjs";

test("a hold ends after it starts", () => {
  assert.ok(holdUntil("C7", 1000) > 1000);
});

test("front rows are held at least as long as other rows", () => {
  assert.ok(holdUntil("A1", 0) >= holdUntil("C7", 0));
});
