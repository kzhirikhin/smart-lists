import { describe, expect, it } from "vitest";

import { compareByOrder, isValidOrderKey, keyBetween } from "./order";

describe("keyBetween", () => {
  it("первый ключ и края", () => {
    expect(keyBetween(null, null)).toBe("a0");
    expect(keyBetween("a0", null)).toBe("a1");
    expect(keyBetween(null, "a0")).toBe("Zz");
    expect(keyBetween("a0", "a1")).toBe("a0V");
  });

  it("сотни добавлений в конец дают короткие возрастающие ключи", () => {
    let last: string | null = null;
    for (let i = 0; i < 1000; i++) {
      const next = keyBetween(last, null);
      if (last !== null) expect(next > last).toBe(true);
      last = next;
    }
    expect(last?.length).toBeLessThanOrEqual(4);
  });

  it("сотни вставок в одну точку сохраняют порядок и валидность", () => {
    const low = keyBetween(null, null);
    let high = keyBetween(low, null);
    for (let i = 0; i < 300; i++) {
      const mid = keyBetween(low, high);
      expect(mid > low && mid < high).toBe(true);
      expect(isValidOrderKey(mid)).toBe(true);
      high = mid;
    }
  });

  it("случайные вставки держат массив упорядоченным", () => {
    let seed = 42;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const keys: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const index = Math.floor(random() * (keys.length + 1));
      const key = keyBetween(keys[index - 1] ?? null, keys[index] ?? null);
      keys.splice(index, 0, key);
    }
    for (let i = 1; i < keys.length; i++) {
      expect((keys[i - 1] as string) < (keys[i] as string)).toBe(true);
    }
  });

  it("совпавшие соседи не роняют вставку", () => {
    expect(keyBetween("a1", "a1") > "a1").toBe(true);
    expect(keyBetween("a2", "a1") > "a2").toBe(true);
  });

  it("отвергает мусор вместо ключа", () => {
    expect(() => keyBetween("!", null)).toThrow();
    expect(() => keyBetween("a10", null)).toThrow();
    expect(isValidOrderKey("a1")).toBe(true);
    expect(isValidOrderKey("")).toBe(false);
  });
});

describe("compareByOrder", () => {
  it("при равных ключах упорядочивает по id", () => {
    const rows = [
      { id: "b", position: "a1" },
      { id: "a", position: "a1" },
      { id: "c", position: "a0" },
    ];
    expect(rows.sort(compareByOrder).map((r) => r.id)).toEqual(["c", "a", "b"]);
  });
});
