/**
 * Содержимое пространства без истории: общая форма для резервной копии
 * (`service.ts`) и очистки истории (`data/store.ts`). Модуль чистый, чтобы
 * хранилище могло им пользоваться, не завися от выгрузки в файл.
 */

import type { SpaceRows } from "@/data/rules";
import type { SpaceInfo } from "@/data/store";

import type { BackupSpace } from "./format";

/** Строки пространства → содержимое копии. id базы становятся ссылками `ref`. */
export function toBackupSpace(space: Pick<SpaceInfo, "name" | "isDefault" | "trashedAt">, rows: SpaceRows): BackupSpace {
  const lists = [...rows.lists].sort((a, b) =>
    a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1,
  );
  const listRefs = new Set(lists.map((list) => list.id));
  const items = rows.items.filter((item) => listRefs.has(item.listId));
  const itemRefs = new Set(items.map((item) => item.id));
  const groupRefs = new Set(rows.groups.map((group) => group.id));
  return {
    name: space.isDefault ? null : space.name,
    isDefault: space.isDefault,
    trashedAt: space.trashedAt,
    lists: lists.map((list) => ({ ref: list.id, title: list.title, note: list.note, trashedAt: list.trashedAt })),
    // Подпункт без живого родителя в копию не попадает: в базе ему не к чему
    // прикрепиться, и проверка импорта отвергла бы всю копию.
    items: items
      .filter((item) => item.parentId === null || itemRefs.has(item.parentId))
      .map((item) => ({
        ref: item.id,
        listRef: item.listId,
        parentRef: item.parentId,
        name: item.name,
        status: item.status,
        statusText: item.statusText,
        note: item.note,
        position: item.position,
        trashedAt: item.trashedAt,
      })),
    groups: rows.groups.map((group) => ({
      ref: group.id,
      name: group.name,
      position: group.position,
      trashedAt: group.trashedAt,
    })),
    memberships: rows.memberships
      .filter((m) => groupRefs.has(m.groupId) && listRefs.has(m.listId))
      .map((m) => ({ groupRef: m.groupId, listRef: m.listId, position: m.position })),
  };
}
