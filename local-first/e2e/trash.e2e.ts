import { expect, test, type Page } from "@playwright/test";

import {
  addItem,
  createList,
  expectClean,
  itemNames,
  listCard,
  openApp,
  openItemMenu,
  openListMenu,
  reloadSaved,
  spaceShown,
  visible,
  watchProblems,
} from "./helpers";

/**
 * Корзина пространства и история заметок — через интерфейс под
 * production-CSP. Правила (что возвращается вместе с чем, сроки) покрыты
 * юнит-тестами `rules.test.ts`; здесь — путь пользователя.
 */

const entry = (page: Page, title: string) =>
  visible(page, "trash-entry").filter({
    has: page.getByTestId("trash-entry-title").getByText(title, { exact: true }),
  });

async function openTrash(page: Page): Promise<void> {
  await visible(page, "settings-trigger").click();
  await visible(page, "trash-open").click();
  // Переход закрывает меню.
  await expect(page.getByTestId("trash-open")).toHaveCount(0);
  await expect(page).toHaveURL(/\/s\/[^/]+\/trash$/);
  await expect(visible(page, "trash-screen")).toBeVisible();
}

async function closeTrash(page: Page): Promise<void> {
  await visible(page, "trash-close").click();
  await expect(page).toHaveURL(/\/s\/[^/]+$/);
  await expect(visible(page, "create-list-form")).toBeVisible();
}

test("список из корзины возвращается вместе с записями", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Покупки");
  await addItem(card, "Хлеб");
  await addItem(card, "Молоко");
  await (await openListMenu(card)).getByTestId("list-delete").click();
  await visible(page, "confirm-modal-confirm").click();
  await expect(listCard(page, "Покупки")).toHaveCount(0);

  await openTrash(page);
  const row = entry(page, "Покупки");
  await expect(row).toHaveAttribute("data-kind", "list");
  // Две записи вернутся вместе со списком.
  await expect(row).toContainText("2");
  await row.getByTestId("trash-restore").click();
  await expect(row).toHaveCount(0);
  await expect(visible(page, "trash-empty")).toBeVisible();

  await closeTrash(page);
  // Карточка появляется анимацией: состав проверяем, когда она отрисована.
  await expect.poll(() => itemNames(listCard(page, "Покупки"))).toEqual(["Хлеб", "Молоко"]);
  expectClean(problems);
});

test("удалённая запись видна в корзине с названием списка, адрес открывается напрямую", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Дела");
  await addItem(card, "Оставить");
  await addItem(card, "Выбросить");
  await (await openItemMenu(card, "Выбросить")).getByTestId("item-delete").click();
  await visible(page, "item-delete-confirm").click();
  await expect.poll(() => itemNames(card)).toEqual(["Оставить"]);

  await openTrash(page);
  await expect(page.getByTestId("local-home")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(visible(page, "trash-screen")).toBeVisible();
  const row = entry(page, "Выбросить");
  await expect(row).toHaveAttribute("data-kind", "item");
  await expect(row).toContainText("Дела");
  await closeTrash(page);
  await expect.poll(() => itemNames(listCard(page, "Дела"))).toEqual(["Оставить"]);
  expectClean(problems);
});

