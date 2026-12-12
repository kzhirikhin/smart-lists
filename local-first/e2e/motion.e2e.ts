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

/**
 * Записывает переезды карточек — вызовы Web Animations со сдвигом у узлов с
 * `data-flip-id`. Сам переезд длится доли секунды, и поймать его по
 * координатам ненадёжно; прозрачность framer-motion сюда не попадает.
 */
async function recordFlips(page: import("@playwright/test").Page): Promise<void> {
  await page.addInitScript(() => {
    const moved: string[] = [];
    (window as unknown as { __flip: string[] }).__flip = moved;
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<Element["animate"]>) {
      const id = (this as HTMLElement).dataset?.flipId;
      if (id && JSON.stringify(args[0]).includes("translate(")) moved.push(id);
      return original.apply(this, args);
    };
  });
}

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

test("переключение пространства — без заглушки загрузки, со сменой содержимого", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await createList(page, "Первое");
  await visible(page, "space-switcher-trigger").click();
  await visible(page, "space-create-open").click();
  await visible(page, "space-name-input").fill("Второе");
  await visible(page, "space-name-save").click();
  await expect(visible(page, "space-current-name")).toHaveText("Второе");

  // Следим за документом во время переключения: заглушка не должна появиться
  // ни на кадр, а старое содержимое должно уйти классом `content-leave`.
  await page.evaluate(() => {
    const seen = { skeleton: false, leave: false };
    (window as unknown as { __switch: typeof seen }).__switch = seen;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="lists-skeleton"]')) seen.skeleton = true;
      if (document.querySelector(".content-leave")) seen.leave = true;
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  });
  await page.goBack();
  await expect(visible(page, "space-current-name")).not.toHaveText("Второе");
  await expect(visible(page, "list-card")).toHaveCount(1);
  await expect(page.locator(".content-leave")).toHaveCount(0);
  const seen = await page.evaluate(
    () => (window as unknown as { __switch: { skeleton: boolean; leave: boolean } }).__switch,
  );
  expect(seen).toEqual({ skeleton: false, leave: true });
  expectClean(problems);
});

test("при новом списке соседние карточки переезжают плавно", async ({ page }) => {
  await recordFlips(page);
  const problems = await watchProblems(page);
  await openApp(page);
  await createList(page, "Один");
  await createList(page, "Два");
  await createList(page, "Три");
  const flips = () =>
    page.evaluate(() => (window as unknown as { __flip: string[] }).__flip.length);
  const before = await flips();
  await createList(page, "Четыре");
  await expect.poll(flips).toBeGreaterThan(before);
  // Перескочившая в другую колонку карточка не оставляет видимой копии.
  await expect(visible(page, "list-card")).toHaveCount(4);
  expectClean(problems);
});

test("при «уменьшить движение» карточки не переезжают", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await recordFlips(page);
  const problems = await watchProblems(page);
  await openApp(page);
  await createList(page, "Один");
  await createList(page, "Два");
  await createList(page, "Три");
  await createList(page, "Четыре");
  await expect(visible(page, "list-card")).toHaveCount(4);
  expect(await page.evaluate(() => (window as unknown as { __flip: string[] }).__flip)).toEqual([]);
  expectClean(problems);
});

test("при возврате в пространство вид не перестраивается после показа", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await visible(page, "group-create-open").click();
  await visible(page, "group-create-input").fill("Дом");
  await visible(page, "group-create-submit").click();
  await visible(page, "group-chip").click();
  await expect(visible(page, "lists-group-view")).not.toHaveAttribute("data-group-id", "all");
  // Создан при активной группе — значит, в ней.
  const card = await createList(page, "Свёрнутый");
  await card.getByTestId("list-collapse-toggle").click();
  await expect(card).toHaveAttribute("data-collapsed", "true");
  const homePath = new URL(page.url()).pathname;

  await visible(page, "space-switcher-trigger").click();
  await visible(page, "space-create-open").click();
  await visible(page, "space-name-input").fill("Второе");
  await visible(page, "space-name-save").click();
  await expect(visible(page, "space-current-name")).toHaveText("Второе");
  await expect(page.locator(".content-leave")).toHaveCount(0);

  // Каждый кадр записываем группу и свёрнутость карточки. Настройки вида,
  // восстановленные эффектом после показа, давали сначала кадры со всеми
  // списками и раскрытой карточкой, а затем перестройку на глазах.
  await page.evaluate(() => {
    const frames: string[] = [];
    (window as unknown as { __frames: string[] }).__frames = frames;
    const tick = () => {
      const view = document.querySelector('[data-testid="lists-group-view"]');
      const card = document.querySelector('[data-testid="list-card"]');
      if (card) {
        frames.push(
          `${view?.getAttribute("data-group-id")}|${card.getAttribute("data-collapsed")}`,
        );
      }
      if (frames.length < 30) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goBack();
  await expect(page).toHaveURL(homePath);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __frames: string[] }).__frames.length))
    .toBe(30);
  const frames = await page.evaluate(() => (window as unknown as { __frames: string[] }).__frames);
  expect(frames.filter((frame) => frame.startsWith("all|") || frame.endsWith("|false"))).toEqual([]);
  expectClean(problems);
});
