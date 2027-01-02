// Run: node --test src/utils/cleanDecimal.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanDecimal } from "./cleanDecimal.js";

test("keeps non-negative numbers up to 3 decimals", () => {
  for (const ok of ["", "0", "0.", ".5", "12.345"]) assert.equal(cleanDecimal(ok), ok);
  assert.equal(cleanDecimal("12.34567"), "12.345");
  assert.equal(cleanDecimal(" 1,234.50 "), "1234.50");
  for (const bad of ["-1", "1-", "1e5", "1.2.3", "abc"]) assert.equal(cleanDecimal(bad), null);
});
