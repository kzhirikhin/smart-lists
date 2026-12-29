/**
 * Схема локальной базы (Evolu).
 *
 * Разбиение по владельцам:
 * - `space` — реестр пространств пользователя, владелец — AppOwner (фраза
 *   устройства). Основное пространство строки не имеет: оно есть всегда.
 * - всё остальное — содержимое пространства. Его владелец — ShardOwner,
 *   выведенный из AppOwner по ключу пространства. Строки разных владельцев
 *   Evolu хранит раздельно, даже при совпадении id, поэтому каждая мутация
 *   обязана явно назвать владельца (см. `store.ts`).
 *
 * Мягкие состояния:
 * - `trashedAt` — корзина приложения: строка видна в корзине 30 дней и
 *   восстанавливается обнулением поля;
 * - системный `isDeleted` Evolu — окончательное удаление после корзины.
 *   История значений у Evolu при этом остаётся до удаления всего
 *   пространства (это принятое решение, см. docs/local-first-plan.md).
 *
 * Лимиты длины совпадают с текущим приложением (`src/lib/validations.ts`,
 * `src/lib/notes.ts`), чтобы перенос данных экспортом не упирался в них.
 */

import {
  DateIso,
  NonEmptyTrimmedString,
  SqliteBoolean,
  String,
  id,
  maxLength,
  nullOr,
  union,
} from "@evolu/common";

export const SpaceId = id("Space");
export type SpaceId = typeof SpaceId.Output;
export const ListId = id("List");
export type ListId = typeof ListId.Output;
export const ItemId = id("Item");
export type ItemId = typeof ItemId.Output;
export const GroupId = id("Group");
export type GroupId = typeof GroupId.Output;
export const MembershipId = id("Membership");
export type MembershipId = typeof MembershipId.Output;

export const MAX_NOTE_LENGTH = 4000;

export const SpaceName = maxLength(50)(NonEmptyTrimmedString);
export const ListTitle = maxLength(50)(NonEmptyTrimmedString);
export const GroupName = maxLength(50)(NonEmptyTrimmedString);
export const ItemName = maxLength(200)(NonEmptyTrimmedString);
export const StatusText = maxLength(120)(String);
export const Note = maxLength(MAX_NOTE_LENGTH)(String);
/** Дробный ключ порядка (см. `order.ts`). Длина ограничена с запасом. */
export const OrderKey = maxLength(200)(NonEmptyTrimmedString);
/** Случайный идентификатор правки заметки (см. `notes.ts`). */
export const NoteRev = maxLength(40)(String);
/** Ключ, из которого выводится владелец пространства. */
export const ShardKey = maxLength(40)(NonEmptyTrimmedString);
/** Какие правки попали в копию при очистке корзины; формат — в `edits-seen.ts`. */
export const EditsSeen = maxLength(16_000)(String);

export const ITEM_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "DEFERRED", "COMPLETED"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export const Status = union(...ITEM_STATUSES);

export const Schema = {
  space: {
    id: SpaceId,
    name: SpaceName,
    shardKey: ShardKey,
    trashedAt: nullOr(DateIso),
    /** Включена ли синхронизация. Общая для всех устройств с этой фразой. */
    synced: nullOr(SqliteBoolean),
    /** Только у удалённой строки, списывающей прежнего владельца. */
    seen: nullOr(EditsSeen),
  },
  list: {
    id: ListId,
    spaceId: SpaceId,
    title: ListTitle,
    note: nullOr(Note),
    noteRev: nullOr(NoteRev),
    noteBaseRev: nullOr(NoteRev),
    trashedAt: nullOr(DateIso),
  },
  item: {
    id: ItemId,
    listId: ListId,
    parentId: nullOr(ItemId),
    name: ItemName,
    status: Status,
    statusText: nullOr(StatusText),
    note: nullOr(Note),
    noteRev: nullOr(NoteRev),
    noteBaseRev: nullOr(NoteRev),
    position: OrderKey,
    trashedAt: nullOr(DateIso),
  },
  listGroup: {
    id: GroupId,
    spaceId: SpaceId,
    name: GroupName,
    position: OrderKey,
    trashedAt: nullOr(DateIso),
  },
  membership: {
    id: MembershipId,
    groupId: GroupId,
    listId: ListId,
    position: OrderKey,
  },
} as const;

export type AppSchema = typeof Schema;
