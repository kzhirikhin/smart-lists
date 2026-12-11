import { expect, test } from "@playwright/test";

import {
  addItem,
  createList,
  expectClean,
  itemRow,
  openApp,
  reloadSaved,
  visible,
  watchProblems,
} from "./helpers";

/**
 * Переходы при появлении нового. Без облака изменение приходит за один кадр,
 * поэтому новое содержимое проявляется CSS-анимацией — и только новое: то,
 * что было при открытии, не анимируется.
 */

const animationName = (locator: import("@playwright/test").Locator) =>
  locator.evaluate((node) => getComputedStyle(node).animationName);

test("новые список и запись проявляются, прежние — нет", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Анимации");
  // Обёртка с анимацией — снаружи карточки: трансформ карточки занят dnd-kit.
  const wrapper = page.locator(".card-enter").filter({ has: card });
  await expect(wrapper).toHaveCount(1);
  // Класс снимается после анимации, чтобы не проиграть её повторно.
  await expect(wrapper).toHaveCount(0);

  await addItem(card, "Новая");
  const row = itemRow(card, "Новая");
  await expect(row).toHaveClass(/\brow-enter\b/);
  expect(await animationName(row)).toBe("row-enter");
  await expect(row).not.toHaveClass(/\brow-enter\b/);

  await reloadSaved(page);
  await expect(itemRow(visible(page, "list-card"), "Новая")).not.toHaveClass(/\brow-enter\b/);
  await expect(page.locator(".card-enter")).toHaveCount(0);
  expectClean(problems);
});

test("при «уменьшить движение» новое появляется без анимации", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const problems = await watchProblems(page);
  await openApp(page);
  const card = await createList(page, "Без движения");
  await addItem(card, "Строка");
  const row = itemRow(card, "Строка");
  await expect(row).toHaveClass(/\brow-enter\b/);
  expect(await animationName(row)).toBe("none");
  expectClean(problems);
});

test("содержимое пространства проявляется при переключении", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await visible(page, "space-switcher-trigger").click();
  await visible(page, "space-create-open").click();
  await visible(page, "space-name-input").fill("Второе");
  await visible(page, "space-name-save").click();
  await expect(visible(page, "space-current-name")).toHaveText("Второе");
  const content = page.locator(".content-enter");
  await expect(content).toHaveCount(1);
  expect(await animationName(content)).toBe("content-enter");
  expectClean(problems);
});
