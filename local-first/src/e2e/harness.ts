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

import { openDatabase } from "../data/database";
import { Schema } from "../data/schema";
import { createSpaceStore, createSpacesStore } from "../data/store";

const db = await openDatabase();
const spaces = createSpacesStore(db);
const defaultInfo = async () => (await spaces.list()).find((space) => space.isDefault) ?? null;

const harness = {
  db,
  spaces,
  defaultSpaceId: (await defaultInfo())?.id,
  async space(spaceId?: string) {
    const info = spaceId ? await spaces.get(spaceId) : await defaultInfo();
    if (!info) throw new Error("Нет пространства");
    return createSpaceStore(db, info);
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
