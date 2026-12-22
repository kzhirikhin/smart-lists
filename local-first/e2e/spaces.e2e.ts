import { expect, test, type Locator, type Page } from "@playwright/test";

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
 * Пространства в адресе, их управление, перенос и копия записей между
 * списками и настройки устройства — через интерфейс под production-CSP.
 */

async function openSwitcher(page: Page): Promise<void> {
  await visible(page, "space-switcher-trigger").click();
}

async function createSpace(page: Page, name: string): Promise<string> {
  await openSwitcher(page);
  await visible(page, "space-create-open").click();
  await visible(page, "space-name-input").fill(name);
  await visible(page, "space-name-save").click();
  await expect(visible(page, "space-current-name")).toHaveText(name);
  const id = currentSpaceId(page);
  await spaceShown(page, id);
  return id;
}

function currentSpaceId(page: Page): string {
  const match = /^\/s\/([^/]+)$/.exec(new URL(page.url()).pathname);
  if (!match?.[1]) throw new Error(`Адрес без пространства: ${page.url()}`);
  return match[1];
}

function moveTarget(page: Page, card: Locator) {
  return card.getAttribute("data-list-id").then((id) =>
    page.locator(`[data-testid="move-item-target"][data-list-id="${id}"]:visible`),
  );
}

test("адрес без пространства ведёт в основное, затем в последнее открытое", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const defaultId = currentSpaceId(page);
  await expect(visible(page, "space-current-name")).not.toBeEmpty();

  const workId = await createSpace(page, "Работа");
  expect(workId).not.toBe(defaultId);

  await page.goto("/");
  await expect(page).toHaveURL(`/s/${workId}`);
  await expect(visible(page, "space-current-name")).toHaveText("Работа");

  // Неизвестный id не открывает пустой экран, а ведёт в последнее открытое.
  await page.goto("/s/unknown-space-id");
  await expect(page).toHaveURL(`/s/${workId}`);
  expectClean(problems);
});

test("списки живут в своём пространстве, кнопка «назад» переключает", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const defaultId = currentSpaceId(page);
  await createList(page, "Дома");

  const workId = await createSpace(page, "Работа");
  await expect(visible(page, "list-card")).toHaveCount(0);
  await createList(page, "Отчёт");

  await page.goBack();
  await expect(page).toHaveURL(`/s/${defaultId}`);
  await spaceShown(page, defaultId);
  await expect(listCard(page, "Дома")).toHaveCount(1);
  await expect(listCard(page, "Отчёт")).toHaveCount(0);

  await page.goForward();
  await expect(page).toHaveURL(`/s/${workId}`);
  await spaceShown(page, workId);
  await expect(listCard(page, "Отчёт")).toHaveCount(1);
  await expect(listCard(page, "Дома")).toHaveCount(0);

  await reloadSaved(page);
  await expect(listCard(page, "Отчёт")).toHaveCount(1);
  expectClean(problems);
});

test("пространство переименовывается и уходит в корзину со списками", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const defaultId = currentSpaceId(page);
  const tripId = await createSpace(page, "Поезка");
  await createList(page, "Билеты");

  await openSwitcher(page);
  await visible(page, "space-rename-open").click();
  await visible(page, "space-name-input").fill("Поездка");
  await visible(page, "space-name-input").press("Enter");
  await expect(visible(page, "space-current-name")).toHaveText("Поездка");

  await openSwitcher(page);
  await visible(page, "space-delete-open").click();
  await expect(visible(page, "space-delete-impact")).toContainText("1");
  await visible(page, "space-delete-confirm").click();
  await expect(page).toHaveURL(`/s/${defaultId}`);
  await expect(listCard(page, "Билеты")).toHaveCount(0);

  await openSwitcher(page);
  await expect(
    page.locator(`[data-testid="space-option"][data-space-id="${tripId}"]`),
  ).toHaveCount(0);
  // У основного пространства нет ни переименования, ни удаления.
  await expect(visible(page, "space-delete-open")).toHaveCount(0);
  await expect(visible(page, "space-rename-open")).toHaveCount(0);

  // Удалённое пространство по старому адресу не открывается.
  await page.goto(`/s/${tripId}`);
  await expect(page).toHaveURL(`/s/${defaultId}`);
  expectClean(problems);
});

