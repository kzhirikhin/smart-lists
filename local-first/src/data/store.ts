/**
 * Операции над данными поверх Evolu — замена Server Actions и гостевого
 * localStorage-хранилища облачной версии.
 *
 * Хранилище делится на два уровня:
 * - `createSpacesStore` — реестр пространств (владелец AppOwner);
 * - `createSpaceStore` — всё содержимое одного пространства (его ShardOwner).
 *
 * Хранилище пространства видит только строки своего владельца. Это та же
 * гарантия, что `listInSpaceWhere` в облачной версии: запись нельзя перенести
 * или сослаться на список чужого пространства, потому что такой список здесь
 * просто не найдётся. Каждая мутация явно указывает владельца — Evolu
 * хранит строки разных владельцев раздельно, и мутация без `owner` молча
 * создала бы строку в разделе AppOwner.
 *
 * Результаты повторяют контракт облачных операций (`{ success, error }`,
 * коды ошибок те же), чтобы интерфейс на этапе 3 переносился без переделки
 * логики оптимистичных обновлений. Промис операции завершается после того,
 * как Evolu записал изменения в базу, — после этого они переживают
 * перезагрузку.
 */

import {
  DateIso,
  bytesToHex,
  createIdFromString,
  createQueryBuilder,
  deriveShardOwner,
  idToIdBytes,
  ownerIdToOwnerIdBytes,
  sqliteFalse,
  sqliteTrue,
  timestampBytesToTimestamp,
  type Id,
  type MutationValues,
  type ShardOwner,
} from "@evolu/common";

import { toBackupSpace, withoutTrash } from "@/backup/content";
import type { BackupSpace } from "@/backup/format";

import type { Database } from "./database";
import { compareByOrder, keyBetween } from "./order";
import {
  MAX_GROUPS_PER_SPACE,
  MAX_ITEMS_PER_LIST,
  MAX_LISTS_PER_SPACE,
  MAX_SUB_ITEMS_PER_ITEM,
  activeChildren,
  activeTopLevel,
  buildSpaceView,
  buildTrash,
  isTrashExpired,
  markNoteHistory,
  normalizeNote,
  planDeleteForever,
  planPurge,
  type GroupRow,
  type ItemRow,
  type ListRow,
  type MembershipRow,
  type NoteHistoryEntry,
  type SpaceRows,
  type SpaceView,
  type TrashEntry,
} from "./rules";
import {
  GroupName,
  ITEM_STATUSES,
  ItemName,
  ListTitle,
  Note,
  NoteRev,
  OrderKey,
  Schema,
  ShardKey,
  SpaceName,
  StatusText,
  type AppSchema,
  type GroupId,
  type ItemId,
  type ItemStatus,
  type ListId,
  type MembershipId,
  type SpaceId,
} from "./schema";

export type ActionResult = { success: boolean; error?: string };
export type NoteActionResult = ActionResult & {
  note?: string | null;
  noteRev?: string | null;
  currentNote?: string | null;
  currentRev?: string | null;
};
export type CreateResult = ActionResult & { id?: string };

const createQuery = createQueryBuilder(Schema);
const ok: ActionResult = { success: true };
const fail = (error: string): ActionResult => ({ success: false, error });

type Table = keyof AppSchema;
type Insert<T extends Table> = MutationValues<AppSchema[T], "insert">;
type Update<T extends Table> = MutationValues<AppSchema[T], "update">;
type Upsert<T extends Table> = MutationValues<AppSchema[T], "upsert">;

type Writer = {
  insert<T extends Table>(table: T, values: Insert<T>): string;
  update<T extends Table>(table: T, values: Update<T>): void;
  upsert<T extends Table>(table: T, values: Upsert<T>): void;
};

/**
 * Проверка ввода. Evolu не валидирует значения сам — это обязанность
 * вызывающего. Лишние пробелы по краям обрезаются, как это делал Zod
 * облачной версии; превышение длины — отдельный код `tooLong`.
 */
type Parser<T> = {
  fromUnknown: (value: unknown) => { ok: true; value: T } | { ok: false; error: unknown };
};
function parse<T>(type: Parser<T>, value: string): { value: T } | { error: string } {
  const result = type.fromUnknown(value.trim());
  if (result.ok) return { value: result.value };
  return { error: JSON.stringify(result.error).includes("MaxLength") ? "tooLong" : "validationError" };
}

function parseNote(note: string): { value: typeof Note.Output | null } | { error: string } {
  const normalized = normalizeNote(note);
  if (normalized === null) return { value: null };
  return parse(Note, normalized);
}

const newRev = () => NoteRev.orThrow(crypto.randomUUID());

/**
 * Запускает набор мутаций одним пакетом и ждёт, пока Evolu их сохранит.
 * Evolu отправляет мутации одного синхронного блока одной транзакцией, так
 * что набор либо сохраняется целиком, либо не сохраняется вовсе.
 */
function commit(
  db: Database,
  owner: ShardOwner | null,
  build: (writer: Writer) => void,
): Promise<ActionResult> {
  return new Promise((resolve) => {
    let pending = 0;
    let failed = false;
    let built = false;
    const settle = () => {
      if (built && pending === 0) resolve(failed ? fail("storageFailed") : ok);
    };
    const options = () => {
      pending++;
      const callbacks = {
        onSuccess: () => {
          pending--;
          settle();
        },
        onError: () => {
          failed = true;
          pending--;
          settle();
        },
      };
      return owner ? { ...callbacks, owner } : callbacks;
    };
    const { evolu } = db;
    try {
      build({
        insert: (table, values) => evolu.insert(table, values, options()).id,
        update: (table, values) => void evolu.update(table, values, options()),
        upsert: (table, values) => void evolu.upsert(table, values, options()),
      });
    } catch {
      // Мутация, не прошедшая проверку размера, бросает до сохранения.
      failed = true;
    }
    built = true;
    settle();
  });
}

// ---------------------------------------------------------------------------
// Пространства
// ---------------------------------------------------------------------------

