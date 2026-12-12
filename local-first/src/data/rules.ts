/**
 * Чистые правила данных: что видно, что в корзине, что пора удалить
 * окончательно, какой статус у родителя, какие версии заметки проиграли.
 *
 * Здесь нет Evolu и браузера — только строки, как их отдаёт запрос. Так
 * правила проверяются юнит-тестами, а `store.ts` остаётся тонким слоем
 * чтения и записи.
 *
 * Общий принцип: всё, что можно вывести при чтении, выводится, а не
 * хранится. Статус родителя, «подпункт в корзине вместе с родителем»,
 * «записи списка в корзине вместе со списком» — производные. Поэтому
 * подпункт, добавленный на другом устройстве к уже удалённому родителю,
 * сам оказывается в корзине: хранить для этого ничего не нужно.
 */

import { compareByOrder } from "./order";
import type { ItemStatus } from "./schema";

export const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Структурные потолки — те же, что в облачной версии (`src/lib/limits.ts`).
 * Проверяются на устройстве перед записью. Синхронизация двух устройств
 * может их превысить: это не нарушение целостности, а мягкий предел.
 */
export const MAX_LISTS_PER_SPACE = 200;
export const MAX_GROUPS_PER_SPACE = 50;
export const MAX_ITEMS_PER_LIST = 500;
export const MAX_SUB_ITEMS_PER_ITEM = 100;

type Row = { readonly id: string; readonly isDeleted?: number | null };
type Trashable = Row & { readonly trashedAt: string | null };

export type ListRow = Trashable & {
  readonly title: string;
  readonly note: string | null;
  readonly noteRev: string | null;
  readonly createdAt: string;
};

export type ItemRow = Trashable & {
  readonly listId: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly status: ItemStatus;
  readonly statusText: string | null;
  readonly note: string | null;
  readonly noteRev: string | null;
  readonly position: string;
};

export type GroupRow = Trashable & {
  readonly name: string;
  readonly position: string;
};

export type MembershipRow = Row & {
  readonly groupId: string;
  readonly listId: string;
  readonly position: string;
};

export type SpaceRows = {
  readonly lists: readonly ListRow[];
  readonly items: readonly ItemRow[];
  readonly groups: readonly GroupRow[];
  readonly memberships: readonly MembershipRow[];
};

export type ItemView = {
  readonly id: string;
  readonly listId: string;
  readonly parentId: string | null;
  readonly name: string;
  /** Для родителя с подпунктами — производный от них статус. */
  readonly status: ItemStatus;
  readonly statusText: string | null;
  readonly note: string | null;
  readonly noteRev: string | null;
};

export type ListView = {
  readonly id: string;
  readonly title: string;
  readonly note: string | null;
  readonly noteRev: string | null;
  /** Плоский массив: пункт, затем его подпункты, затем следующий пункт. */
  readonly items: readonly ItemView[];
  readonly groupIds: readonly string[];
};

export type GroupView = {
  readonly id: string;
  readonly name: string;
  readonly listIds: readonly string[];
};

export type SpaceView = {
  readonly lists: readonly ListView[];
  readonly groups: readonly GroupView[];
};

const alive = (row: Row) => !row.isDeleted;
const active = (row: Trashable) => alive(row) && row.trashedAt === null;

/** Родитель завершён только целиком; частично сделанный блок уже начат. */
export function deriveParentStatus(children: readonly ItemStatus[]): ItemStatus {
  if (children.length === 0) return "NOT_STARTED";
  const remaining = children.filter((status) => status !== "COMPLETED");
  if (remaining.length === 0) return "COMPLETED";
  if (remaining.every((status) => status === "DEFERRED")) return "DEFERRED";
  return remaining.includes("IN_PROGRESS") || children.includes("COMPLETED")
    ? "IN_PROGRESS"
    : "NOT_STARTED";
}

/** Видимые подпункты: живые, не в корзине, у живого родителя верхнего уровня. */
export function activeChildren(items: readonly ItemRow[], parentId: string): ItemRow[] {
  return items.filter((item) => item.parentId === parentId && active(item)).sort(compareByOrder);
}

/** Видимые пункты верхнего уровня списка. */
export function activeTopLevel(items: readonly ItemRow[], listId: string): ItemRow[] {
  return items
    .filter((item) => item.listId === listId && item.parentId === null && active(item))
    .sort(compareByOrder);
}

/**
 * То, что видит пользователь в пространстве.
 *
 * Подпункт принадлежит родителю, а не своему `listId`: если родителя перенесли
 * в другой список на одном устройстве, а подпункт добавили на другом, подпункт
 * всё равно окажется рядом с родителем.
 */
