import { describe, expect, it } from "vitest";

import { collectSeen, hasSeen, parseSeen } from "./edits-seen";

const A = "a".repeat(16);
const B = "b".repeat(16);
const stamp = (time: number, device: string) => time.toString(16).padStart(16, "0") + device;

describe("правки, попавшие в копию", () => {
  it("помнит последнюю метку каждого устройства отдельно", () => {
    const seen = parseSeen(collectSeen([stamp(5, A), stamp(9, A), stamp(3, B), stamp(7, A)]));
    expect(hasSeen(seen, stamp(9, A))).toBe(true);
    expect(hasSeen(seen, stamp(10, A))).toBe(false);
    // Правка раньше последней чужой, но от другого устройства — не виденная.
    expect(hasSeen(seen, stamp(4, B))).toBe(false);
    expect(hasSeen(seen, stamp(3, B))).toBe(true);
  });

  it("правки неизвестного устройства не видены", () => {
    expect(hasSeen(parseSeen(collectSeen([stamp(9, A)])), stamp(1, B))).toBe(false);
    expect(hasSeen(parseSeen(""), stamp(1, A))).toBe(false);
  });

  it("испорченная запись не считается виденной", () => {
    expect(parseSeen(`xyz ${stamp(1, A)} ${stamp(2, B)}0`).size).toBe(1);
  });
});
