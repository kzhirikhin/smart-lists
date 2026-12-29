/** Настройки сервера из переменных окружения; ошибка в них останавливает запуск. */

import type { SyncServerConfig } from "./server.ts";

const GIB = 1024 ** 3;

export function readConfig(env: Record<string, string | undefined>): Omit<SyncServerConfig, "name"> {
  const accessHash = env.RELAY_ACCESS_HASH ?? "";
  if (!/^[0-9a-f]{64}$/.test(accessHash)) {
    throw new Error("RELAY_ACCESS_HASH: нужен код сервера из приложения, 64 символа 0-9 и a-f");
  }
  const allowedOrigin = env.RELAY_ALLOWED_ORIGIN ?? "";
  if (!URL.canParse(allowedOrigin) || new URL(allowedOrigin).origin !== allowedOrigin) {
    throw new Error("RELAY_ALLOWED_ORIGIN: нужен адрес приложения без пути, например https://example.com");
  }
  return {
    accessHash,
    allowedOrigin,
    port: integer("PORT", env.PORT, 4000, 1, 65_535),
    maxTotalBytes: integer("RELAY_MAX_TOTAL_BYTES", env.RELAY_MAX_TOTAL_BYTES, GIB, 1, 1024 * GIB),
  };
}

function integer(name: string, raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name}: нужно целое число от ${min} до ${max}`);
  }
  return value;
}