test("пространство из корзины возвращается или стирается", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const defaultId = /\/s\/([^/]+)$/.exec(page.url())?.[1] ?? "";

  const trashSpace = async (name: string) => {
    await visible(page, "space-switcher-trigger").click();
    await visible(page, "space-create-open").click();
    await visible(page, "space-name-input").fill(name);
    await visible(page, "space-name-save").click();
    await expect(visible(page, "space-current-name")).toHaveText(name);
    await visible(page, "space-switcher-trigger").click();
    await visible(page, "space-delete-open").click();
    await visible(page, "space-delete-confirm").click();
    await expect(page).toHaveURL(`/s/${defaultId}`);
    await spaceShown(page, defaultId);
  };

  await trashSpace("Отпуск");
  await trashSpace("Старое");

  await openTrash(page);
  await entry(page, "Отпуск").getByTestId("trash-restore").click();
  await expect(entry(page, "Отпуск")).toHaveCount(0);
  await visible(page, "trash-empty-all").click();
  // Окно предупреждает, что сотрётся и удалённое пространство.
  await expect(visible(page, "confirm-modal")).toContainText("1");
  await visible(page, "confirm-modal-confirm").click();
  // Строка пропадает и на миг переоткрытия экрана, раньше, чем стёрто
  // пространство: перезагрузка в этот миг оборвала бы очистку. Конец виден по
  // надписи о пустой корзине.
  await expect(visible(page, "trash-empty")).toBeVisible();
  await expect(entry(page, "Старое")).toHaveCount(0);

  await visible(page, "space-switcher-trigger").click();
  const options = visible(page, "space-option");
  await expect(options.filter({ hasText: "Отпуск" })).toHaveCount(1);
  await expect(options.filter({ hasText: "Старое" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(visible(page, "trash-screen")).toBeVisible();
  await expect(visible(page, "trash-empty")).toBeVisible();
  expectClean(problems);
});

test("очистка корзины стирает удалённое и прежние версии заметок, списки остаются", async ({ page, context }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const spaceUrl = page.url();
  const card = await createList(page, "Поездка");
  await addItem(card, "Билеты");
  await addItem(card, "Лишнее");
  await (await openItemMenu(card, "Лишнее")).getByTestId("item-delete").click();
  await visible(page, "item-delete-confirm").click();
  await expect.poll(() => itemNames(card)).toEqual(["Билеты"]);
  await (await openListMenu(card)).getByTestId("list-note-add").click();
  for (const text of ["черновик", "готово"]) {
    if (text === "готово") await card.getByTestId("note-edit").click();
    await visible(page, "note-textarea").fill(text);
    await visible(page, "note-save").click();
    await expect(card.getByTestId("note-text")).toContainText(text);
  }
  await expect(card.getByTestId("note-history-open")).toBeVisible();

  const other = await context.newPage();
  await openApp(other);
  await expect(listCard(other, "Поездка")).toHaveCount(1);
  // Открытые списки не должны даже на миг опустеть.
  await other.evaluate(() => {
    const state = window as unknown as { minCards: number };
    const count = () => document.querySelectorAll('[data-testid="list-card"]').length;
    state.minCards = count();
    new MutationObserver(() => {
      state.minCards = Math.min(state.minCards, count());
    }).observe(document.body, { childList: true, subtree: true });
  });

  await openTrash(page);
  await expect(entry(page, "Лишнее")).toHaveCount(1);
  // Отмена ничего не удаляет.
  await visible(page, "trash-empty-all").click();
  await visible(page, "confirm-modal-cancel").click();
  await expect(entry(page, "Лишнее")).toHaveCount(1);
  await visible(page, "trash-empty-all").click();
  await visible(page, "confirm-modal-confirm").click();
  await expect(visible(page, "toast-success")).toBeVisible();
  await expect(visible(page, "trash-empty")).toBeVisible();
  await expect(page.getByTestId("trash-empty-all")).toHaveCount(0);
  await expect(page.getByTestId("confirm-modal")).toHaveCount(0);

  await closeTrash(page);
  await expect(page).toHaveURL(spaceUrl);
  await expect.poll(() => itemNames(listCard(page, "Поездка"))).toEqual(["Билеты"]);
  expect(await other.evaluate(() => (window as unknown as { minCards: number }).minCards)).toBe(1);

  // Другая вкладка работает уже с новым владельцем: её правка видна здесь.
  await addItem(listCard(other, "Поездка"), "Отель");
  await expect.poll(() => itemNames(listCard(page, "Поездка"))).toEqual(["Билеты", "Отель"]);

  await reloadSaved(page);
  const reloaded = listCard(page, "Поездка");
  await expect.poll(() => itemNames(reloaded)).toEqual(["Билеты", "Отель"]);
  await reloaded.getByTestId("list-note-toggle").click();
  await expect(reloaded.getByTestId("note-text")).toContainText("готово");
  await reloaded.getByTestId("note-history-open").click();
  await expect(visible(page, "note-history").getByTestId("note-history-entry")).toHaveCount(1);
  expectClean(problems);
});

test("прежняя версия заметки возвращается из истории", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "С историей");
  await (await openListMenu(card)).getByTestId("list-note-add").click();
  await visible(page, "note-textarea").fill("Первая версия");
  await visible(page, "note-save").click();
  await expect(card.getByTestId("note-text")).toHaveText("Первая версия");

  await card.getByTestId("note-edit").click();
  await visible(page, "note-textarea").fill("Вторая версия");
  await visible(page, "note-save").click();
  await expect(card.getByTestId("note-text")).toHaveText("Вторая версия");

  await card.getByTestId("note-history-open").click();
  const history = visible(page, "note-history");
  const entries = history.getByTestId("note-history-entry");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toHaveAttribute("data-current", "true");
  await expect(entries.first()).toContainText("Вторая версия");
  await expect(entries.nth(1)).toContainText("Первая версия");
  await entries.nth(1).getByTestId("note-history-restore").click();
  await expect(history).toHaveCount(0);
  await expect(card.getByTestId("note-text")).toHaveText("Первая версия");

  // Возврат — тоже правка: прежний текст остаётся в истории.
  await reloadSaved(page);
  const reloaded = listCard(page, "С историей");
  await reloaded.getByTestId("list-note-toggle").click();
  await expect(reloaded.getByTestId("note-text")).toHaveText("Первая версия");
  await reloaded.getByTestId("note-history-open").click();
  await expect(visible(page, "note-history").getByTestId("note-history-entry")).toHaveCount(3);
  expectClean(problems);
});
