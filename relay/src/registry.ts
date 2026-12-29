/**
 * Реестр: какие владельцы Evolu могут пользоваться сервером и сколько места
 * занимает каждый.
 *
 * Лежит в собственном файле рядом с базой Evolu, а не внутри неё: схема той
 * базы принадлежит Evolu и меняется вместе с его версиями.
 */

import { DatabaseSync } from "node:sqlite";

export type Registry = {
  add(ownerId: string): void;
  remove(ownerId: string): void;
  has(ownerId: string): boolean;
  list(): string[];
  /**
   * Разрешает запись, если владелец в реестре и все вместе укладываются в
   * общий предел. `requiredBytes` — сколько владелец займёт после записи.
   */
  reserve(ownerId: string, requiredBytes: number): boolean;
  close(): void;
};

export function openRegistry(path: string, maxTotalBytes: number): Registry {
  const db = new DatabaseSync(path);
  db.exec("create table if not exists owners (id text primary key, bytes integer not null default 0) strict");
  const insert = db.prepare("insert into owners (id) values (?) on conflict do nothing");
  const remove = db.prepare("delete from owners where id = ?");
  const find = db.prepare("select 1 from owners where id = ?");
  const others = db.prepare("select coalesce(sum(bytes), 0) as bytes from owners where id <> ?");
  const all = db.prepare("select id from owners order by id");
  const setBytes = db.prepare("update owners set bytes = ? where id = ?");
  const has = (ownerId: string) => find.get(ownerId) !== undefined;

  return {
    add: (ownerId) => void insert.run(ownerId),
    remove: (ownerId) => void remove.run(ownerId),
    has,
    list: () => all.all().map((row) => String(row.id)),
    reserve(ownerId, requiredBytes) {
      if (!has(ownerId)) return false;
      if (Number(others.get(ownerId)?.bytes) + requiredBytes > maxTotalBytes) return false;
      setBytes.run(requiredBytes, ownerId);
      return true;
    },
    close: () => db.close(),
  };
}
