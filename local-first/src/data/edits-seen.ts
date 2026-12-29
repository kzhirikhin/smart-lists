/**
 * Что из правок уже видело устройство, переписавшее пространство новому
 * владельцу при очистке корзины. Остальные устройства переносят только то,
 * чего оно не видело: по часам этого не решить, у устройств они расходятся.
 *
 * Метка времени Evolu — 16 байт: время со счётчиком (8) и номер устройства
 * (8). Правки одного устройства упорядочены и уходят на сервер по порядку,
 * поэтому хватает последней виденной метки каждого.
 */

const TIME_LENGTH = 16;
const STAMP = /^[0-9a-f]{32}$/;

export type EditsSeenBy = ReadonlyMap<string, string>;

/** `stamps` — метки в шестнадцатеричной записи. */
export function collectSeen(stamps: Iterable<string>): string {
  const latest = new Map<string, string>();
  for (const stamp of stamps) {
    const device = stamp.slice(TIME_LENGTH);
    if ((latest.get(device) ?? "") < stamp) latest.set(device, stamp);
  }
  return [...latest.values()].join(" ");
}

export function parseSeen(text: string): EditsSeenBy {
  return new Map(
    text
      .split(" ")
      .filter((stamp) => STAMP.test(stamp))
      .map((stamp) => [stamp.slice(TIME_LENGTH), stamp]),
  );
}

export function hasSeen(seen: EditsSeenBy, stamp: string): boolean {
  return stamp <= (seen.get(stamp.slice(TIME_LENGTH)) ?? "");
}
