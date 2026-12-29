/** Запуск сервера синхронизации. Данные лежат в каталоге RELAY_DATA_DIR. */

import { mkdirSync } from "node:fs";

import { installPolyfills } from "@evolu/common/polyfills";

import { readConfig } from "./config.ts";
import { startSyncServer } from "./server.ts";

installPolyfills();

const config = readConfig(process.env);
const dataDir = process.env.RELAY_DATA_DIR ?? "data";
// Доступ к файлам — только пользователю, под которым работает сервер.
process.umask(0o077);
mkdirSync(dataDir, { recursive: true });
// Evolu открывает базу по имени в текущем каталоге.
process.chdir(dataDir);

const server = await startSyncServer({ ...config, name: "relay", onTrafficLimit: stop });
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop);

/**
 * Завершение всегда с кодом 0. Хостинг перезапускает программу, только если она
 * упала; закончившую работу он оставляет выключенной. На этом держится остановка
 * по пределу трафика, поэтому ни ошибка, ни зависшее подключение не должны её
 * сорвать.
 */
function stop(): void {
  setTimeout(() => process.exit(0), 4_000).unref();
  server
    .close()
    .catch((error: unknown) => console.error("close failed", error))
    .finally(() => process.exit(0));
}