export type SpaceInfo = {
  readonly id: SpaceId;
  /** null — основное пространство: его имя берётся из перевода. */
  readonly name: string | null;
  readonly isDefault: boolean;
  readonly trashedAt: string | null;
  /** Ключ, из которого выведен владелец; меняется при очистке корзины. */
  readonly shardKey: string;
  readonly owner: ShardOwner;
};

const DEFAULT_SHARD_KEY = "default";

function shardOwner(db: Database, shardKey: string): ShardOwner {
  return deriveShardOwner(db.appOwner, ["space", shardKey]);
}

/**
 * Детерминированный id: основное пространство одинаково на всех устройствах
 * с этой фразой. Строка в реестре появляется у него только после очистки
 * корзины — в ней лежит ключ нового владельца.
 */
function defaultSpaceId(db: Database): SpaceId {
  return createIdFromString<"Space">("default-space", db.appOwner.id);
}

/**
 * Смена владельцев пространств — по одной на все вкладки. Очистка при запуске
 * другой вкладки иначе стёрла бы нового владельца посреди переноса: до
 * переключения он числится удалённым (см. `emptyTrash`).
 */
const OWNERS_LOCK = "smart-lists-space-owners";
function withOwnersLock<T>(run: () => Promise<T>): Promise<T> {
  return navigator.locks.request(OWNERS_LOCK, run) as Promise<T>;
}

/**
 * Время вкладкам перейти на нового владельца до стирания прежнего. Без него
 * другая вкладка успевала записать правку уже стёртому владельцу, и та
 * пропадала (ловит E2E `spaces.e2e.ts`), а экран мог на миг опустеть.
 */
const HANDOVER_MS = 500;

