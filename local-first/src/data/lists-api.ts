/**
 * Реализация `ListsApi` для перенесённых компонентов поверх хранилища
 * пространства (`store.ts`) и перевод его вида в типы компонентов.
 */

import type { Item, ListData, ListGroup } from "@/components/lists/ListCard";
import type { ListsApi } from "@/components/providers/ListsApiProvider";

import type { SpaceView } from "./rules";
import type { SpaceStore } from "./store";

/** Вид пространства → данные, которые ожидают компоненты облачной версии. */
export function toListData(view: SpaceView): { lists: ListData[]; groups: ListGroup[] } {
  const groups = view.groups.map((group) => ({ id: group.id, name: group.name }));
  const lists = view.lists.map((list) => ({
    id: list.id,
    title: list.title,
    note: list.note,
    noteVersion: list.noteRev,
    items: list.items.map(
      (item): Item => ({
        id: item.id,
        name: item.name,
        statusText: item.statusText,
        note: item.note,
        noteVersion: item.noteRev,
        isCompleted: item.status === "COMPLETED",
        status: item.status,
        parentId: item.parentId,
        // Автор записи — понятие совместного доступа; на устройстве он один.
        addedBy: null,
      }),
    ),
    // Позиция в группе — порядковый номер: компоненты сортируют по числу,
    // а настоящий порядок задают дробные ключи в базе.
    groups: view.groups.flatMap((group) => {
      const position = group.listIds.indexOf(list.id);
      return position < 0 ? [] : [{ id: group.id, name: group.name, position }];
    }),
  }));
  return { lists, groups };
}

/**
 * Сколько операций интерфейса ещё не дошли до базы. Интерфейс показывает
 * изменение сразу, а запись в SQLite завершается чуть позже; признак нужен,
 * чтобы отличать «показано» от «сохранено» (E2E ждёт его перед перезагрузкой).
 */
let pendingWrites = 0;
const savingListeners = new Set<() => void>();

export function isSaving(): boolean {
  return pendingWrites > 0;
}

export function subscribeSaving(listener: () => void): () => void {
  savingListeners.add(listener);
  return () => savingListeners.delete(listener);
}

function track<T>(operation: Promise<T>): Promise<T> {
  pendingWrites++;
  for (const listener of savingListeners) listener();
  return operation.finally(() => {
    pendingWrites--;
    for (const listener of savingListeners) listener();
  });
}

/** Оборачивает каждую операцию API счётчиком несохранённых изменений. */
function tracked(api: ListsApi): ListsApi {
  const wrapped: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(api)) {
    wrapped[name] =
      typeof value === "function"
        ? (...args: unknown[]) =>
            track(Promise.resolve((value as (...a: unknown[]) => unknown)(...args)))
        : value;
  }
  return wrapped as ListsApi;
}

export function createLocalListsApi(store: SpaceStore): ListsApi {
  return tracked(createUntrackedApi(store));
}

function createUntrackedApi(store: SpaceStore): ListsApi {
  const reloadList = async (listId: string) =>
    toListData(await store.view()).lists.find((list) => list.id === listId);

  return {
    async createList(input) {
      const result = await store.createList(input);
      if (!result.success || !result.id) return result;
      return { success: true, list: await reloadList(result.id) };
    },
    renameList: (listId, title) => store.renameList(listId, title),
    async updateListNote(listId, note, expectedVersion) {
      const result = await store.updateListNote(listId, note, expectedVersion);
      return {
        ...result,
        noteVersion: result.noteRev,
        currentVersion: result.currentRev,
      };
    },
    deleteList: (listId) => store.deleteList(listId),

    async noteHistory(kind, id) {
      return (await store.noteHistory(kind, id)).flatMap((entry) =>
        entry.rev === null
          ? []
          : [{ rev: entry.rev, at: entry.at, note: entry.note, current: entry.current, lostInConflict: entry.lostInConflict }],
      );
    },
    async restoreNoteVersion(kind, id, rev, expectedVersion) {
      const result = await store.restoreNoteVersion(kind, id, rev, expectedVersion);
      return { ...result, noteVersion: result.noteRev, currentVersion: result.currentRev };
    },

    addItem: (listId, itemName, parentItemId) => store.addItem(listId, itemName, parentItemId ?? null),
    updateItemState: (itemId, statusText) => store.updateItemState(itemId, statusText),
    renameItem: (itemId, itemName) => store.renameItem(itemId, itemName),
    async updateItemNote(itemId, note, expectedVersion) {
      const result = await store.updateItemNote(itemId, note, expectedVersion);
      return {
        ...result,
        noteVersion: result.noteRev,
        currentVersion: result.currentRev,
      };
    },
    async deleteItem(itemId) {
      await store.deleteItem(itemId);
    },
    setItemStatus: (itemId, status) => store.setItemStatus(itemId, status),
    async toggleItem(itemId, isCompleted) {
      await store.toggleItem(itemId, isCompleted);
    },
    moveItem: (itemId, previousItemId, nextItemId) => store.moveItem(itemId, previousItemId, nextItemId),
    moveItemToList: (itemId, targetListId, mode) => store.moveItemToList(itemId, targetListId, mode),

    async createGroup(name) {
      const result = await store.createGroup(name);
      if (!result.success || !result.id) return result;
      const group = (await store.view()).groups.find((g) => g.id === result.id);
      return { success: true, group: group ? { id: group.id, name: group.name } : undefined };
    },
    renameGroup: (groupId, name) => store.renameGroup(groupId, name),
    moveGroup: (groupId, previousGroupId, nextGroupId) => store.moveGroup(groupId, previousGroupId, nextGroupId),
    moveListInGroup: (groupId, listId, previousListId, nextListId) =>
      store.moveListInGroup(groupId, listId, previousListId, nextListId),
    deleteGroup: (groupId) => store.deleteGroup(groupId),
    addListToGroup: (listId, groupId) => store.addListToGroup(listId, groupId),
    removeListFromGroup: (listId, groupId) => store.removeListFromGroup(listId, groupId),
  };
}