test("очистка истории оставляет списки на месте и убирает прежние тексты заметки", async ({ page, context }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const defaultId = currentSpaceId(page);
  const card = await createList(page, "Поездка");
  await addItem(card, "Билеты");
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
  // Ни одна вкладка не должна даже на миг показать пустое пространство.
  for (const tab of [page, other]) {
    await tab.evaluate(() => {
      const state = window as unknown as { minCards: number };
      const count = () => document.querySelectorAll('[data-testid="list-card"]').length;
      state.minCards = count();
      new MutationObserver(() => {
        state.minCards = Math.min(state.minCards, count());
      }).observe(document.body, { childList: true, subtree: true });
    });
  }

  await openSwitcher(page);
  await visible(page, "space-clear-history-open").click();
  await expect(visible(page, "clear-history-dialog")).toBeVisible();
  await visible(page, "clear-history-cancel").click();
  await expect(page.getByTestId("clear-history-dialog")).toHaveCount(0);

  await openSwitcher(page);
  await visible(page, "space-clear-history-open").click();
  await visible(page, "clear-history-confirm").click();
  await expect(visible(page, "toast-success")).toBeVisible();
  await expect(page.getByTestId("clear-history-dialog")).toHaveCount(0);
  await expect(page).toHaveURL(`/s/${defaultId}`);
  await spaceShown(page, defaultId);
  await expect.poll(() => itemNames(listCard(page, "Поездка"))).toEqual(["Билеты"]);
  for (const tab of [page, other]) {
    expect(await tab.evaluate(() => (window as unknown as { minCards: number }).minCards)).toBe(1);
  }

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

test("запись переносится и копируется в другой список", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const target = await createList(page, "Получатель");
  const source = await createList(page, "Источник");
  await addItem(source, "Перенести");
  await addItem(source, "Скопировать");

  await (await openItemMenu(source, "Перенести")).getByTestId("item-move-to-list").click();
  await expect(visible(page, "move-item-modal")).toBeVisible();
  await (await moveTarget(page, target)).click();
  await expect.poll(() => itemNames(source)).toEqual(["Скопировать"]);
  await expect.poll(() => itemNames(target)).toEqual(["Перенести"]);

  await (await openItemMenu(source, "Скопировать")).getByTestId("item-move-to-list").click();
  await visible(page, "move-item-copy").check();
  await (await moveTarget(page, target)).click();
  await expect.poll(() => itemNames(source)).toEqual(["Скопировать"]);
  await expect.poll(async () => (await itemNames(target)).sort()).toEqual(["Перенести", "Скопировать"]);

  await reloadSaved(page);
  await expect.poll(() => itemNames(listCard(page, "Источник"))).toEqual(["Скопировать"]);
  await expect
    .poll(async () => (await itemNames(listCard(page, "Получатель"))).sort())
    .toEqual(["Перенести", "Скопировать"]);
  expectClean(problems);
});

test("настройки вида хранятся на устройстве и переживают перезагрузку", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Нумерация");
  await addItem(card, "Первая");
  await addItem(card, "Вторая");
  await expect(card.getByTestId("item-number")).toHaveCount(0);

  await visible(page, "settings-trigger").click();
  await visible(page, "setting-show-item-numbers").click();
  await expect(card.getByTestId("item-number")).toHaveText(["1.", "2."]);

  await reloadSaved(page);
  await expect(listCard(page, "Нумерация").getByTestId("item-number")).toHaveText(["1.", "2."]);
  expectClean(problems);
});
