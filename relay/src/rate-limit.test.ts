import assert from "node:assert/strict";
import { test } from "node:test";

import { createRateLimit } from "./rate-limit.ts";

test("предел действует минуту и у каждого адреса свой", () => {
  let now = 0;
  const allow = createRateLimit(2, () => now);
  assert.deepEqual([allow("192.0.2.1"), allow("192.0.2.1"), allow("192.0.2.1"), allow("192.0.2.2")], [true, true, false, true]);
  now = 59_999;
  assert.equal(allow("192.0.2.1"), false);
  now = 60_000;
  assert.equal(allow("192.0.2.1"), true);
});

for (const [first, second, same] of [
  ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2:ffff::1", true],
  ["2001:db8:1:2::1", "2001:0db8:0001:0002::", true],
  ["2001:db8::1", "2001:db8:0:0:9::", true],
  ["2001:db8:1:2::1", "2001:db8:1:3::1", false],
  ["::1", "::2", true],
  ["::ffff:192.0.2.1", "::ffff:192.0.2.2", false],
] as const) {
  test(`${first} и ${second} — ${same ? "одна сеть" : "разные адреса"}`, () => {
    const allow = createRateLimit(1, () => 0);
    allow(first);
    assert.equal(allow(second), !same);
  });
}
