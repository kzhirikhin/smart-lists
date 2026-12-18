/**
 * Выгрузка и загрузка копии поверх хранилищ (`data/store.ts`).
 *
 * Импорт всегда создаёт новые пространства и ничего не перезаписывает
 * (решение 2026-12-16). Если пространство не дописалось до конца, оно
 * стирается целиком: полупустая копия хуже понятной ошибки.
 */

import type { Database } from "@/data/database";
import type { SpaceRows } from "@/data/rules";
import { createSpaceStore, type SpaceInfo, type SpacesStore } from "@/data/store";

import type { BackupData, BackupSpace } from "./format";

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

/** Все пространства устройства, включая лежащие в корзине. */
export async function collectBackup(db: Database, spaces: SpacesStore): Promise<BackupData> {
  const all = [...(await spaces.list()), ...(await spaces.trashed())];
  const result: BackupSpace[] = [];
  for (const space of all) {
    result.push(toBackupSpace(space, await createSpaceStore(db, space).backupRows()));
  }
  return { spaces: result };
}

/**
 * Имя нового пространства: исходное, а при совпадении с уже существующим —
 * с номером. Длина имени ограничена схемой (50 символов).
 */
export function uniqueSpaceName(base: string, taken: ReadonlySet<string>): string {
  const clean = base.trim().slice(0, 50);
  if (!taken.has(clean)) return clean;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${clean.slice(0, 50 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export type ImportResult = { ok: true; spaceIds: string[] } | { ok: false; error: string; spaceIds: string[] };

/**
 * Создаёт по новому пространству на каждое выбранное пространство копии.
 * `defaultName` — переведённое имя основного пространства для копии
 * основного. Уже созданные до сбоя пространства остаются: они целые.
 */
export async function importBackup(
  db: Database,
  spaces: SpacesStore,
  selected: readonly BackupSpace[],
  defaultName: string,
): Promise<ImportResult> {
  const taken = new Set(
    [...(await spaces.list()), ...(await spaces.trashed())]
      .map((space) => space.name)
      .filter((name): name is string => name !== null),
  );
  taken.add(defaultName);
  const spaceIds: string[] = [];
  for (const content of selected) {
    const name = uniqueSpaceName(content.name ?? defaultName, taken);
    const created = await spaces.create(name);
    if (!created.success || !created.id) return { ok: false, error: created.error ?? "storageFailed", spaceIds };
    taken.add(name);
    const info = await spaces.get(created.id);
    const filled = info ? await createSpaceStore(db, info).importContent(content) : { success: false };
    if (!filled.success) {
      await spaces.trash(created.id);
      await spaces.deleteForever(created.id);
      return { ok: false, error: "storageFailed", spaceIds };
    }
    if (content.trashedAt !== null) await spaces.trash(created.id);
    spaceIds.push(created.id);
  }
  return { ok: true, spaceIds };
}
