import { expect, test } from "@playwright/test";

import {
  addItem,
  createList,
  expectClean,
  itemNames,
  itemRow,
  listCard,
  openApp,
  openItemMenu,
  openListMenu,
  own,
  pinnedRow,
  reloadSaved,
  visible,
  watchProblems,
} from "./helpers";

/**
 * Основные сценарии через настоящий интерфейс под production-CSP: компоненты
 * облачной версии работают поверх локального хранилища. Каждый шаг
 * проверяется и сразу, и после перезагрузки: на экране оптимистичное
 * состояние, а после перезагрузки — то, что действительно легло в базу.
 * Каждый тест идёт в своём контексте браузера, то есть на чистой базе.
 */

test("список создаётся, переименовывается и удаляется", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await expect(visible(page, "lists-empty")).toBeVisible();

  const card = await createList(page, "Покупки");
  await reloadSaved(page);
  await expect(listCard(page, "Покупки")).toHaveCount(1);

  await card.getByTestId("list-title").click();
  await card.getByTestId("list-title-input").fill("Покупки на неделю");
  await card.getByTestId("list-title-input").press("Enter");
  await expect(card.getByTestId("list-title")).toHaveText("Покупки на неделю");
  await reloadSaved(page);
  await expect(listCard(page, "Покупки на неделю")).toHaveCount(1);

  const renamed = listCard(page, "Покупки на неделю");
  await (await openListMenu(renamed)).getByTestId("list-delete").click();
  await visible(page, "confirm-modal-cancel").click();
  await expect(renamed).toHaveCount(1);
  await (await openListMenu(renamed)).getByTestId("list-delete").click();
  await visible(page, "confirm-modal-confirm").click();
  await expect(visible(page, "list-card")).toHaveCount(0);
  await reloadSaved(page);
  await expect(visible(page, "lists-empty")).toBeVisible();
  expectClean(problems);
});

test("записи: добавление, правка, отметки, статусы и удаление", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Дела");
  await addItem(card, "Первая");
  await addItem(card, "Вторая");
  await addItem(card, "Третья");
  await expect.poll(() => itemNames(card)).toEqual(["Первая", "Вторая", "Третья"]);

  const first = await pinnedRow(card, "Первая");
  await first.getByTestId("item-name").first().click();
  await first.getByTestId("item-name-input").first().fill("Самая первая");
  await first.getByTestId("item-name-input").first().press("Enter");
  await expect(itemRow(card, "Самая первая")).toHaveCount(1);

  // Выполненная запись уходит в конец, отложенная и начатая видны по статусу.
  await own(card, "Вторая", "item-toggle").click();
  await expect.poll(() => itemNames(card)).toEqual(["Самая первая", "Третья", "Вторая"]);
  await (await openItemMenu(card, "Третья")).getByTestId("item-progress-action").click();
  await expect(own(card, "Третья", "item-toggle")).toHaveAttribute("data-status", "IN_PROGRESS");
  await (await openItemMenu(card, "Самая первая")).getByTestId("item-defer-action").click();
  await expect(own(card, "Самая первая", "item-toggle")).toHaveAttribute("data-status", "DEFERRED");

  // Подпись состояния — текст, а не разметка.
  await (await openItemMenu(card, "Третья")).getByTestId("item-state-edit").click();
  await own(card, "Третья", "item-state-input").fill("<img src=x onerror=alert(1)>Жду");
  await own(card, "Третья", "item-state-save").click();
  await expect(own(card, "Третья", "item-state-text")).toHaveText("<img src=x onerror=alert(1)>Жду");

  await reloadSaved(page);
  const reloaded = listCard(page, "Дела");
  await expect.poll(() => itemNames(reloaded)).toEqual(["Самая первая", "Третья", "Вторая"]);
  await expect(own(reloaded, "Вторая", "item-toggle")).toHaveAttribute("data-completed", "true");
  await expect(own(reloaded, "Третья", "item-toggle")).toHaveAttribute("data-status", "IN_PROGRESS");
  await expect(own(reloaded, "Самая первая", "item-toggle")).toHaveAttribute("data-status", "DEFERRED");
  await expect(own(reloaded, "Третья", "item-state-text")).toHaveText("<img src=x onerror=alert(1)>Жду");
  await expect(own(reloaded, "Третья", "item-state-text").locator("img")).toHaveCount(0);

  await (await openItemMenu(reloaded, "Вторая")).getByTestId("item-delete").click();
  await visible(page, "item-delete-confirm").click();
  await expect(itemRow(reloaded, "Вторая")).toHaveCount(0);
  await reloadSaved(page);
  await expect.poll(() => itemNames(listCard(page, "Дела"))).toEqual(["Самая первая", "Третья"]);
  expectClean(problems);
});