export function createSpacesStore(db: Database) {
  const { evolu, appOwner } = db;

  const spacesQuery = createQuery((q) =>
    q
      .selectFrom("space")
      .select(["id", "name", "shardKey", "trashedAt", "isDeleted", "createdAt"])
      .where("ownerId", "=", appOwner.id),
  );
  const loadRows = () => evolu.loadQuery(spacesQuery, { cache: false });

  /** Все пространства, включая удалённые в корзину (для корзины и очистки). */
  const loadAll = async (): Promise<SpaceInfo[]> => {
    const rows = await loadRows();
    const defaultId = defaultSpaceId(db);
    const defaultKey = rows.find((row) => row.id === defaultId)?.shardKey ?? DEFAULT_SHARD_KEY;
    const custom = rows
      .filter(
        (row) =>
          row.id !== defaultId && row.isDeleted !== sqliteTrue && row.name !== null && row.shardKey !== null,
      )
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      .map((row) => ({
        id: row.id,
        name: row.name,
        isDefault: false,
        trashedAt: row.trashedAt,
        shardKey: row.shardKey as string,
        owner: shardOwner(db, row.shardKey as string),
      }));
    return [
      {
        id: defaultId,
        name: null,
        isDefault: true,
        trashedAt: null,
        shardKey: defaultKey,
        owner: shardOwner(db, defaultKey),
      },
      ...custom,
    ];
  };

  const findCustom = async (spaceId: string) =>
    (await loadAll()).find((space) => space.id === spaceId && !space.isDefault) ?? null;

  /** Переносит живое содержимое новому владельцу и стирает прежнего; см. `emptyTrash`. */
  function rewriteWithoutTrash(spaceId: string): Promise<ActionResult> {
    return withOwnersLock(async () => {
      const space = (await loadAll()).find((s) => s.id === spaceId);
      if (!space || space.trashedAt !== null) return fail("notFound");
      const shardKey = ShardKey.orThrow(crypto.randomUUID());
      const target: SpaceInfo = { ...space, shardKey, owner: shardOwner(db, shardKey) };

      let leftoverId = "" as SpaceId;
      const prepared = await commit(db, null, (w) => {
        leftoverId = w.insert("space", {
          // Имя обязательно по схеме; строка удалена и нигде не видна.
          name: SpaceName.orThrow("-"),
          shardKey,
          trashedAt: null,
        }) as SpaceId;
        w.update("space", { id: leftoverId, isDeleted: sqliteTrue });
      });
      if (!prepared.success) return prepared;

      const source = createSpaceStore(db, space);
      const read = async () => toBackupSpace(space, withoutTrash(await source.backupRows()));
      const content = await read();
      const abort = async (error: string) => {
        await evolu.deleteOwner(target.owner);
        return fail(error);
      };
      const copied = await createSpaceStore(db, target).importContent(content, { keepIds: true });
      if (!copied.success) return abort("storageFailed");

      // Правка из другой вкладки во время переноса в копию не попала:
      // потерять её хуже, чем попросить повторить.
      const latest = (await loadAll()).find((s) => s.id === spaceId);
      const unchanged =
        latest?.shardKey === space.shardKey &&
        latest.trashedAt === null &&
        JSON.stringify(await read()) === JSON.stringify(content);
      if (!unchanged) return abort("changedMeanwhile");

      const switched = await commit(db, null, (w) => {
        w.update("space", { id: space.id, shardKey });
        w.update("space", { id: leftoverId, shardKey: ShardKey.orThrow(space.shardKey) });
      });
      if (!switched.success) return abort("storageFailed");

      await new Promise((resolve) => setTimeout(resolve, HANDOVER_MS));
      const erased = await evolu.deleteOwner(space.owner);
      // Пространство уже переключено; прежнего владельца дотрёт запуск.
      return erased.ok ? ok : fail("erasePending");
    });
  }

  return {
    /** Запрос реестра — для подписки на изменения (`useSpaces`). */
    query: spacesQuery,

    /** Пространства, видимые пользователю: основное первым, затем по дате. */
    async list(): Promise<SpaceInfo[]> {
      return (await loadAll()).filter((space) => space.trashedAt === null);
    },

    async get(spaceId: string): Promise<SpaceInfo | null> {
      return (await loadAll()).find((space) => space.id === spaceId) ?? null;
    },

    async create(name: string): Promise<CreateResult> {
      const parsed = parse(SpaceName, name);
      if ("error" in parsed) return fail(parsed.error);
      let id = "";
      const result = await commit(db, null, (w) => {
        id = w.insert("space", {
          name: parsed.value,
          // Случайный ключ, а не id строки: владелец выводится из ключа, и
          // так его нельзя подобрать, зная только id пространства.
          shardKey: ShardKey.orThrow(crypto.randomUUID()),
          trashedAt: null,
        });
      });
      return result.success ? { ...result, id } : result;
    },

    async rename(spaceId: string, name: string): Promise<ActionResult> {
      const parsed = parse(SpaceName, name);
      if ("error" in parsed) return fail(parsed.error);
      const space = await findCustom(spaceId);
      if (!space || space.trashedAt !== null) return fail("notFound");
      return commit(db, null, (w) => w.update("space", { id: space.id, name: parsed.value }));
    },

    /** В корзину на 30 дней. Основное пространство удалить нельзя. */
    async trash(spaceId: string): Promise<ActionResult> {
      const space = await findCustom(spaceId);
      if (!space || space.trashedAt !== null) return fail("notFound");
      return commit(db, null, (w) =>
        w.update("space", { id: space.id, trashedAt: nowIso() }),
      );
    },

    async restore(spaceId: string): Promise<ActionResult> {
      const space = await findCustom(spaceId);
      if (!space || space.trashedAt === null) return fail("notFound");
      return commit(db, null, (w) => w.update("space", { id: space.id, trashedAt: null }));
    },

    /** Пространства в корзине — для экрана корзины. */
    async trashed(): Promise<SpaceInfo[]> {
      return (await loadAll()).filter((space) => space.trashedAt !== null);
    },

    /**
     * Окончательно удаляет пространство из корзины: строку реестра помечает
     * удалённой и стирает данные владельца с устройства вместе с историей.
     */
    async deleteForever(spaceId: string): Promise<ActionResult> {
      const space = await findCustom(spaceId);
      if (!space || space.trashedAt === null) return fail("notFound");
      const marked = await commit(db, null, (w) =>
        w.update("space", { id: space.id, isDeleted: sqliteTrue }),
      );
      if (!marked.success) return marked;
      // Ошибку стирания повторит очистка при следующем запуске: строка уже
      // помечена удалённой, а `purgeExpired` дочищает такие.
      await evolu.deleteOwner(space.owner);
      return { success: true };
    },

    /**
     * Окончательно удаляет пространства, пролежавшие в корзине 30 дней:
     * строку реестра помечает удалённой, а данные владельца стирает с
     * устройства вместе с историей Evolu.
     */
    purgeExpired(now = new Date()): Promise<number> {
      return withOwnersLock(async () => {
        const rows = await loadRows();
        let purged = 0;
        for (const row of rows) {
          if (row.shardKey === null) continue;
          const expired = row.isDeleted !== sqliteTrue && isTrashExpired(row.trashedAt, now);
          if (!expired && row.isDeleted !== sqliteTrue) continue;
          if (expired) {
            const marked = await commit(db, null, (w) =>
              w.update("space", { id: row.id, isDeleted: sqliteTrue }),
            );
            if (!marked.success) continue;
          }
          // Повторно для уже удалённых: строка могла прийти удалённой с
          // другого устройства, а данные владельца здесь ещё лежат.
          const deleted = await evolu.deleteOwner(shardOwner(db, row.shardKey));
          if (deleted.ok && expired) purged++;
        }
        return purged;
      });
    },

    /**
     * Очищает корзину по-настоящему: стирает с устройства удалённое в этом
     * пространстве, прежние версии его заметок и все пространства из корзины.
     *
     * Evolu стирает данные только целиком у владельца, поэтому нынешнее
     * содержимое переписывается новому владельцу, а прежний удаляется. id
     * пространства, списков и записей остаются: адреса и настройки вида
     * продолжают работать.
     *
     * Устойчивость к сбою держит служебная строка реестра, помеченная
     * удалённой: её владельца стирает `purgeExpired` при каждом запуске. До
     * переключения в ней ключ нового владельца (сбой оставит прежнее
     * пространство и уберёт недописанную копию), а той же транзакцией, что
     * переключает пространство, в неё ложится ключ прежнего.
     */
    async emptyTrash(spaceId: string): Promise<ActionResult> {
      const result = await rewriteWithoutTrash(spaceId);
      if (!result.success && result.error !== "erasePending") return result;
      for (const space of await this.trashed()) {
        const deleted = await this.deleteForever(space.id);
        if (!deleted.success) return deleted;
      }
      return result;
    },
  };
}

const nowIso = () => DateIso.orThrow(new Date().toISOString());

// ---------------------------------------------------------------------------
// Содержимое пространства
// ---------------------------------------------------------------------------

function present<T>(value: T | null): value is T {
  return value !== null;
}

