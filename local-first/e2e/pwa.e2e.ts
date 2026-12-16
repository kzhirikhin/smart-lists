import { expect, test, type Page } from "@playwright/test";

import { createList, expectClean, listCard, openApp, reloadSaved, visible, watchProblems } from "./helpers";

/**
 * Офлайн-запуск и обновление по кнопке — против настоящей production-сборки
 * с её `sw.js` под production-CSP. Логика выбора ответа и обновления
 * покрыта юнит-тестами `src/pwa/*.test.ts`; здесь — что это работает в
 * браузере целиком.
 */

/** Ждёт, когда страницей управляет service worker: файлы версии уже в кэше. */
async function waitControlled(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 30_000 })
    .toBe(true);
}

const cacheNames = (page: Page) => page.evaluate(() => caches.keys());

test("после первой загрузки приложение открывается и работает без сети", async ({ page, context }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await createList(page, "В дорогу");
  await waitControlled(page);
  await reloadSaved(page);
  // Первая установка — не «новая версия».
  await expect(visible(page, "update-banner")).toHaveCount(0);

  await context.setOffline(true);
  // Сеть действительно выключена: файл вне кэша не загружается.
  const networkFails = await page.evaluate(() =>
    fetch(`/not-in-cache-${Date.now()}`).then(
      () => false,
      () => true,
    ),
  );
  expect(networkFails).toBe(true);
  // Отказ этой пробы браузер пишет в консоль; всё, что откажет дальше, —
  // уже настоящая проблема офлайн-запуска.
  problems.errors.length = 0;

  await page.reload();
  await expect(visible(page, "create-list-form")).toBeVisible();
  await expect(listCard(page, "В дорогу")).toBeVisible();

  // Любой адрес приложения открывается из кэша, а правки сохраняются.
  await createList(page, "Без сети");
  const spaceUrl = page.url();
  await page.goto(`${spaceUrl.replace(/\/$/, "")}/trash`);
  await expect(visible(page, "trash-screen")).toBeVisible();
  await page.goto(spaceUrl);
  await expect(listCard(page, "Без сети")).toBeVisible();
  expectClean(problems);
});

test("новая версия не применяется без кнопки, а по кнопке — применяется", async ({ page, context }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await waitControlled(page);
  const [current] = await cacheNames(page);
  expect(current).toMatch(/^smart-lists-[0-9a-f]{16}$/);

  // «Новый деплой»: тот же sw.js, но с другой версией (vite.config.ts).
  await context.addCookies([{ name: "e2e-next-deploy", value: "1", url: new URL(page.url()).origin }]);
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });
  await expect(visible(page, "update-banner")).toBeVisible({ timeout: 30_000 });

  // Без кнопки: перезагрузка оставляет прежнюю версию, плашка остаётся.
  await page.reload();
  await expect(visible(page, "create-list-form")).toBeVisible();
  await expect(visible(page, "update-banner")).toBeVisible();
  expect(await cacheNames(page)).toContain(current);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting !== null)).toBe(
    true,
  );

  // По кнопке: страница перезагружается сама, прежний кэш удалён.
  const reloaded = page.waitForEvent("load");
  await visible(page, "update-apply").click();
  await reloaded;
  await expect(visible(page, "create-list-form")).toBeVisible();
  await expect(visible(page, "update-banner")).toHaveCount(0);
  expect(await cacheNames(page)).toEqual([`${current}-next`]);
  expectClean(problems);
});

test("приложение устанавливаемо, пункт установки открывает системное окно", async ({ page }) => {
  const problems = await watchProblems(page);
  await openApp(page);
  await waitControlled(page);

  // Проверка самого Chromium: manifest, иконки, service worker.
  const cdp = await page.context().newCDPSession(page);
  const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as {
    installabilityErrors: unknown[];
  };
  expect(installabilityErrors).toEqual([]);

  // Без вовлечённости пользователя Chromium событие не присылает — его
  // заменяет такое же событие с подставным `prompt`.
  await page.evaluate(() => {
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt: async () => {
        (window as unknown as { prompted: boolean }).prompted = true;
      },
    });
    window.dispatchEvent(event);
  });
  await visible(page, "settings-trigger").click();
  const install = visible(page, "app-install");
  await expect(install).toHaveAttribute("data-mode", "prompt");
  await install.click();
  expect(await page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
  await expect(install).toHaveCount(0);

  await expect(visible(page, "storage-persistence")).toHaveAttribute("data-state", /^(persisted|not-persisted)$/);
  expectClean(problems);
});

test.describe("iPhone", () => {
  test.use({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    hasTouch: true,
  });

  test("пункт установки показывает подсказку для Safari", async ({ page }) => {
    const problems = await watchProblems(page);
    await openApp(page);
    await visible(page, "settings-trigger").click();
    const install = visible(page, "app-install");
    await expect(install).toHaveAttribute("data-mode", "ios");
    await install.click();
    await expect(visible(page, "app-install-ios-hint")).toBeVisible();
    expectClean(problems);
  });
});