export function buildSpaceView(rows: SpaceRows): SpaceView {
  const lists = rows.lists
    .filter(active)
    .sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt > b.createdAt ? -1 : 1,
    );
  const listIds = new Set(lists.map((list) => list.id));
  const groups = rows.groups.filter(active).sort(compareByOrder);
  const groupIds = new Set(groups.map((group) => group.id));
  const memberships = rows.memberships
    .filter((m) => alive(m) && groupIds.has(m.groupId) && listIds.has(m.listId))
    .sort(compareByOrder);

  const toView = (item: ItemRow, listId: string, status: ItemStatus): ItemView => ({
    id: item.id,
    listId,
    parentId: item.parentId,
    name: item.name,
    status,
    statusText: item.statusText,
    note: item.note,
    noteRev: item.noteRev,
  });

  return {
    lists: lists.map((list) => {
      const items: ItemView[] = [];
      for (const parent of activeTopLevel(rows.items, list.id)) {
        const children = activeChildren(rows.items, parent.id);
        const status = children.length
          ? deriveParentStatus(children.map((child) => child.status))
          : parent.status;
        items.push(toView(parent, list.id, status));
        for (const child of children) items.push(toView(child, list.id, child.status));
      }
      return {
        id: list.id,
        title: list.title,
        note: list.note,
        noteRev: list.noteRev,
        items,
        groupIds: groups
          .filter((group) => memberships.some((m) => m.groupId === group.id && m.listId === list.id))
          .map((group) => group.id),
      };
    }),
    groups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      listIds: [
        ...new Set(memberships.filter((m) => m.groupId === group.id).map((m) => m.listId)),
      ],
    })),
  };
}

export type TrashEntry = {
  readonly kind: "list" | "item" | "group";
  readonly id: string;
  readonly title: string;
  readonly trashedAt: string;
  readonly expiresAt: string;
  /** Для пункта — список, в котором он лежал. */
  readonly listId: string | null;
  /** Сколько подпунктов или записей вернётся вместе с ним. */
  readonly contains: number;
};

export function trashExpiresAt(trashedAt: string): string {
  return new Date(Date.parse(trashedAt) + TRASH_RETENTION_DAYS * DAY_MS).toISOString();
}

export function isTrashExpired(trashedAt: string | null, now: Date): boolean {
  return trashedAt !== null && Date.parse(trashedAt) + TRASH_RETENTION_DAYS * DAY_MS <= now.getTime();
}

/**
 * Содержимое корзины. Показываются только «верхние» удалённые объекты:
 * пункт удалённого списка или подпункт удалённого родителя вернётся вместе с
 * ним и отдельной строкой не показывается.
 */
export function buildTrash(rows: SpaceRows): TrashEntry[] {
  const entries: TrashEntry[] = [];
  const listById = new Map(rows.lists.filter(alive).map((list) => [list.id, list]));
  const itemById = new Map(rows.items.filter(alive).map((item) => [item.id, item]));

  for (const list of listById.values()) {
    if (list.trashedAt === null) continue;
    entries.push({
      kind: "list",
      id: list.id,
      title: list.title,
      trashedAt: list.trashedAt,
      expiresAt: trashExpiresAt(list.trashedAt),
      listId: null,
      contains: rows.items.filter((item) => alive(item) && item.listId === list.id).length,
    });
  }
  for (const group of rows.groups) {
    if (!alive(group) || group.trashedAt === null) continue;
    entries.push({
      kind: "group",
      id: group.id,
      title: group.name,
      trashedAt: group.trashedAt,
      expiresAt: trashExpiresAt(group.trashedAt),
      listId: null,
      contains: 0,
    });
  }
  for (const item of itemById.values()) {
    if (item.trashedAt === null) continue;
    const parent = item.parentId === null ? null : itemById.get(item.parentId);
    const listId = parent ? parent.listId : item.listId;
    const list = listById.get(listId);
    if (!list || list.trashedAt !== null) continue;
    if (item.parentId !== null && (!parent || parent.trashedAt !== null)) continue;
    entries.push({
      kind: "item",
      id: item.id,
      title: item.name,
      trashedAt: item.trashedAt,
      expiresAt: trashExpiresAt(item.trashedAt),
      listId,
      contains: rows.items.filter((child) => alive(child) && child.parentId === item.id).length,
    });
  }
  return entries.sort((a, b) => (a.trashedAt > b.trashedAt ? -1 : a.trashedAt < b.trashedAt ? 1 : 0));
}

export type PurgePlan = {
  readonly lists: string[];
  readonly items: string[];
  readonly groups: string[];
  readonly memberships: string[];
};