export function createSpaceStore(db: Database, space: SpaceInfo) {
  const { evolu } = db;
  const owner = space.owner;
  const write = (build: (writer: Writer) => void) => commit(db, owner, build);

  const queries = {
    lists: createQuery((q) =>
      q
        .selectFrom("list")
        .select(["id", "spaceId", "title", "note", "noteRev", "trashedAt", "isDeleted", "createdAt"])
        .where("ownerId", "=", owner.id),
    ),
    items: createQuery((q) =>
      q
        .selectFrom("item")
        .select([
          "id",
          "listId",
          "parentId",
          "name",
          "status",
          "statusText",
          "note",
          "noteRev",
          "position",
          "trashedAt",
          "isDeleted",
        ])
        .where("ownerId", "=", owner.id),
    ),
    groups: createQuery((q) =>
      q
        .selectFrom("listGroup")
        .select(["id", "name", "position", "trashedAt", "isDeleted"])
        .where("ownerId", "=", owner.id),
    ),
    memberships: createQuery((q) =>
      q
        .selectFrom("membership")
        .select(["id", "groupId", "listId", "position", "isDeleted"])
        .where("ownerId", "=", owner.id),
    ),
  };

  /**
   * Строки пространства в виде для правил. Строка, у которой ещё нет
   * обязательных полей, пропускается: при синхронизации изменения одного
   * пакета приезжают по отдельности, и половина строки — это ещё не строка.
   */
  async function loadRows(): Promise<SpaceRows> {
    const [lists, items, groups, memberships] = await Promise.all([
      evolu.loadQuery(queries.lists, { cache: false }),
      evolu.loadQuery(queries.items, { cache: false }),
      evolu.loadQuery(queries.groups, { cache: false }),
      evolu.loadQuery(queries.memberships, { cache: false }),
    ]);
    return {
      lists: lists
        .map((r): ListRow | null =>
          r.title === null
            ? null
            : {
                id: r.id,
                title: r.title,
                note: r.note,
                noteRev: r.noteRev,
                trashedAt: r.trashedAt,
                isDeleted: r.isDeleted,
                createdAt: r.createdAt,
              },
        )
        .filter(present),
      items: items
        .map((r): ItemRow | null =>
          r.listId === null || r.name === null || r.position === null || r.status === null
            ? null
            : {
                id: r.id,
                listId: r.listId,
                parentId: r.parentId,
                name: r.name,
                status: r.status,
                statusText: r.statusText,
                note: r.note,
                noteRev: r.noteRev,
                position: r.position,
                trashedAt: r.trashedAt,
                isDeleted: r.isDeleted,
              },
        )
        .filter(present),
      groups: groups
        .map((r): GroupRow | null =>
          r.name === null || r.position === null
            ? null
            : { id: r.id, name: r.name, position: r.position, trashedAt: r.trashedAt, isDeleted: r.isDeleted },
        )
        .filter(present),
      memberships: memberships
        .map((r): MembershipRow | null =>
          r.groupId === null || r.listId === null || r.position === null
            ? null
            : { id: r.id, groupId: r.groupId, listId: r.listId, position: r.position, isDeleted: r.isDeleted },
        )
        .filter(present),
    };
  }

  const isAlive = (row: { isDeleted?: number | null }) => !row.isDeleted;
  const activeList = (rows: SpaceRows, listId: string) =>
    rows.lists.find((l) => l.id === listId && isAlive(l) && l.trashedAt === null) ?? null;
  const activeGroup = (rows: SpaceRows, groupId: string) =>
    rows.groups.find((g) => g.id === groupId && isAlive(g) && g.trashedAt === null) ?? null;

  /**
   * Видимая запись и её контекст. Запись в корзине, запись удалённого списка
   * и подпункт удалённого родителя считаются отсутствующими: менять их можно
   * только после восстановления.
   */
  function locateItem(rows: SpaceRows, itemId: string) {
    const item = rows.items.find((i) => i.id === itemId && isAlive(i) && i.trashedAt === null);
    if (!item) return null;
    const parent =
      item.parentId === null
        ? null
        : (rows.items.find((i) => i.id === item.parentId && isAlive(i) && i.trashedAt === null) ?? null);
    if (item.parentId !== null && (!parent || parent.parentId !== null)) return null;
    const listId = parent ? parent.listId : item.listId;
    const list = activeList(rows, listId);
    if (!list) return null;
    const siblings = parent ? activeChildren(rows.items, parent.id) : activeTopLevel(rows.items, listId);
    return { item, parent, list, siblings };
  }

  const lastKey = (rows: readonly { position: string; id: string }[]) =>
    [...rows].sort(compareByOrder).at(-1)?.position ?? null;
  const firstKey = (rows: readonly { position: string; id: string }[]) =>
    [...rows].sort(compareByOrder).at(0)?.position ?? null;

  /** Ключ между соседями. Соседи обязаны быть среди переданных строк. */
  function keyBetweenNeighbours(
    siblings: readonly { id: string; position: string }[],
    movingId: string,
    previousId: string | null,
    nextId: string | null,
  ): string | null {
    const others = siblings.filter((s) => s.id !== movingId);
    const previous = previousId === null ? null : others.find((s) => s.id === previousId);
    const next = nextId === null ? null : others.find((s) => s.id === nextId);
    if (previous === undefined || next === undefined) return null;
    return keyBetween(previous?.position ?? null, next?.position ?? null);
  }

  async function saveNote(
    table: "list" | "item",
    id: ListId | ItemId,
    current: { note: string | null; noteRev: string | null },
    note: string,
    expectedRev: string | null,
  ): Promise<NoteActionResult> {
    const parsed = parseNote(note);
    if ("error" in parsed) return fail(parsed.error);
    // Защита от параллельной правки в двух вкладках одного устройства —
    // тот же контракт, что `noteVersion` в облачной версии. Конфликт двух
    // устройств при синхронизации разрешает Evolu (поздняя правка), а
    // проигравшая версия видна в истории.
    if ((current.noteRev ?? null) !== expectedRev) {
      return {
        success: false,
        error: "noteConflict",
        currentNote: current.note,
        currentRev: current.noteRev,
      };
    }
    if (parsed.value === current.note) {
      return { success: true, note: current.note, noteRev: current.noteRev };
    }
    const rev = newRev();
    const values = { note: parsed.value, noteRev: rev, noteBaseRev: current.noteRev as typeof rev | null };
    const result =
      table === "list"
        ? await write((w) => w.update("list", { id: id as ListId, ...values }))
        : await write((w) => w.update("item", { id: id as ItemId, ...values }));
    return result.success ? { success: true, note: parsed.value, noteRev: rev } : result;
  }

  async function loadNoteHistory(table: "list" | "item", id: string): Promise<NoteHistoryEntry[]> {
    const rows = await evolu.loadQuery(
      createQuery((q) =>
        q
          .selectFrom("evolu_history")
          .select(["column", "timestamp", "value"])
          .where("ownerId", "=", ownerIdToOwnerIdBytes(owner.id))
          .where("table", "=", table)
          .where("id", "=", idToIdBytes(id as Id))
          .where("column", "in", ["note", "noteRev", "noteBaseRev"]),
      ),
      { cache: false },
    );
    // Поля одной правки записаны одной мутацией и делят её метку времени.
    const byTimestamp = new Map<string, { at: string; note: string | null; rev: string | null; baseRev: string | null }>();
    for (const row of rows) {
      const key = bytesToHex(row.timestamp);
      const entry = byTimestamp.get(key) ?? {
        at: new Date(timestampBytesToTimestamp(row.timestamp).millis).toISOString(),
        note: null,
        rev: null,
        baseRev: null,
      };
      const value = typeof row.value === "string" ? row.value : null;
      if (row.column === "note") entry.note = value;
      if (row.column === "noteRev") entry.rev = value;
      if (row.column === "noteBaseRev") entry.baseRev = value;
      byTimestamp.set(key, entry);
    }
    return markNoteHistory(
      [...byTimestamp.entries()]
        .filter(([, entry]) => entry.rev !== null)
        .map(([key, entry]) => ({ ...entry, timestamp: key })),
    );
  }

  /** Копирует видимые подпункты к новому родителю, сохраняя их порядок. */
  function copyChildren(w: Writer, rows: SpaceRows, fromParentId: string, toParentId: ItemId, listId: ListId) {
    for (const child of activeChildren(rows.items, fromParentId)) {
      w.insert("item", {
        listId,
        parentId: toParentId,
        name: ItemName.orThrow(child.name),
        status: child.status,
        statusText: child.statusText === null ? null : StatusText.orThrow(child.statusText),
        note: child.note === null ? null : Note.orThrow(child.note),
        noteRev: child.note === null ? null : newRev(),
        noteBaseRev: null,
        position: OrderKey.orThrow(child.position),
        trashedAt: null,
      });
    }
  }

  return {
    space,
    queries,

    /**
     * Строки пространства для резервной копии: всё, кроме окончательно
     * удалённого, вместе с корзиной.
     */
    async backupRows(): Promise<SpaceRows> {
      const rows = await loadRows();
      return {
        lists: rows.lists.filter(isAlive),
        items: rows.items.filter(isAlive),
        groups: rows.groups.filter(isAlive),
        memberships: rows.memberships.filter(isAlive),
      };
    },

    /**
     * Заполняет пустое пространство содержимым проверенной копии
     * (`backup/format.ts`): новые id, связи по `ref`.
     *
     * Списки пишутся по одному, от старых к новым: порядок списков в
     * интерфейсе задаёт время создания строки (системное поле Evolu, задать
     * его нельзя), поэтому каждый следующий список создаётся позже
     * предыдущего. Записи списка — в том же пакете, что и сам список.
     *
     * `keepIds` — при очистке корзины: `ref` здесь прежние id, и они
     * сохраняются. Для файла копии нельзя: там `ref` — недоверенные строки.
     */
    async importContent(content: BackupSpace, { keepIds = false } = {}): Promise<ActionResult> {
      const put = <T extends "list" | "item" | "listGroup">(
        w: Writer,
        table: T,
        ref: string,
        values: Insert<T>,
      ): string => {
        if (!keepIds) return w.insert(table, values);
        w.upsert(table, { ...values, id: ref } as unknown as Upsert<T>);
        return ref;
      };
      const listIds = new Map<string, ListId>();
      const itemsByList = new Map<string, BackupSpace["items"]>();
      for (const item of content.items) {
        itemsByList.set(item.listRef, [...(itemsByList.get(item.listRef) ?? []), item]);
      }
      for (const list of content.lists) {
        await nextMillisecond();
        const result = await write((w) => {
          const listId = put(w, "list", list.ref, {
            spaceId: space.id,
            title: ListTitle.orThrow(list.title),
            note: list.note === null ? null : Note.orThrow(list.note),
            noteRev: list.note === null ? null : newRev(),
            noteBaseRev: null,
            trashedAt: list.trashedAt === null ? null : DateIso.orThrow(list.trashedAt),
          }) as ListId;
          listIds.set(list.ref, listId);
          const items = itemsByList.get(list.ref) ?? [];
          const itemIds = new Map<string, ItemId>();
          // Родители раньше подпунктов: подпункту нужен новый id родителя.
          for (const item of [...items].sort((a, b) => Number(a.parentRef !== null) - Number(b.parentRef !== null))) {
            const id = put(w, "item", item.ref, {
              listId,
              parentId: item.parentRef === null ? null : (itemIds.get(item.parentRef) ?? null),
              name: ItemName.orThrow(item.name),
              status: item.status,
              statusText: item.statusText === null ? null : StatusText.orThrow(item.statusText),
              note: item.note === null ? null : Note.orThrow(item.note),
              noteRev: item.note === null ? null : newRev(),
              noteBaseRev: null,
              position: OrderKey.orThrow(item.position),
              trashedAt: item.trashedAt === null ? null : DateIso.orThrow(item.trashedAt),
            }) as ItemId;
            itemIds.set(item.ref, id);
          }
        });
        if (!result.success) return result;
      }
      return write((w) => {
        const groupIds = new Map<string, GroupId>();
        for (const group of content.groups) {
          groupIds.set(
            group.ref,
            put(w, "listGroup", group.ref, {
              spaceId: space.id,
              name: GroupName.orThrow(group.name),
              position: OrderKey.orThrow(group.position),
              trashedAt: group.trashedAt === null ? null : DateIso.orThrow(group.trashedAt),
            }) as GroupId,
          );
        }
        for (const membership of content.memberships) {
          const groupId = groupIds.get(membership.groupRef);
          const listId = listIds.get(membership.listRef);
          if (!groupId || !listId) continue;
          w.upsert("membership", {
            id: membershipId(groupId, listId),
            groupId,
            listId,
            position: OrderKey.orThrow(membership.position),
          });
        }
      });
    },

    /** Всё видимое в пространстве. */
    async view(): Promise<SpaceView> {
      return buildSpaceView(await loadRows());
    },

    async trash(): Promise<TrashEntry[]> {
      return buildTrash(await loadRows());
    },

    // ---- Списки ----

    async createList(input: { title: string; groupId?: string | null }): Promise<CreateResult> {
      const title = parse(ListTitle, input.title);
      if ("error" in title) return fail(title.error);
      const rows = await loadRows();
      if (rows.lists.filter((l) => isAlive(l) && l.trashedAt === null).length >= MAX_LISTS_PER_SPACE) {
        return fail("listLimitReached");
      }
      const group = input.groupId ? activeGroup(rows, input.groupId) : null;
      if (input.groupId && !group) return fail("notFound");
      let id = "";
      const result = await write((w) => {
        id = w.insert("list", {
          spaceId: space.id,
          title: title.value,
          note: null,
          noteRev: null,
          noteBaseRev: null,
          trashedAt: null,
        });
        if (group) {
          // Новый список встаёт первым в группе — как в облачной версии и
          // как его оптимистично показывает интерфейс.
          const members = rows.memberships.filter((m) => isAlive(m) && m.groupId === group.id);
          w.upsert("membership", {
            id: membershipId(group.id, id),
            groupId: group.id as GroupId,
            listId: id as ListId,
            position: OrderKey.orThrow(keyBetween(null, firstKey(members))),
          });
        }
      });
      return result.success ? { ...result, id } : result;
    },

    async renameList(listId: string, title: string): Promise<ActionResult> {
      const parsed = parse(ListTitle, title);
      if ("error" in parsed) return fail(parsed.error);
      const list = activeList(await loadRows(), listId);
      if (!list) return fail("notFound");
      return write((w) => w.update("list", { id: list.id as ListId, title: parsed.value }));
    },

    async updateListNote(listId: string, note: string, expectedRev: string | null): Promise<NoteActionResult> {
      const list = activeList(await loadRows(), listId);
      if (!list) return fail("notFound");
      return saveNote("list", list.id as ListId, list, note, expectedRev);
    },

    /** В корзину; записи списка уходят вместе с ним без отдельной отметки. */
    async deleteList(listId: string): Promise<ActionResult> {
      const list = activeList(await loadRows(), listId);
      if (!list) return fail("notFound");
      return write((w) => w.update("list", { id: list.id as ListId, trashedAt: nowIso() }));
    },

    // ---- Записи ----

    async addItem(listId: string, itemName: string, parentItemId: string | null = null): Promise<CreateResult> {
      const name = parse(ItemName, itemName);
      if ("error" in name) return fail(name.error);
      const rows = await loadRows();
      let targetListId = listId;
      let siblings: ItemRow[];
      if (parentItemId !== null) {
        const parent = locateItem(rows, parentItemId);
        if (!parent) return fail("notFound");
        // Вложенность ровно одна: подпункт не может стать родителем.
        if (parent.parent !== null) return fail("subItem");
        if (parent.list.id !== listId) return fail("notFound");
        siblings = activeChildren(rows.items, parent.item.id);
        if (siblings.length >= MAX_SUB_ITEMS_PER_ITEM) return fail("subItemLimitReached");
        targetListId = parent.list.id;
      } else {
        if (!activeList(rows, listId)) return fail("notFound");
        siblings = activeTopLevel(rows.items, listId);
        if (siblings.length >= MAX_ITEMS_PER_LIST) return fail("itemLimitReached");
      }
      let id = "";
      const result = await write((w) => {
        id = w.insert("item", {
          listId: targetListId as ListId,
          parentId: parentItemId as ItemId | null,
          name: name.value,
          status: "NOT_STARTED",
          statusText: null,
          note: null,
          noteRev: null,
          noteBaseRev: null,
          position: OrderKey.orThrow(keyBetween(lastKey(siblings), null)),
          trashedAt: null,
        });
      });
      return result.success ? { ...result, id } : result;
    },

    async renameItem(itemId: string, itemName: string): Promise<ActionResult> {
      const parsed = parse(ItemName, itemName);
      if ("error" in parsed) return fail(parsed.error);
      const found = locateItem(await loadRows(), itemId);
      if (!found) return fail("notFound");
      return write((w) => w.update("item", { id: found.item.id as ItemId, name: parsed.value }));
    },

    async updateItemState(itemId: string, statusText: string): Promise<ActionResult> {
      const trimmed = statusText.trim();
      const parsed = trimmed === "" ? { value: null } : parse(StatusText, trimmed);
      if ("error" in parsed) return fail(parsed.error);
      const found = locateItem(await loadRows(), itemId);
      if (!found) return fail("notFound");
      return write((w) => w.update("item", { id: found.item.id as ItemId, statusText: parsed.value }));
    },

    async updateItemNote(itemId: string, note: string, expectedRev: string | null): Promise<NoteActionResult> {
      const found = locateItem(await loadRows(), itemId);
      if (!found) return fail("notFound");
      return saveNote("item", found.item.id as ItemId, found.item, note, expectedRev);
    },

    /**
     * Статус записи. Для пункта с подпунктами — как в облачной версии:
     * статус расходится на подпункты, но «в работе» и «отложено» не
     * снимают отметку с уже выполненных.
     */
    async setItemStatus(itemId: string, status: ItemStatus): Promise<ActionResult> {
      if (!ITEM_STATUSES.includes(status)) return fail("validationError");
      const rows = await loadRows();
      const found = locateItem(rows, itemId);
      if (!found) return fail("notFound");
      const children = found.parent === null ? activeChildren(rows.items, found.item.id) : [];
      return write((w) => {
        w.update("item", { id: found.item.id as ItemId, status });
        for (const child of children) {
          if ((status === "IN_PROGRESS" || status === "DEFERRED") && child.status === "COMPLETED") continue;
          w.update("item", { id: child.id as ItemId, status });
        }
      });
    },

    /** Инвертирует переданное текущее значение отметки, как облачная версия. */
    async toggleItem(itemId: string, isCompleted: boolean): Promise<ActionResult> {
      const rows = await loadRows();
      const found = locateItem(rows, itemId);
      if (!found) return fail("notFound");
      const status: ItemStatus = isCompleted ? "NOT_STARTED" : "COMPLETED";
      const children = found.parent === null ? activeChildren(rows.items, found.item.id) : [];
      return write((w) => {
        w.update("item", { id: found.item.id as ItemId, status });
        for (const child of children) w.update("item", { id: child.id as ItemId, status });
      });
    },

    /** В корзину; подпункты уходят вместе с пунктом без отдельной отметки. */
    async deleteItem(itemId: string): Promise<ActionResult> {
      const found = locateItem(await loadRows(), itemId);
      if (!found) return fail("notFound");
      return write((w) => w.update("item", { id: found.item.id as ItemId, trashedAt: nowIso() }));
    },

    /** Перемещение между соседями одного уровня. null — край. */
    async moveItem(itemId: string, previousItemId: string | null, nextItemId: string | null): Promise<ActionResult> {
      const found = locateItem(await loadRows(), itemId);
      if (!found) return fail("notFound");
      const key = keyBetweenNeighbours(found.siblings, found.item.id, previousItemId, nextItemId);
      if (key === null) return fail("stale");
      return write((w) => w.update("item", { id: found.item.id as ItemId, position: OrderKey.orThrow(key) }));
    },

    /**
     * Перенос или копия пункта с подпунктами в конец другого списка этого
     * же пространства. Подпункт отдельно не переносится.
     */
    async moveItemToList(itemId: string, targetListId: string, mode: "move" | "copy"): Promise<ActionResult> {
      if (mode !== "move" && mode !== "copy") return fail("validationError");
      const rows = await loadRows();
      const found = locateItem(rows, itemId);
      if (!found) return fail("notFound");
      if (found.parent !== null) return fail("subItem");
      const target = activeList(rows, targetListId);
      if (!target) return fail("notFound");
      if (target.id === found.list.id) return fail("sameList");
      const targetItems = activeTopLevel(rows.items, target.id);
      if (targetItems.length >= MAX_ITEMS_PER_LIST) return fail("itemLimitReached");
      const position = OrderKey.orThrow(keyBetween(lastKey(targetItems), null));
      const item = found.item;
      if (mode === "move") {
        return write((w) => {
          w.update("item", { id: item.id as ItemId, listId: target.id as ListId, position });
          // listId подпунктов обновляется для согласованности; видимость от
          // него не зависит — подпункт всегда показывается у родителя.
          for (const child of rows.items.filter((c) => c.parentId === item.id && isAlive(c))) {
            w.update("item", { id: child.id as ItemId, listId: target.id as ListId });
          }
        });
      }
      return write((w) => {
        const copyId = w.insert("item", {
          listId: target.id as ListId,
          parentId: null,
          name: ItemName.orThrow(item.name),
          status: item.status,
          statusText: item.statusText === null ? null : StatusText.orThrow(item.statusText),
          note: item.note === null ? null : Note.orThrow(item.note),
          noteRev: item.note === null ? null : newRev(),
          noteBaseRev: null,
          position,
          trashedAt: null,
        }) as ItemId;
        copyChildren(w, rows, item.id, copyId, target.id as ListId);
      });
    },

    // ---- Группы ----

    async createGroup(name: string): Promise<CreateResult> {
      const parsed = parse(GroupName, name);
      if ("error" in parsed) return fail(parsed.error);
      const rows = await loadRows();
      const groups = rows.groups.filter((g) => isAlive(g) && g.trashedAt === null);
      if (groups.length >= MAX_GROUPS_PER_SPACE) return fail("groupLimitReached");
      let id = "";
      const result = await write((w) => {
        id = w.insert("listGroup", {
          spaceId: space.id,
          name: parsed.value,
          position: OrderKey.orThrow(keyBetween(lastKey(groups), null)),
          trashedAt: null,
        });
      });
      return result.success ? { ...result, id } : result;
    },

    async renameGroup(groupId: string, name: string): Promise<ActionResult> {
      const parsed = parse(GroupName, name);
      if ("error" in parsed) return fail(parsed.error);
      const group = activeGroup(await loadRows(), groupId);
      if (!group) return fail("notFound");
      return write((w) => w.update("listGroup", { id: group.id as GroupId, name: parsed.value }));
    },

    async moveGroup(groupId: string, previousGroupId: string | null, nextGroupId: string | null): Promise<ActionResult> {
      const rows = await loadRows();
      const group = activeGroup(rows, groupId);
      if (!group) return fail("notFound");
      const groups = rows.groups.filter((g) => isAlive(g) && g.trashedAt === null);
      const key = keyBetweenNeighbours(groups, group.id, previousGroupId, nextGroupId);
      if (key === null) return fail("stale");
      return write((w) => w.update("listGroup", { id: group.id as GroupId, position: OrderKey.orThrow(key) }));
    },

    async moveListInGroup(
      groupId: string,
      listId: string,
      previousListId: string | null,
      nextListId: string | null,
    ): Promise<ActionResult> {
      const rows = await loadRows();
      if (!activeGroup(rows, groupId) || !activeList(rows, listId)) return fail("notFound");
      const members = rows.memberships
        .filter((m) => isAlive(m) && m.groupId === groupId && activeList(rows, m.listId))
        .map((m) => ({ id: m.listId, position: m.position, membershipId: m.id }));
      const membership = members.find((m) => m.id === listId);
      if (!membership) return fail("notFound");
      const key = keyBetweenNeighbours(members, listId, previousListId, nextListId);
      if (key === null) return fail("stale");
      return write((w) =>
        w.update("membership", { id: membership.membershipId as MembershipId, position: OrderKey.orThrow(key) }),
      );
    },

    /** Группа уходит в корзину; списки остаются на месте. */
    async deleteGroup(groupId: string): Promise<ActionResult> {
      const group = activeGroup(await loadRows(), groupId);
      if (!group) return fail("notFound");
      return write((w) => w.update("listGroup", { id: group.id as GroupId, trashedAt: nowIso() }));
    },

    async addListToGroup(listId: string, groupId: string): Promise<ActionResult> {
      const rows = await loadRows();
      const list = activeList(rows, listId);
      const group = activeGroup(rows, groupId);
      if (!list || !group) return fail("notFound");
      const id = membershipId(group.id, list.id);
      const existing = rows.memberships.find((m) => m.id === id);
      if (existing && isAlive(existing)) return ok;
      const members = rows.memberships.filter((m) => isAlive(m) && m.groupId === group.id);
      return write((w) =>
        w.upsert("membership", {
          id,
          groupId: group.id as GroupId,
          listId: list.id as ListId,
          position: OrderKey.orThrow(keyBetween(lastKey(members), null)),
          isDeleted: sqliteFalse,
        }),
      );
    },

    async removeListFromGroup(listId: string, groupId: string): Promise<ActionResult> {
      const rows = await loadRows();
      const id = membershipId(groupId, listId);
      const existing = rows.memberships.find((m) => m.id === id && isAlive(m));
      if (!existing) return ok;
      return write((w) => w.update("membership", { id, isDeleted: sqliteTrue }));
    },

    // ---- Корзина ----

    /**
     * Возвращает объект из корзины. Пункт возвращается в конец своего
     * списка не сдвигая соседей — у него сохранился ключ порядка. Лимиты
     * проверяются заново: пока объект лежал в корзине, место могли занять.
     */
    async restore(kind: TrashEntry["kind"], id: string): Promise<ActionResult> {
      const rows = await loadRows();
      const entry = buildTrash(rows).find((e) => e.kind === kind && e.id === id);
      if (!entry) return fail("notFound");
      if (kind === "list") {
        if (rows.lists.filter((l) => isAlive(l) && l.trashedAt === null).length >= MAX_LISTS_PER_SPACE) {
          return fail("listLimitReached");
        }
        return write((w) => w.update("list", { id: id as ListId, trashedAt: null }));
      }
      if (kind === "group") {
        if (rows.groups.filter((g) => isAlive(g) && g.trashedAt === null).length >= MAX_GROUPS_PER_SPACE) {
          return fail("groupLimitReached");
        }
        return write((w) => w.update("listGroup", { id: id as GroupId, trashedAt: null }));
      }
      const item = rows.items.find((i) => i.id === id);
      if (!item) return fail("notFound");
      const siblings =
        item.parentId === null
          ? activeTopLevel(rows.items, entry.listId ?? "")
          : activeChildren(rows.items, item.parentId);
      const limit = item.parentId === null ? MAX_ITEMS_PER_LIST : MAX_SUB_ITEMS_PER_ITEM;
      if (siblings.length >= limit) {
        return fail(item.parentId === null ? "itemLimitReached" : "subItemLimitReached");
      }
      return write((w) => w.update("item", { id: id as ItemId, trashedAt: null }));
    },

    /**
     * Окончательное удаление истёкшего из корзины и зависимых строк.
     * Вызывается при запуске; одинаковый результат на всех устройствах
     * делает повтор безопасным.
     */
    async purgeExpired(now = new Date()): Promise<number> {
      const plan = planPurge(await loadRows(), now);
      const total = plan.lists.length + plan.items.length + plan.groups.length + plan.memberships.length;
      if (total === 0) return 0;
      const result = await write((w) => {
        for (const id of plan.lists) w.update("list", { id: id as ListId, isDeleted: sqliteTrue });
        for (const id of plan.items) w.update("item", { id: id as ItemId, isDeleted: sqliteTrue });
        for (const id of plan.groups) w.update("listGroup", { id: id as GroupId, isDeleted: sqliteTrue });
        for (const id of plan.memberships) w.update("membership", { id: id as MembershipId, isDeleted: sqliteTrue });
      });
      return result.success ? total : 0;
    },

    /**
     * Окончательно удаляет объект из корзины, не дожидаясь 30 дней. Строки
     * помечаются удалёнными, как при автоочистке; полностью данные стираются
     * только вместе с пространством.
     */
    async deleteForever(kind: TrashEntry["kind"], id: string): Promise<ActionResult> {
      const plan = planDeleteForever(await loadRows(), kind, id);
      const total = plan.lists.length + plan.items.length + plan.groups.length;
      if (total === 0) return fail("notFound");
      return write((w) => {
        for (const id of plan.lists) w.update("list", { id: id as ListId, isDeleted: sqliteTrue });
        for (const id of plan.items) w.update("item", { id: id as ItemId, isDeleted: sqliteTrue });
        for (const id of plan.groups) w.update("listGroup", { id: id as GroupId, isDeleted: sqliteTrue });
        for (const id of plan.memberships) w.update("membership", { id: id as MembershipId, isDeleted: sqliteTrue });
      });
    },

    // ---- История заметок ----

    async noteHistory(kind: "list" | "item", id: string): Promise<NoteHistoryEntry[]> {
      return loadNoteHistory(kind, id);
    },

    /** Возвращает версию заметки — как новую правку поверх текущей. */
    async restoreNoteVersion(
      kind: "list" | "item",
      id: string,
      rev: string,
      expectedRev: string | null,
    ): Promise<NoteActionResult> {
      const rows = await loadRows();
      const current = kind === "list" ? activeList(rows, id) : (locateItem(rows, id)?.item ?? null);
      if (!current) return fail("notFound");
      const version = (await loadNoteHistory(kind, id)).find((v) => v.rev === rev);
      if (!version) return fail("notFound");
      return saveNote(kind, id as ListId | ItemId, current, version.note ?? "", expectedRev);
    },
  };
}

/** Ждёт смены миллисекунды: следующая строка получит более позднее время создания. */
function nextMillisecond(): Promise<void> {
  const start = Date.now();
  return new Promise((resolve) => {
    const check = () => (Date.now() > start ? resolve() : setTimeout(check, 1));
    check();
  });
}

/** Одно размещение на пару (группа, список) на всех устройствах. */
function membershipId(groupId: string, listId: string): MembershipId {
  return createIdFromString<"Membership">(listId, groupId as Id);
}

export type SpacesStore = ReturnType<typeof createSpacesStore>;
export type SpaceStore = ReturnType<typeof createSpaceStore>;
