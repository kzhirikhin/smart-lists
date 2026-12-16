import { describe, expect, it, vi } from "vitest";

import { readPersistence, requestPersistence, requestPersistenceOnce } from "./persistence";

function fakeStorage(persisted: boolean, grant: boolean) {
  return {
    persisted: vi.fn(async () => persisted),
    persist: vi.fn(async () => grant),
  };
}

function fakeSettings() {
  const values = new Map<string, string>();
  return { read: (key: string) => values.get(key) ?? null, write: (key: string, value: string) => void values.set(key, value) };
}

describe("persistence", () => {
  it("читает и запрашивает состояние", async () => {
    expect(await readPersistence(fakeStorage(true, true))).toBe("persisted");
    expect(await readPersistence(null)).toBe("unsupported");
    expect(await requestPersistence(fakeStorage(false, false))).toBe("not-persisted");
  });

  it("первый запрос — один раз на устройстве", async () => {
    const storage = fakeStorage(false, false);
    const settings = fakeSettings();
    await requestPersistenceOnce(storage, settings);
    await requestPersistenceOnce(storage, settings);
    expect(storage.persist).toHaveBeenCalledTimes(1);
  });

  it("не просит, если уже разрешено", async () => {
    const storage = fakeStorage(true, true);
    await requestPersistenceOnce(storage, fakeSettings());
    expect(storage.persist).not.toHaveBeenCalled();
  });
});
