/**
 * Ключ доступа к серверу синхронизации. Выводится из фразы восстановления,
 * поэтому второму устройству ничего, кроме фразы, не нужно. Владельцев и
 * данные он не открывает: путь вывода свой, и обратно к фразе от него не
 * вернуться. Сервер хранит не ключ, а его SHA-256 — «код сервера».
 */

import { bytesToHex, createSlip21, type AppOwner } from "@evolu/common";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

export function accessToken(appOwner: AppOwner): string {
  return bytesToHex(createSlip21(appOwner.encryptionKey, ["smart-lists", "sync-access"]));
}

/** Код, который один раз вписывается в настройки сервера. Не секрет. */
export function serverCode(token: string): string {
  return bytesToHex(sha256(utf8ToBytes(token)) as Parameters<typeof bytesToHex>[0]);
}
