/**
 * Выгрузка и загрузка копии поверх хранилищ (`data/store.ts`).
 *
 * Импорт всегда создаёт новые пространства и ничего не перезаписывает
 * (решение 2026-12-16). Если пространство не дописалось до конца, оно
 * стирается целиком: полупустая копия хуже понятной ошибки.
 */

import type { Database } from "@/data/database";
import { createSpaceStore, type SpacesStore } from "@/data/store";

import { toBackupSpace } from "./content";
import type { BackupData, BackupSpace } from "./format";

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
