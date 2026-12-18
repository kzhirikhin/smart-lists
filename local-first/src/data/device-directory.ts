/**
 * Каталог OPFS базы устройства Evolu — чтобы удалить старую базу
 * InstantStart после включения passkey (см. `database.ts`).
 */

import { createIdFromString, createSlip21, ownerIdBytesToOwnerId, type OwnerIdBytes } from "@evolu/common";

/** Имя базы фиксировано: от него зависят режим входа и пути в OPFS. */
export const APP_NAME = "smart-lists";

/**
 * Повторяет правило Evolu: пул SQLite лежит в `.<appName>-<id>`, где id — хеш
 * строки `AppName-<appName>` в пространстве id владельца базы устройства, а
 * тот выводится из секрета устройства (у InstantStart — 32 нулевых байта).
 * Имена баз Evolu не может поменять без потери данных у всех пользователей;
 * совпадение с настоящим каталогом закреплено юнит- и E2E-тестом.
 */
export function deviceDirectoryName(secret: Uint8Array | null): string {
  const seed = secret ?? new Uint8Array(32);
  const idBytes = createSlip21(seed as Parameters<typeof createSlip21>[0], ["Evolu", "DeviceOwnerIdBytes"]).slice(0, 16);
  const ownerId = ownerIdBytesToOwnerId(idBytes as unknown as OwnerIdBytes);
  return `.${APP_NAME}-${createIdFromString(`AppName-${APP_NAME}`, ownerId)}`;
}
