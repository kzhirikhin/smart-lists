/**
 * Страница для E2E-тестов слоя данных (этап 2, интерфейса ещё нет).
 *
 * Собирается только в режиме `vite build --mode e2e` — в production-сборку
 * она не попадает (см. `vite.config.ts` и `build-inputs.test.ts`). Хранилище
 * выставлено в `window`, чтобы Playwright вызывал операции из теста.
 *
 * `raw` даёт тестам прямую запись в Evolu в обход проверок хранилища: так
 * моделируется изменение, пришедшее с другого устройства (например, подпункт,
 * добавленный к уже удалённому родителю).
 */

import "../trusted-types";

import { createQueryBuilder, ownerIdToOwnerIdBytes, sqliteTrue, type OwnerId } from "@evolu/common";

import type { Mnemonic } from "@evolu/common";

import { openDatabase, restoreFromPhrase } from "../data/database";
import { Schema } from "../data/schema";
import { createSpaceStore, createSpacesStore } from "../data/store";
import { syncServerUrl } from "../sync/config";
import { writeDeviceSync } from "../sync/device";
import { createSync } from "../sync/engine";
import { accessToken } from "../sync/access";
import { createSyncServer } from "../sync/server";

const db = await openDatabase();
const spaces = createSpacesStore(db);
const defaultInfo = async () => (await spaces.list()).find((space) => space.isDefault) ?? null;

const url = syncServerUrl();
const sync = url === null ? null : createSync(db, spaces, url);

const harness = {
  db,
  spaces,
  sync,
  /** Второе устройство: после перезагрузки страница работает с этой фразой. */
  async restore(mnemonic: Mnemonic) {
    sync?.dispose();
    const next = await restoreFromPhrase(db, mnemonic);
    writeDeviceSync(next.appOwner.id, { mode: "checking", paused: false });
  },
  defaultSpaceId: (await defaultInfo())?.id,
  async space(spaceId?: string) {
    const info = spaceId ? await spaces.get(spaceId) : await defaultInfo();
    if (!info) throw new Error("Нет пространства");
    return createSpaceStore(db, info);
  },
  /** Владельцы, чьи данные сейчас лежат на сервере. */
  async serverOwners() {
    if (url === null) throw new Error("Нет адреса сервера");
    return [...(await createSyncServer(url, accessToken(db.appOwner)).list())].sort();
  },
  sqliteTrue,
  /** Сколько записей истории Evolu осталось у владельца на устройстве. */
  async historyCount(ownerId: OwnerId) {
    const rows = await db.evolu.loadQuery(
      createQueryBuilder(Schema)((q) =>
        q
          .selectFrom("evolu_history")
          .select(["column"])
          .where("ownerId", "=", ownerIdToOwnerIdBytes(ownerId)),
      ),
      { cache: false },
    );
    return rows.length;
  },
  /** Сколько разных владельцев оставили данные на устройстве. */
  async historyOwners() {
    const rows = await db.evolu.loadQuery(
      createQueryBuilder(Schema)((q) => q.selectFrom("evolu_history").select(["ownerId"]).distinct()),
      { cache: false },
    );
    return rows.length;
  },
};

Object.assign(globalThis, { harness });
const status = document.getElementById("status");
if (status) status.textContent = "ready";
