/**
 * Постоянное хранилище.
 *
 * Без него браузер вправе удалить данные сайта при нехватке места, а для
 * local-first это потеря единственной копии. `navigator.storage.persist()`
 * просит браузер так не делать, решает браузер: Chrome — сам и без вопроса
 * (установленному приложению обычно разрешает), Safari разрешает
 * установленному на экран «Домой», Firefox спрашивает пользователя.
 *
 * Поэтому отдельной кнопки нет: запрос повторяется при каждом запуске, пока
 * браузер не согласится, и сразу после установки приложения. В Chrome и
 * Safari это тихо; в Firefox вопрос появится при запуске, пока на него не
 * ответят. Человек видит только отказ: окно «Защита данных» предупреждает и
 * советует сохранить копию.
 */

export type Persistence = "persisted" | "not-persisted" | "unsupported";

type StorageLike = Pick<StorageManager, "persist" | "persisted">;

function storageManager(): StorageLike | null {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  return storage && typeof storage.persist === "function" && typeof storage.persisted === "function"
    ? storage
    : null;
}

/** Попросить браузер сохранить данные, если он ещё не согласился. */
export async function ensurePersistence(storage = storageManager()): Promise<Persistence> {
  if (!storage) return "unsupported";
  try {
    if (await storage.persisted()) return "persisted";
    return (await storage.persist()) ? "persisted" : "not-persisted";
  } catch {
    return "not-persisted";
  }
}

/** Последнее известное состояние — для предупреждения в окне «Защита данных». */
let state: Persistence | null = null;
const listeners = new Set<() => void>();

export function currentPersistence(): Persistence | null {
  return state;
}

export function subscribePersistence(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Запрос с обновлением состояния. Ошибка не мешает работе. */
export async function refreshPersistence(): Promise<void> {
  const next = await ensurePersistence();
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  // После установки Chrome и Safari обычно соглашаются — просим сразу.
  window.addEventListener("appinstalled", () => void refreshPersistence());
}
