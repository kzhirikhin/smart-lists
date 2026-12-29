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

const server = await startSyncServer({ ...config, name: "relay" });
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close());
}
