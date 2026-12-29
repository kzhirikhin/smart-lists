import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { createPairings, isSealed } from "./pairing.ts";

test("шифртекст отдаётся один раз", () => {
  const pairings = createPairings();
  assert.equal(pairings.take("a"), null);
  assert.equal(pairings.put("a", "secret"), 300);
  assert.ok(pairings.has("a"));
  assert.equal(pairings.take("a"), "secret");
  assert.ok(!pairings.has("a"));
  assert.equal(pairings.take("a"), null);
});

test("отменённый и просроченный коды не действуют, а новый срок не обрывается прежним", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const pairings = createPairings(1_000);
    pairings.put("a", "first");
    pairings.remove("a");
    assert.equal(pairings.take("a"), null);
    pairings.put("a", "second");
    mock.timers.tick(600);
    pairings.put("a", "third");
    mock.timers.tick(600);
    assert.ok(pairings.has("a"));
    mock.timers.tick(400);
    assert.equal(pairings.take("a"), null);
  } finally {
    mock.timers.reset();
  }
});

test("в памяти не больше десяти ячеек, лишняя вытесняет самую старую", () => {
  const pairings = createPairings();
  for (let i = 0; i < 11; i++) pairings.put(`id-${i}`, "x");
  assert.ok(!pairings.has("id-0"));
  assert.ok(pairings.has("id-1"));
  assert.ok(pairings.has("id-10"));
});

test("принимается только шифртекст точной длины", () => {
  assert.ok(isSealed("0af".repeat(48)));
  for (const wrong of [null, "", "0".repeat(143), "0".repeat(145), "g".repeat(144), "A".repeat(144), `${"0".repeat(144)}\n`]) {
    assert.ok(!isSealed(wrong));
  }
});