/**
 * Что удалить окончательно: истёкшее в корзине и всё, что от него зависит.
 *
 * Сирота удаляется, только если её контейнер *присутствует* и удалён. Если
 * контейнера просто нет, он может ещё не доехать: изменения одного пакета
 * приходят на другое устройство по отдельности, и пункт иногда появляется
 * раньше своего списка. Удалить его тогда значило бы потерять данные.
 */
export function planPurge(rows: SpaceRows, now: Date): PurgePlan {
  return planRemoval(rows, (row) => isTrashExpired(row.trashedAt, now));
}

/**
 * Окончательное удаление одного объекта из корзины — вместе с тем, что
 * вернулось бы с ним: записями списка, подпунктами пункта, членствами.
 * Пусто, если объекта нет в корзине: живое так не удаляется.
 */
export function planDeleteForever(
  rows: SpaceRows,
  kind: TrashEntry["kind"],
  id: string,
): PurgePlan {
  if (!buildTrash(rows).some((entry) => entry.kind === kind && entry.id === id)) {
    return { lists: [], groups: [], items: [], memberships: [] };
  }
  const source: readonly Trashable[] =
    kind === "list" ? rows.lists : kind === "group" ? rows.groups : rows.items;
  const target = source.find((row) => row.id === id);
  return planRemoval(rows, (row) => row === target);
}

/**
 * Что удалить, если «умирают» строки, отмеченные `dies`, и всё, что от них
 * зависит. Уже удалённые строки тоже тянут за собой зависимые: так
 * подчищается то, что пришло удалённым с другого устройства.
 */
function planRemoval(
  rows: SpaceRows,
  dies: (row: Trashable) => boolean,
): PurgePlan {
  const deadLists = new Set(rows.lists.filter((l) => !alive(l) || dies(l)).map((l) => l.id));
  const deadGroups = new Set(rows.groups.filter((g) => !alive(g) || dies(g)).map((g) => g.id));
  const deadItems = new Set<string>();
  for (const item of rows.items) {
    if (!alive(item) || dies(item) || deadLists.has(item.listId)) {
      deadItems.add(item.id);
    }
  }
  // Второй проход: подпункты умерших родителей (вложенность одна).
  for (const item of rows.items) {
    if (item.parentId !== null && deadItems.has(item.parentId)) deadItems.add(item.id);
  }

  const purge = <T extends Row>(source: readonly T[], dead: (row: T) => boolean) =>
    source.filter((row) => alive(row) && dead(row)).map((row) => row.id);

  return {
    lists: purge(rows.lists, (l) => deadLists.has(l.id)),
    groups: purge(rows.groups, (g) => deadGroups.has(g.id)),
    items: purge(rows.items, (i) => deadItems.has(i.id)),
    memberships: purge(
      rows.memberships,
      (m) => deadGroups.has(m.groupId) || deadLists.has(m.listId),
    ),
  };
}

export type NoteVersion = {
  /** Метка времени Evolu в hex: сравнивается как строка в порядке правок. */
  readonly timestamp: string;
  /** Время правки для показа (ISO). */
  readonly at: string;
  readonly note: string | null;
  readonly rev: string | null;
  readonly baseRev: string | null;
};

export type NoteHistoryEntry = NoteVersion & {
  readonly current: boolean;
  /**
   * Версия проиграла конфликт: её никто не продолжил, и она не текущая.
   * Так бывает, когда два устройства правили одну заметку, не видя друг
   * друга, — победила поздняя правка, а эта осталась только в истории.
   */
  readonly lostInConflict: boolean;
};

/**
 * Размечает историю заметки. Каждая правка хранит свой `rev` и `baseRev` —
 * версию, от которой она отталкивалась. Версия, на которую никто не
 * сослался как на базу и которая не текущая, проиграла конфликт.
 */
export function markNoteHistory(versions: readonly NoteVersion[]): NoteHistoryEntry[] {
  const sorted = [...versions].sort((a, b) =>
    a.timestamp > b.timestamp ? -1 : a.timestamp < b.timestamp ? 1 : 0,
  );
  const bases = new Set(sorted.map((v) => v.baseRev).filter((rev) => rev !== null));
  return sorted.map((version, index) => ({
    ...version,
    current: index === 0,
    lostInConflict: index !== 0 && version.rev !== null && !bases.has(version.rev),
  }));
}

/** Нормализация заметки как в облачной версии: CRLF → LF, пустое → null. */
export function normalizeNote(note: string): string | null {
  const normalized = note.replace(/\r\n?/g, "\n").trim();
  return normalized || null;
}
