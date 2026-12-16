/**
 * Постоянное хранилище.
 *
 * Без него браузер вправе удалить данные сайта при нехватке места, а для
 * local-first это потеря единственной копии. `navigator.storage.persist()`
 * просит браузер так не делать. Chrome решает сам (установленному приложению
 * обычно разрешает) и ничего не спрашивает, Firefox показывает вопрос,
 * Safari разрешает установленному на экран «Домой».
 *
 * Первый запрос — один раз, после открытия базы. Дальше состояние видно в
 * настройках, и попросить можно снова.
 */

import { readSetting, writeSetting } from "@/storage";

export type Persistence = "persisted" | "not-persisted" | "unsupported";

const ASKED_KEY = "storagePersistAsked";

type StorageLike = Pick<StorageManager, "persist" | "persisted">;

function storageManager(): StorageLike | null {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  return storage && typeof storage.persist === "function" && typeof storage.persisted === "function"
    ? storage
    : null;
}

export async function readPersistence(storage = storageManager()): Promise<Persistence> {
  if (!storage) return "unsupported";
  try {
    return (await storage.persisted()) ? "persisted" : "not-persisted";
  } catch {
    return "unsupported";
  }
}

export async function requestPersistence(storage = storageManager()): Promise<Persistence> {
  if (!storage) return "unsupported";
  try {
    return (await storage.persist()) ? "persisted" : "not-persisted";
  } catch {
    return "not-persisted";
  }
}

/** Первый запрос — только однажды на устройстве: отказ не повторяется на каждом запуске. */
export async function requestPersistenceOnce(
  storage = storageManager(),
  settings = { read: readSetting, write: writeSetting },
): Promise<void> {
  if (!storage || settings.read(ASKED_KEY) === "1") return;
  if ((await readPersistence(storage)) === "persisted") return;
  settings.write(ASKED_KEY, "1");
  await requestPersistence(storage);
}
