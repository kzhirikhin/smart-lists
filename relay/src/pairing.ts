/**
 * Передача фразы восстановления на второе устройство по короткому коду.
 *
 * Первое устройство оставляет здесь фразу, зашифрованную кодом, второе её
 * забирает. Код знают только устройства: серверу достаются шифртекст и номер
 * ячейки, а ключ и номер устройства выводят из кода сами
 * (`local-first/src/sync/pairing.ts`).
 *
 * Шифртекст живёт только в памяти: несколько минут или до первого чтения.
 * На диск, а значит и в копии диска, он не попадает; перезапуск сервера просто
 * делает код недействительным.
 */

export type Pairings = {
  /** Сколько секунд код будет действовать. */
  put(id: string, sealed: string): number;
  has(id: string): boolean;
  /** Отдаёт шифртекст один раз. */
  take(id: string): string | null;
  remove(id: string): void;
};

const LIFETIME_MS = 5 * 60_000;
/** Больше одновременно не нужно; лишнее вытесняет самое старое. */
const MAX_PAIRINGS = 10;

/** Номер ячейки: 16 байт, шестнадцатеричная запись. */
export const PAIRING_PATH = /^\/pairing\/([0-9a-f]{32})$/;
/** Nonce, ключ владельца и метка подлинности: 24 + 32 + 16 байт, шестнадцатеричная запись. */
export const SEALED_LENGTH = 144;
const SEALED = /^[0-9a-f]{144}$/;
export const isSealed = (value: string | null): value is string => value !== null && SEALED.test(value);

export function createPairings(lifetimeMs = LIFETIME_MS): Pairings {
  const entries = new Map<string, { sealed: string; timer: NodeJS.Timeout }>();

  function remove(id: string): void {
    clearTimeout(entries.get(id)?.timer);
    entries.delete(id);
  }

  return {
    put(id, sealed) {
      remove(id);
      // Map перебирается в порядке добавления, поэтому первый — самый старый.
      for (const oldest of entries.keys()) {
        if (entries.size < MAX_PAIRINGS) break;
        remove(oldest);
      }
      // Таймер, а не проверка при чтении: забытое не должно лежать в памяти.
      entries.set(id, { sealed, timer: setTimeout(() => entries.delete(id), lifetimeMs).unref() });
      return Math.floor(lifetimeMs / 1_000);
    },
    has: (id) => entries.has(id),
    take(id) {
      const sealed = entries.get(id)?.sealed ?? null;
      remove(id);
      return sealed;
    },
    remove,
  };
}
