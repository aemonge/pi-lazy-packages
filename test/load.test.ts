import test from "node:test";
import assert from "node:assert/strict";
import entry from "../index.ts";

test("entry exports an extension factory", () => {
  assert.equal(typeof entry, "function");
});
