/**
 * Предел запросов с одного адреса за минуту.
 *
 * Содержимое он не защищает: ключ доступа и id владельцев не угадать. Он
 * бережёт процессор и трафик, за который платит владелец сервера.
 */

import type { IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";

const WINDOW_MS = 60_000;

export function createRateLimit(limit: number, now: () => number = Date.now): (address: string) => boolean {
  const counts = new Map<string, number>();
  let windowEnd = 0;
  return (address) => {
    if (now() >= windowEnd) {
      // Общее окно на всех: старые адреса забываются сразу, и память не растёт.
      counts.clear();
      windowEnd = now() + WINDOW_MS;
    }
    const key = network(address);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count <= limit;
  };
}

/** Одному абоненту IPv6 выдают целую сеть /64, поэтому считается она. */
function network(address: string): string {
  if (!isIPv6(address) || address.includes(".")) return address;
  const [head = "", tail] = address.split("::");
  const start = head === "" ? [] : head.split(":");
  const end = tail ? tail.split(":") : [];
  const groups = tail === undefined ? start : [...start, ...Array<string>(8 - start.length - end.length).fill("0"), ...end];
  return groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":");
}

/**
 * Адрес устройства. За прокси хостинга все подключения приходят от него, а
 * настоящий адрес лежит в заголовке. Имя заголовка задаётся настройкой: без
 * прокси его прислал бы кто угодно с любым значением.
 */
export function clientAddress(request: IncomingMessage, header: string | null): string {
  const value = header === null ? undefined : request.headers[header];
  return (typeof value === "string" ? value : request.socket.remoteAddress) ?? "";
}
