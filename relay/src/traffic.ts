/**
 * Счётчик исходящего трафика за календарный месяц (UTC).
 *
 * Потолка расходов у хостинга нет, а за трафик он берёт деньги, поэтому предел
 * держит сам сервер. Счёт лежит на диске и переживает перезапуски.
 */

import { DatabaseSync } from "node:sqlite";

export type TrafficMeter = {
  /** Прибавляет байты к текущему месяцу; true — предел достигнут. */
  add(bytes: number): boolean;
  close(): void;
};

export function openTrafficMeter(path: string, limit: number, now: () => number = Date.now): TrafficMeter {
  const db = new DatabaseSync(path);
  db.exec("create table if not exists traffic (month text primary key, bytes integer not null) strict");
  // Остановленный пределом сервер сам не запускается. Раз он запущен снова, это
  // решил человек, и счёт начинается заново — иначе он тут же выключился бы.
  db.prepare("update traffic set bytes = 0 where bytes >= ?").run(limit);
  const add = db.prepare(
    `insert into traffic (month, bytes) values (?, ?)
     on conflict do update set bytes = bytes + excluded.bytes returning bytes`,
  );

  return {
    add: (bytes) => Number(add.get(new Date(now()).toISOString().slice(0, 7), bytes)?.bytes) >= limit,
    close: () => db.close(),
  };
}
