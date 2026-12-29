import assert from "node:assert/strict";
import { test } from "node:test";

import { openRegistry } from "./registry.ts";

test("незнакомому владельцу место не выделяется", () => {
  const registry = openRegistry(":memory:", 100);
  assert.equal(registry.has("a"), false);
  assert.equal(registry.reserve("a", 1), false);
  registry.close();
});

test("предел общий на всех, а не на каждого", () => {
  const registry = openRegistry(":memory:", 100);
  registry.add("a");
  registry.add("b");
  assert.equal(registry.reserve("a", 60), true);
  assert.equal(registry.reserve("b", 41), false);
  assert.equal(registry.reserve("b", 40), true);
  // Свой прежний объём не считается дважды: число — уже с новой записью.
  assert.equal(registry.reserve("a", 60), true);
  assert.equal(registry.reserve("a", 61), false);
  registry.close();
});

test("удаление освобождает место, повторное добавление его не сбрасывает", () => {
  const registry = openRegistry(":memory:", 100);
  registry.add("a");
  registry.add("b");
  registry.reserve("a", 100);
  registry.add("a");
  assert.equal(registry.reserve("b", 1), false);
  registry.remove("a");
  assert.equal(registry.has("a"), false);
  assert.equal(registry.reserve("b", 100), true);
  registry.close();
});
