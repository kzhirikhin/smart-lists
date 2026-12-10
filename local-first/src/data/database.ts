/**
 * Открытие локальной базы.
 *
 * Режим входа — InstantStart (решение 2026-12-04): база открывается без
 * вопроса, ключ устройства не защищён паролем. Passkey включается позже
 * в настройках (этап 4).
 *
 * Синхронизации на этом этапе нет: `transports: []` — без этого Evolu
 * подключился бы к своему публичному relay. CSP (`connect-src 'self'`)
 * всё равно не пустила бы соединение, но полагаться только на неё нельзя.
 */

import {
  AppName,
  createEvoluApp,
  subscribeAppOwnerState,
  type AppOwner,
  type AppOwnerEvolu,
  type EvoluApp,
} from "@evolu/common";
import { createEvoluDeps, createRun } from "@evolu/web";

import { Schema, type AppSchema } from "./schema";

export type Database = {
  readonly app: EvoluApp<AppSchema>;
  readonly evolu: AppOwnerEvolu<AppSchema>;
  readonly appOwner: AppOwner;
};

/** Имя базы фиксировано: от него зависит режим входа и путь в OPFS. */
export const APP_NAME = "smart-lists";

export async function openDatabase(): Promise<Database> {
  const run = createRun(createEvoluDeps());
  const app = await run.orThrow(
    createEvoluApp(Schema, {
      appName: AppName.orThrow(APP_NAME),
      auth: { type: "InstantStart" },
      createFirstAppOwner: true,
      transports: [],
    }),
  );

  return new Promise<Database>((resolve) => {
    const unsubscribe = subscribeAppOwnerState(app.current, (state) => {
      if (state.type !== "Open") return;
      queueMicrotask(() => unsubscribe());
      resolve({ app, evolu: state.evolu, appOwner: state.current.appOwner });
    });
  });
}