test("подпункты: создание и отметка родителя расходится на них", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Ужин");
  await addItem(card, "Готовка");

  const parent = itemRow(card, "Готовка");
  await (await openItemMenu(card, "Готовка")).getByTestId("item-add-sub-item").click();
  await parent.getByTestId("add-sub-item-input").fill("Купить продукты");
  await parent.getByTestId("add-sub-item-submit").click();
  await parent.getByTestId("add-sub-item-input").fill("Приготовить");
  await parent.getByTestId("add-sub-item-submit").click();
  await expect(parent.getByTestId("sub-item")).toHaveCount(2);
  await parent.getByTestId("add-sub-item-input").press("Escape");

  await own(card, "Готовка", "item-toggle").click();
  await expect(own(card, "Готовка", "item-toggle")).toHaveAttribute("data-completed", "true");

  await reloadSaved(page);
  const reloaded = listCard(page, "Ужин");
  await expect(own(reloaded, "Готовка", "item-toggle")).toHaveAttribute("data-completed", "true");
  // Выполненный блок свёрнут; раскрываем и проверяем отметки подпунктов.
  await own(reloaded, "Готовка", "sub-items-toggle").click();
  for (const name of ["Купить продукты", "Приготовить"]) {
    await expect(own(reloaded, name, "item-toggle")).toHaveAttribute("data-completed", "true");
  }
  // Подпункт не стал пунктом верхнего уровня.
  await expect(reloaded.getByTestId("item")).toHaveCount(1);
  expectClean(problems);
});

test("заметки списка и записи сохраняются и показываются как текст", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "С заметками");
  await addItem(card, "Пункт");

  await (await openListMenu(card)).getByTestId("list-note-add").click();
  const note = "До пятницы <img src=x onerror=alert(1)>";
  await visible(page, "note-textarea").fill(note);
  await visible(page, "note-save").click();
  await expect(card.getByTestId("note-text").first()).toHaveText(note);

  await (await openItemMenu(card, "Пункт")).getByTestId("item-note-add").click();
  await itemRow(card, "Пункт").getByTestId("note-textarea").fill("Заметка к пункту");
  await itemRow(card, "Пункт").getByTestId("note-save").click();
  await expect(itemRow(card, "Пункт").getByTestId("note-text")).toHaveText("Заметка к пункту");

  await reloadSaved(page);
  const reloaded = listCard(page, "С заметками");
  await reloaded.getByTestId("list-note-toggle").click();
  await expect(reloaded.getByTestId("note-text").first()).toHaveText(note);
  await expect(reloaded.locator("img")).toHaveCount(0);
  await own(reloaded, "Пункт", "item-note-toggle").click();
  await expect(itemRow(reloaded, "Пункт").getByTestId("note-text")).toHaveText("Заметка к пункту");
  expectClean(problems);
});

test("порядок записей меняется из меню и сохраняется", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Порядок");
  await addItem(card, "Один");
  await addItem(card, "Два");
  await addItem(card, "Три");

  await (await openItemMenu(card, "Три")).getByTestId("item-move-up").click();
  await expect.poll(() => itemNames(card)).toEqual(["Один", "Три", "Два"]);
  await reloadSaved(page);
  await expect.poll(() => itemNames(listCard(page, "Порядок"))).toEqual(["Один", "Три", "Два"]);
  expectClean(problems);
});

test("группа фильтрует списки и хранит свой порядок карточек", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await createList(page, "Без группы");

  await visible(page, "group-create-open").click();
  await visible(page, "group-create-input").fill("Дом");
  await visible(page, "group-create-submit").click();
  const chip = visible(page, "group-chip");
  await expect(chip).toHaveText("Дом");
  await chip.click();
  await expect(visible(page, "lists-group-view")).toBeVisible();

  // Список, созданный при активной группе, сразу попадает в неё.
  await createList(page, "Первый");
  await createList(page, "Второй");
  const titles = () => visible(page, "list-title").allInnerTexts();
  await expect.poll(titles).toEqual(["Второй", "Первый"]);

  await (await openListMenu(listCard(page, "Второй"))).getByTestId("list-move-later").click();
  await expect.poll(titles).toEqual(["Первый", "Второй"]);

  await reloadSaved(page);
  await expect(visible(page, "lists-group-view")).toBeVisible();
  await expect.poll(titles).toEqual(["Первый", "Второй"]);
  expectClean(problems);
});

test("поиск оставляет списки с совпадением и подсвечивает его", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await addItem(await createList(page, "Продукты"), "Молоко");
  const hike = await createList(page, "Поход");
  await addItem(hike, "Палатка");
  await addItem(hike, "Котелок");

  await visible(page, "tab-search").click();
  await visible(page, "search-input").fill("Палатка");
  await expect(listCard(page, "Продукты")).toHaveCount(0);
  await expect(hike.getByTestId("item-name")).toHaveText(["Палатка"]);
  await expect(hike.locator("mark")).toHaveText(["Палатка"]);

  await visible(page, "search-input").fill("");
  await expect(listCard(page, "Продукты")).toHaveCount(1);
  expectClean(problems);
});

test("изменение в одной вкладке появляется в другой без перезагрузки", async ({ context }) => {
  const first = await context.newPage();
  const second = await context.newPage();
  const problems = [await watchProblems(first), await watchProblems(second)];
  await openApp(first);
  await openApp(second);

  const card = await createList(first, "Общий");
  await expect(listCard(second, "Общий")).toHaveCount(1);
  await addItem(card, "Из первой вкладки");
  await expect(itemRow(listCard(second, "Общий"), "Из первой вкладки")).toHaveCount(1);
  for (const found of problems) expectClean(found);
});
