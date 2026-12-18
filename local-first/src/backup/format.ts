/**
 * Формат резервной копии: что лежит в файле и как файл проверяется.
 *
 * Файл — недоверенные данные: его могли подменить, повредить или собрать
 * руками. Поэтому импорт принимает только то, что прошло эту проверку
 * целиком: известный формат и версия, типы и длины полей те же, что у
 * схемы базы, ссылки внутри копии сходятся, количества в пределах лимитов.
 * Отказ — на всю копию, а не на отдельные строки: «частично восстановленная»
 * копия хуже понятной ошибки.
 *
 * Идентификаторы базы в копию не попадают: строки связаны локальными
 * ссылками `ref`, а при импорте получают новые id. Так импорт всегда
 * добавляет новые пространства и не может перезаписать существующие.
 * История правок (Evolu) в копию не входит — только текущее состояние и
 * корзина.
 */

import { DateIso } from "@evolu/common";

import {
  GroupName,
  ITEM_STATUSES,
  ItemName,
  ListTitle,
  Note,
  OrderKey,
  SpaceName,
  StatusText,
  type ItemStatus,
} from "@/data/schema";
import { MAX_GROUPS_PER_SPACE, MAX_ITEMS_PER_LIST, MAX_LISTS_PER_SPACE, MAX_SUB_ITEMS_PER_ITEM } from "@/data/rules";

export const BACKUP_FORMAT = "smart-lists-backup";
export const BACKUP_VERSION = 1;

/** Больше этого файл не читается вовсе: защита от случайно выбранного видео. */
export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
/** Пространств в одной копии. */
export const MAX_BACKUP_SPACES = 200;
/**
 * Во сколько раз строк в копии может быть больше лимитов живых данных:
 * корзина хранит удалённое ещё 30 дней сверх них.
 */
const TRASH_ALLOWANCE = 10;

export type BackupList = { ref: string; title: string; note: string | null; trashedAt: string | null };
export type BackupItem = {
  ref: string;
  listRef: string;
  parentRef: string | null;
  name: string;
  status: ItemStatus;
  statusText: string | null;
  note: string | null;
  position: string;
  trashedAt: string | null;
};
export type BackupGroup = { ref: string; name: string; position: string; trashedAt: string | null };
export type BackupMembership = { groupRef: string; listRef: string; position: string };

export type BackupSpace = {
  /** null — основное пространство: имя берётся из перевода при импорте. */
  name: string | null;
  isDefault: boolean;
  trashedAt: string | null;
  /** Списки в порядке создания, от старых к новым: интерфейс показывает новые первыми. */
  lists: BackupList[];
  items: BackupItem[];
  groups: BackupGroup[];
  memberships: BackupMembership[];
};

export type BackupData = { spaces: BackupSpace[] };

export type BackupError =
  | "tooLarge"
  | "notJson"
  | "unknownFormat"
  | "unsupportedVersion"
  | "invalidData"
  | "wrongPassword"
  | "passwordRequired";

type Check<T> = { fromUnknown: (value: unknown) => { ok: true; value: T } | { ok: false; error: unknown } };

class Invalid extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function field<T>(record: Record<string, unknown>, key: string, type: Check<T>): T {
  const result = type.fromUnknown(record[key]);
  if (!result.ok) throw new Invalid(key);
  return result.value;
}

function nullable<T>(record: Record<string, unknown>, key: string, type: Check<T>): T | null {
  return record[key] === null ? null : field(record, key, type);
}

const Ref: Check<string> = {
  fromUnknown: (value) =>
    typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value)
      ? { ok: true, value }
      : { ok: false, error: "ref" },
};
const Status: Check<ItemStatus> = {
  fromUnknown: (value) =>
    (ITEM_STATUSES as readonly unknown[]).includes(value)
      ? { ok: true, value: value as ItemStatus }
      : { ok: false, error: "status" },
};
const Bool: Check<boolean> = {
  fromUnknown: (value) => (typeof value === "boolean" ? { ok: true, value } : { ok: false, error: "bool" }),
};
/** Строковые типы схемы с обрезкой краёв, как при обычном вводе. */
const trimmed = <T>(type: Check<T>): Check<T> => ({
  fromUnknown: (value) => type.fromUnknown(typeof value === "string" ? value.trim() : value),
});

function array(record: Record<string, unknown>, key: string, max: number): unknown[] {
  const value = record[key];
  if (!Array.isArray(value) || value.length > max) throw new Invalid(key);
  return value;
}

function records(values: unknown[]): Record<string, unknown>[] {
  return values.map((value) => {
    if (!isRecord(value)) throw new Invalid("row");
    return value;
  });
}

function uniqueRefs(rows: readonly { ref: string }[]): Set<string> {
  const refs = new Set<string>();
  for (const row of rows) {
    if (refs.has(row.ref)) throw new Invalid("duplicateRef");
    refs.add(row.ref);
  }
  return refs;
}

