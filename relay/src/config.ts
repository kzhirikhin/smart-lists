/** Настройки сервера из переменных окружения; ошибка в них останавливает запуск. */

import type { SyncServerConfig } from "./server.ts";

const GIB = 1024 ** 3;

export function readConfig(env: Record<string, string | undefined>): Omit<SyncServerConfig, "name" | "onTrafficLimit"> {
  const accessHash = env.RELAY_ACCESS_HASH ?? "";
  if (!/^[0-9a-f]{64}$/.test(accessHash)) {
    throw new Error("RELAY_ACCESS_HASH: нужен код сервера из приложения, 64 символа 0-9 и a-f");
  }
  const clientIpHeader = env.RELAY_CLIENT_IP_HEADER ?? null;
  if (clientIpHeader !== null && !/^[a-z0-9-]+$/.test(clientIpHeader)) {
    throw new Error("RELAY_CLIENT_IP_HEADER: нужно имя заголовка строчными буквами");
  }
  return {
    accessHash,
    clientIpHeader,
    port: integer("PORT", env.PORT, 4000, 1, 65_535),
    maxTotalBytes: integer("RELAY_MAX_TOTAL_BYTES", env.RELAY_MAX_TOTAL_BYTES, GIB, 1, 1024 * GIB),
    requestsPerMinute: integer("RELAY_REQUESTS_PER_MINUTE", env.RELAY_REQUESTS_PER_MINUTE, 300, 1, 1_000_000),
    maxMonthlyTrafficBytes: integer(
      "RELAY_MAX_MONTHLY_TRAFFIC_BYTES",
      env.RELAY_MAX_MONTHLY_TRAFFIC_BYTES,
      20 * GIB,
      1,
      1024 * GIB,
    ),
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
