/**
 * Интерфейс операций над списками для компонентов (контекст + типы).
 *
 * Перенесён из облачной версии вместе с компонентами: они работают через
 * `useListsApi()` и не знают, где лежат данные. Здесь реализация одна —
 * локальная база Evolu (`src/data/lists-api.ts`). Контракт результатов
 * (`{ success, error }`) прежний, поэтому оптимистичные обновления в
 * компонентах не переписывались.
 *
 * Отличия от облачной версии: нет «покинуть общий список» (совместного
 * доступа нет) и версия заметки — не число, а ревизия (`NoteVersion`).
 */

import { createContext, useContext, type ReactNode } from "react";
import type { ItemStatus } from "@/lib/item-status";
import type { ListData, ListGroup } from "@/components/lists/ListCard";

/** Базовый результат операции — контракт Server Actions. */
export type ActionResult = { success: boolean; error?: string };

/**
 * Версия заметки — ревизия `noteRev` из локальной базы. Компоненты её только
 * передают обратно при сохранении, поэтому её вид им безразличен.
 */
export type NoteVersion = string | null;

/**
 * Результат сохранения заметки. При конфликте возвращает актуальную версию,
 * чтобы UI мог предложить загрузить её или явно перезаписать.
 */
export type NoteActionResult = ActionResult & {
  note?: string | null;
  noteVersion?: NoteVersion;
  currentNote?: string | null;
  currentVersion?: NoteVersion;
};

/** Версия заметки в истории: текущая, прежняя или проигравшая конфликт. */
export type NoteHistoryItem = {
  /** Ревизия — по ней версия возвращается. */
  rev: string;
  /** Время правки (ISO). */
  at: string;
  /** null — в этой версии заметку удалили. */
  note: string | null;
  current: boolean;
  lostInConflict: boolean;
};

/** Результат создания списка: при успехе содержит созданный список. */
export type CreateListResult = ActionResult & { list?: ListData };

/** Результат создания группы: при успехе содержит созданную группу. */
export type CreateGroupResult = ActionResult & { group?: ListGroup };

/**
 * Интерфейс операций над списками, записями и группами.
 * Сигнатуры принимают обычные аргументы (не FormData) — сборка FormData
 * для Server Actions инкапсулирована в серверной реализации.
 */
export type ListsApi = {
  // ---- Списки ----
  createList: (input: { title: string; groupId?: string | null }) => Promise<CreateListResult>;
  renameList: (listId: string, title: string) => Promise<ActionResult>;
  updateListNote: (listId: string, note: string, expectedVersion: NoteVersion) => Promise<NoteActionResult>;
  deleteList: (listId: string) => Promise<ActionResult>;

  // ---- История заметок ----
  noteHistory: (kind: "list" | "item", id: string) => Promise<NoteHistoryItem[]>;
  /** Возвращает версию новой правкой поверх `expectedVersion`. */
  restoreNoteVersion: (
    kind: "list" | "item",
    id: string,
    rev: string,
    expectedVersion: NoteVersion,
  ) => Promise<NoteActionResult>;

  // ---- Записи ----
  /**
   * Добавляет запись в конец списка. `parentItemId` создаёт подпункт указанного
   * пункта — вложенность ровно одна, поэтому родитель сам обязан быть пунктом
   * верхнего уровня; проверяет это реализация, а не вызывающий код.
   */
  addItem: (
    listId: string,
    itemName: string,
    parentItemId?: string | null,
  ) => Promise<ActionResult>;
  updateItemState: (itemId: string, statusText: string) => Promise<ActionResult>;
  renameItem: (itemId: string, itemName: string) => Promise<ActionResult>;
  updateItemNote: (itemId: string, note: string, expectedVersion: NoteVersion) => Promise<NoteActionResult>;
  deleteItem: (itemId: string) => Promise<void>;
  setItemStatus: (itemId: string, status: ItemStatus) => Promise<ActionResult>;
  toggleItem: (itemId: string, isCompleted: boolean) => Promise<void>;
  /**
   * Перемещает запись между двумя соседями. null означает край списка:
   * previousItemId = null — в начало, nextItemId = null — в конец.
   *
   * Соседи, а не индекс: индекс мог устареть, пока другой участник менял
   * список. У гостя порядок задаёт сам массив в localStorage, на сервере —
   * дробная позиция в БД; для вызывающего кода разницы нет.
   */
  moveItem: (
    itemId: string,
    previousItemId: string | null,
    nextItemId: string | null,
  ) => Promise<ActionResult>;
  /**
   * Переносит (`move`) или копирует (`copy`) запись в другой список того же
   * пространства вместе с её подпунктами. Запись встаёт в конец
   * списка-получателя.
   *
   * Целевой список проверяется на стороне реализации: перенос в тот же список
   * отклоняется, как и список, недоступный пользователю в текущем пространстве.
   * Отдельный подпункт перенести нельзя — он принадлежит родителю.
   */
  moveItemToList: (
    itemId: string,
    targetListId: string,
    mode: "move" | "copy",
  ) => Promise<ActionResult>;

  // ---- Группы ----
  createGroup: (name: string) => Promise<CreateGroupResult>;
  renameGroup: (groupId: string, name: string) => Promise<ActionResult>;
  moveGroup: (
    groupId: string,
    previousGroupId: string | null,
    nextGroupId: string | null,
  ) => Promise<ActionResult>;
  moveListInGroup: (
    groupId: string,
    listId: string,
    previousListId: string | null,
    nextListId: string | null,
  ) => Promise<ActionResult>;
  deleteGroup: (groupId: string) => Promise<ActionResult>;
  addListToGroup: (listId: string, groupId: string) => Promise<ActionResult>;
  removeListFromGroup: (listId: string, groupId: string) => Promise<ActionResult>;
};

const ListsApiContext = createContext<ListsApi | null>(null);

/** Провайдер адаптера: реализация передаётся сверху. */
export function ListsApiProvider({
  api,
  children,
}: {
  api: ListsApi;
  children: ReactNode;
}) {
  return <ListsApiContext.Provider value={api}>{children}</ListsApiContext.Provider>;
}

/**
 * Хук доступа к адаптеру операций.
 * Бросает ошибку вне провайдера — это ошибка композиции, а не рантайма.
 */
export function useListsApi(): ListsApi {
  const api = useContext(ListsApiContext);
  if (!api) {
    throw new Error("useListsApi вызван вне ListsApiProvider");
  }
  return api;
}