function parseSpace(raw: Record<string, unknown>): BackupSpace {
  const isDefault = field(raw, "isDefault", Bool);
  const name = nullable(raw, "name", trimmed(SpaceName));
  if (!isDefault && name === null) throw new Invalid("name");
  const trashedAt = nullable(raw, "trashedAt", DateIso);

  const lists = records(array(raw, "lists", MAX_LISTS_PER_SPACE * TRASH_ALLOWANCE)).map(
    (r): BackupList => ({
      ref: field(r, "ref", Ref),
      title: field(r, "title", trimmed(ListTitle)),
      note: nullable(r, "note", Note),
      trashedAt: nullable(r, "trashedAt", DateIso),
    }),
  );
  const maxItems = MAX_LISTS_PER_SPACE * MAX_ITEMS_PER_LIST * 2;
  const items = records(array(raw, "items", maxItems)).map(
    (r): BackupItem => ({
      ref: field(r, "ref", Ref),
      listRef: field(r, "listRef", Ref),
      parentRef: nullable(r, "parentRef", Ref),
      name: field(r, "name", trimmed(ItemName)),
      status: field(r, "status", Status),
      statusText: nullable(r, "statusText", StatusText),
      note: nullable(r, "note", Note),
      position: field(r, "position", OrderKey),
      trashedAt: nullable(r, "trashedAt", DateIso),
    }),
  );
  const groups = records(array(raw, "groups", MAX_GROUPS_PER_SPACE * TRASH_ALLOWANCE)).map(
    (r): BackupGroup => ({
      ref: field(r, "ref", Ref),
      name: field(r, "name", trimmed(GroupName)),
      position: field(r, "position", OrderKey),
      trashedAt: nullable(r, "trashedAt", DateIso),
    }),
  );
  const memberships = records(
    array(raw, "memberships", MAX_GROUPS_PER_SPACE * MAX_LISTS_PER_SPACE * TRASH_ALLOWANCE),
  ).map(
    (r): BackupMembership => ({
      groupRef: field(r, "groupRef", Ref),
      listRef: field(r, "listRef", Ref),
      position: field(r, "position", OrderKey),
    }),
  );

  // Ссылки сходятся внутри пространства.
  const listRefs = uniqueRefs(lists);
  const itemsByRef = new Map(items.map((item) => [item.ref, item]));
  if (itemsByRef.size !== items.length) throw new Invalid("duplicateRef");
  const groupRefs = uniqueRefs(groups);
  for (const item of items) {
    if (!listRefs.has(item.listRef)) throw new Invalid("listRef");
    if (item.parentRef === null) continue;
    const parent = itemsByRef.get(item.parentRef);
    // Вложенность ровно одна, и подпункт живёт в списке родителя.
    if (!parent || parent.parentRef !== null || parent.listRef !== item.listRef) throw new Invalid("parentRef");
  }
  const membershipKeys = new Set<string>();
  for (const membership of memberships) {
    if (!groupRefs.has(membership.groupRef) || !listRefs.has(membership.listRef)) throw new Invalid("membership");
    const key = `${membership.groupRef}\n${membership.listRef}`;
    if (membershipKeys.has(key)) throw new Invalid("membership");
    membershipKeys.add(key);
  }

  // Живые данные в тех же пределах, что при обычной работе.
  const alive = (row: { trashedAt: string | null }) => row.trashedAt === null;
  if (lists.filter(alive).length > MAX_LISTS_PER_SPACE) throw new Invalid("listLimit");
  if (groups.filter(alive).length > MAX_GROUPS_PER_SPACE) throw new Invalid("groupLimit");
  const topLevel = new Map<string, number>();
  const children = new Map<string, number>();
  for (const item of items.filter(alive)) {
    const counter = item.parentRef === null ? topLevel : children;
    const key = item.parentRef ?? item.listRef;
    counter.set(key, (counter.get(key) ?? 0) + 1);
  }
  if ([...topLevel.values()].some((count) => count > MAX_ITEMS_PER_LIST)) throw new Invalid("itemLimit");
  if ([...children.values()].some((count) => count > MAX_SUB_ITEMS_PER_ITEM)) throw new Invalid("subItemLimit");

  return { name, isDefault, trashedAt, lists, items, groups, memberships };
}

/** Проверяет расшифрованное содержимое копии. */
export function parseBackupData(value: unknown): { ok: true; data: BackupData } | { ok: false; error: BackupError } {
  try {
    if (!isRecord(value)) throw new Invalid("data");
    const spaces = records(array(value, "spaces", MAX_BACKUP_SPACES)).map(parseSpace);
    if (spaces.filter((space) => space.isDefault).length > 1) throw new Invalid("default");
    return { ok: true, data: { spaces } };
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, error: "invalidData" };
    throw error;
  }
}

/** Сводка для предпросмотра импорта. */
export type SpaceSummary = {
  lists: number;
  items: number;
  groups: number;
  /** Списков, записей и групп в корзине. */
  trashed: number;
};

export function summarizeSpace(space: BackupSpace): SpaceSummary {
  const alive = (row: { trashedAt: string | null }) => row.trashedAt === null;
  const lists = space.lists.filter(alive);
  const liveLists = new Set(lists.map((list) => list.ref));
  const items = space.items.filter((item) => alive(item) && liveLists.has(item.listRef));
  const groups = space.groups.filter(alive);
  const trashed =
    space.lists.length - lists.length +
    space.items.filter((item) => !alive(item)).length +
    space.groups.length - groups.length;
  return { lists: lists.length, items: items.length, groups: groups.length, trashed };
}
