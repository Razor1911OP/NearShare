import assert from "node:assert/strict";
import test from "node:test";
import { storagePressure } from "../packages/ui/src/features/transfers/storage-pressure.ts";

test("storage switches at 15% and 5%, or sooner when an incoming transfer will not fit", () => {
  assert.equal(storagePressure(150, 1000), "primary");
  assert.equal(storagePressure(149, 1000), "warning");
  assert.equal(storagePressure(50, 1000), "warning");
  assert.equal(storagePressure(49, 1000), "critical");
  assert.equal(storagePressure(400, 1000, 401), "critical");
  assert.equal(storagePressure(400, 1000, 400), "primary");
});
