/**
 * Что устройство помнит о синхронизации. Лежит в localStorage: это состояние
 * устройства, а не данные человека, и на другие устройства не уходит. Секретов
 * здесь нет — id владельцев и ключ незавершённой копии сами данных не открывают.
 */

import { readSetting, writeSetting } from "@/storage";

/**
 * - `off` — устройство к серверу не обращается вовсе;
 * - `joining` — человек включил синхронизацию, сервер об этом ещё не знает;
 * - `checking` — данные восстановлены по фразе: узнать, включена ли она;
 * - `on` — устройство участвует в обмене.
 */
export type SyncMode = "off" | "joining" | "checking" | "on";
export type DeviceSync = { readonly mode: SyncMode; readonly paused: boolean };

export const DEVICE_SYNC_KEY = "sync";
const PENDING_KEY = "syncPendingOwner";
const OFF: DeviceSync = { mode: "off", paused: false };

function readJson(key: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readSetting(key) ?? "{}");
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Настройка принадлежит фразе: с другой фразой устройство начинает с `off`. */
export function readDeviceSync(appOwnerId: string): DeviceSync {
  const { owner, mode, paused } = readJson(DEVICE_SYNC_KEY);
  if (owner !== appOwnerId) return OFF;
  if (mode !== "joining" && mode !== "checking" && mode !== "on") return OFF;
  return { mode, paused: paused === true };
}

export function writeDeviceSync(appOwnerId: string, value: DeviceSync): void {
  writeSetting(DEVICE_SYNC_KEY, JSON.stringify({ owner: appOwnerId, ...value }));
}

/** Ключ копии, которую сейчас пишет очистка корзины. */
export function readPendingOwner(appOwnerId: string): string | null {
  const { owner, shardKey } = readJson(PENDING_KEY);
  return owner === appOwnerId && typeof shardKey === "string" ? shardKey : null;
}

export function writePendingOwner(appOwnerId: string, shardKey: string | null): void {
  writeSetting(PENDING_KEY, JSON.stringify(shardKey === null ? {} : { owner: appOwnerId, shardKey }));
}
