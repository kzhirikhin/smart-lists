import { describe, expect, it, vi } from "vitest";

import { ensurePersistence } from "./persistence";

function fakeStorage(persisted: boolean, grant: boolean) {
  return {
    persisted: vi.fn(async () => persisted),
    persist: vi.fn(async () => grant),
  };
}

describe("ensurePersistence", () => {
  it("не просит повторно, если браузер уже согласился", async () => {
    const storage = fakeStorage(true, true);
    expect(await ensurePersistence(storage)).toBe("persisted");
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it("просит при каждом вызове, пока браузер отказывает", async () => {
    const storage = fakeStorage(false, false);
    expect(await ensurePersistence(storage)).toBe("not-persisted");
    expect(await ensurePersistence(storage)).toBe("not-persisted");
    expect(storage.persist).toHaveBeenCalledTimes(2);
  });

  it("сообщает о согласии и о неподдерживаемом браузере", async () => {
    expect(await ensurePersistence(fakeStorage(false, true))).toBe("persisted");
    expect(await ensurePersistence(null)).toBe("unsupported");
  });

  it("ошибка браузера — не согласие", async () => {
    const storage = { persisted: vi.fn(async () => false), persist: vi.fn(async () => Promise.reject(new Error("x"))) };
    expect(await ensurePersistence(storage)).toBe("not-persisted");
  });
});
