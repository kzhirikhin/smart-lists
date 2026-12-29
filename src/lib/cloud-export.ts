/**
 * @file cloud-export.ts
 * @description Собирает файл для переноса данных в новое local-first приложение.
 *
 * Формат — открытая резервная копия `smart-lists-backup` версии 1, та же, что
 * создаёт и читает новое приложение (`local-first/src/backup/format.ts`).
 * Поэтому отдельного импорта «из облака» там нет. Совместимость проверяет
 * `local-first/src/backup/cloud-export.test.ts`: он открывает результат этого
 * модуля настоящим разбором копии.
 *
 * Импорты относительные намеренно: тот тест собирается с другим значением
 * алиаса `@/`, и `@/lib/...` указал бы внутрь `local-first`.
 *
 * Новое приложение отклоняет файл целиком, если хоть одно поле не проходит
 * его схему. Поэтому слишком длинное или лишнее не обрезается молча, а
 * возвращается ошибкой с названием места: данные человек правит сам.
 */

import { getItemStatus, type ItemStatus } from "./item-status";
import {
  MAX_GROUPS_PER_SPACE,
  MAX_ITEMS_PER_LIST,
  MAX_LISTS_PER_SPACE,
  MAX_SUB_ITEMS_PER_ITEM,
} from "./limits";

const MAX_NAME = 50;
const MAX_ITEM_NAME = 200;
const MAX_STATUS_TEXT = 120;
const MAX_NOTE = 4000;

/**
 * Замена названию из одних пробелов. Облако такие принимало (схема проверяет
 * длину до обрезки), новое приложение — нет, а пропуск строки потерял бы её
 * заметку и подпункты.
 */
const BLANK_NAME = "—";

/** Строки одного пространства. Порядок массивов — порядок показа. */
export type CloudSpaceRows = {
  name: string | null;
  isDefault: boolean;
  /** Только собственные списки, от старых к новым. */
  lists: Array<{
    id: string;
    title: string;
    note: string | null;
    items: Array<{
      id: string;
      parentId: string | null;
      name: string;
      note: string | null;
      statusText: string | null;
      isCompleted: boolean;
      status: ItemStatus;
    }>;
  }>;
  /** `listIds` — списки группы в её порядке. */
  groups: Array<{ id: string; name: string; listIds: string[] }>;
};

export type CloudExportResult =
  | { ok: true; text: string }
  | { ok: false; error: "doesNotFit"; where: string };

class DoesNotFit extends Error {
  constructor(readonly where: string) {
    super("Данные не помещаются в формат копии");
  }
}

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Ключ порядка для строки с номером `index`: a0…az, b00…bzz, c000…
 *
 * Та же последовательность, которую `keyBetween(prev, null)` нового приложения
 * выдаёт при добавлении в конец. Дробные позиции облака переносить незачем:
 * значим только порядок.
 */
export function orderKeyAt(index: number): string {
  let rest = index;
  let width = 1;
  while (rest >= DIGITS.length ** width) {
    rest -= DIGITS.length ** width;
    width++;
  }
  let digits = "";
  for (let i = 0; i < width; i++) {
    digits = DIGITS.charAt(rest % DIGITS.length) + digits;
    rest = Math.floor(rest / DIGITS.length);
  }
  return String.fromCharCode("a".charCodeAt(0) + width - 1) + digits;
}

/** Начало названия — чтобы найти место в приложении. */
function label(name: string): string {
  const clean = name.trim() || BLANK_NAME;
  return clean.length > 40 ? `${clean.slice(0, 40)}…` : clean;
}

function fitName(value: string, max: number): string {
  const clean = value.trim() || BLANK_NAME;
  if (clean.length > max) throw new DoesNotFit(label(clean));
  return clean;
}

function fitText(value: string | null, max: number, owner: string): string | null {
  if (value !== null && value.length > max) throw new DoesNotFit(label(owner));
  return value;
}

function fitCount(count: number, max: number, owner: string): void {
  if (count > max) throw new DoesNotFit(label(owner));
}

function toBackupSpace(space: CloudSpaceRows) {
  const spaceLabel = space.name ?? BLANK_NAME;
  fitCount(space.lists.length, MAX_LISTS_PER_SPACE, spaceLabel);
  fitCount(space.groups.length, MAX_GROUPS_PER_SPACE, spaceLabel);

  const items = space.lists.flatMap((list) => {
    // Позиции сравнимы только внутри одного родителя, поэтому и нумерация своя.
    const siblings = new Map<string | null, number>();
    const rows = list.items.map((item) => {
      const index = siblings.get(item.parentId) ?? 0;
      siblings.set(item.parentId, index + 1);
      return {
        ref: item.id,
        listRef: list.id,
        parentRef: item.parentId,
        name: fitName(item.name, MAX_ITEM_NAME),
        status: getItemStatus(item),
        statusText: fitText(item.statusText, MAX_STATUS_TEXT, item.name),
        note: fitText(item.note, MAX_NOTE, item.name),
        position: orderKeyAt(index),
        trashedAt: null,
      };
    });
    for (const [parentId, count] of siblings) {
      fitCount(count, parentId === null ? MAX_ITEMS_PER_LIST : MAX_SUB_ITEMS_PER_ITEM, list.title);
    }
    return rows;
  });

  return {
    name: space.name === null ? null : fitName(space.name, MAX_NAME),
    isDefault: space.isDefault,
    trashedAt: null,
    lists: space.lists.map((list) => ({
      ref: list.id,
      title: fitName(list.title, MAX_NAME),
      note: fitText(list.note, MAX_NOTE, list.title),
      trashedAt: null,
    })),
    items,
    groups: space.groups.map((group, index) => ({
      ref: group.id,
      name: fitName(group.name, MAX_NAME),
      position: orderKeyAt(index),
      trashedAt: null,
    })),
    memberships: space.groups.flatMap((group) =>
      group.listIds.map((listId, index) => ({
        groupRef: group.id,
        listRef: listId,
        position: orderKeyAt(index),
      })),
    ),
  };
}

export function buildCloudExport(
  spaces: readonly CloudSpaceRows[],
  exportedAt: Date,
): CloudExportResult {
  try {
    const file = {
      format: "smart-lists-backup",
      version: 1,
      exportedAt: exportedAt.toISOString(),
      encryption: null,
      data: { spaces: spaces.map(toBackupSpace) },
    };
    return { ok: true, text: JSON.stringify(file, null, 2) };
  } catch (error) {
    if (error instanceof DoesNotFit) {
      return { ok: false, error: "doesNotFit", where: error.where };
    }
    throw error;
  }
}
