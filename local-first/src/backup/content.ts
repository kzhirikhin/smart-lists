/**
 * Содержимое пространства без истории: общая форма для резервной копии
 * (`service.ts`) и очистки корзины (`data/store.ts`). Модуль чистый, чтобы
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
  const topLevel = rows.items.filter((item) => item.parentId === null && listRefs.has(item.listId));
  const parentLists = new Map(topLevel.map((item) => [item.id, item.listId]));
  // Подпункт показывается в списке своего родителя, даже если его собственный
  // `listId` отстал после переноса, — поэтому список берётся у родителя.
  // Подпункт без родителя в копию не попадает: ему не к чему прикрепиться.
  const items = rows.items.flatMap((item) => {
    const listId = item.parentId === null ? item.listId : parentLists.get(item.parentId);
    return listId !== undefined && listRefs.has(listId) ? [{ ...item, listId }] : [];
  });
  const groupRefs = new Set(rows.groups.map((group) => group.id));
  return {
    name: space.isDefault ? null : space.name,
    isDefault: space.isDefault,
    trashedAt: space.trashedAt,
    lists: lists.map((list) => ({ ref: list.id, title: list.title, note: list.note, trashedAt: list.trashedAt })),
    items: items.map((item) => ({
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

/** Строки без корзины. Зависимое от удалённого отсеет `toBackupSpace`. */
export function withoutTrash(rows: SpaceRows): SpaceRows {
  const kept = (row: { trashedAt: string | null }) => row.trashedAt === null;
  return {
    lists: rows.lists.filter(kept),
    items: rows.items.filter(kept),
    groups: rows.groups.filter(kept),
    memberships: rows.memberships,
  };
}
