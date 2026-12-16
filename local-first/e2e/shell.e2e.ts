import { expect, test } from "@playwright/test";

import { watchProblems } from "./helpers";

/**
 * Оболочка нового приложения: четыре языка, обе темы и отсутствие нарушений
 * CSP под production-заголовками из `vercel.json`.
 */

const LOCALES = ["ru", "vi", "en", "ja"] as const;
const THEMES = ["light", "dark"] as const;

for (const locale of LOCALES) {
  for (const theme of THEMES) {
    test(`оболочка: ${locale}, ${theme}`, async ({ browser }) => {
      const context = await browser.newContext({
        locale,
        colorScheme: theme,
      });
      const page = await context.newPage();
      const problems = await watchProblems(page);

      const response = await page.goto("/");
      expect(response?.headers()["content-security-policy"]).toContain(
        "default-src 'none'",
      );

      await expect(page.getByTestId("app-title")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByTestId("locale-select")).toHaveValue(locale);
      await expect(page.getByTestId("device-hint")).not.toBeEmpty();
      await expect(page.getByTestId("theme-toggle")).toHaveAttribute(
        "data-theme",
        theme,
      );
      if (theme === "dark") {
        await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      } else {
        await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
      }

      expect(problems.csp).toEqual([]);
      expect(problems.errors).toEqual([]);
      await context.close();
    });
  }
}

test("выбор языка меняет текст и сохраняется после перезагрузки", async ({
  page,
}) => {
  const problems = await watchProblems(page);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const english = await page.getByTestId("device-hint").textContent();

  await page.getByTestId("locale-select").selectOption("ja");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByTestId("device-hint")).not.toHaveText(
    english ?? "",
  );

  await page.reload();
  await expect(page.getByTestId("locale-select")).toHaveValue("ja");
  expect(problems.csp).toEqual([]);
  expect(problems.errors).toEqual([]);
});

test.describe("тема до первой отрисовки", () => {
  // Тест придерживает модуль приложения через `page.route`, а запросы, на
  // которые отвечает service worker, мимо него не проходят. Офлайн-кэш
  // проверяет `pwa.e2e.ts`, здесь он только сделал бы тест зависимым от того,
  // успел ли SW установиться до перезагрузки.
  test.use({ serviceWorkers: "block" });

  test("явный выбор темы сильнее системной и применяется до первой отрисовки", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    const problems = await watchProblems(page);
    await page.goto("/");
    await expect(page.getByTestId("theme-toggle")).toHaveAttribute(
      "data-theme",
      "light",
    );

    await page.getByTestId("theme-toggle").click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);

    // Класс должен стоять уже после разбора <head>, до запуска модулей React:
    // это работа public/theme-init.js, и правило в нём совпадает с src/theme.ts.
    // Модуль приложения придерживается, пока проверяется документ без React.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/assets\/index-[^/]*\.js$/, async (route) => {
      await held;
      await route.continue();
    });
    // DOMContentLoaded ждёт модульные скрипты, поэтому ждём сам элемент #root.
    await page.reload({ waitUntil: "commit" });
    await page.waitForFunction(() => document.getElementById("root") !== null);
    const beforeReact = await page.evaluate(() => ({
      dark: document.documentElement.classList.contains("dark"),
      rendered: (document.getElementById("root")?.childElementCount ?? 0) > 0,
    }));
    release();
    expect(beforeReact).toEqual({ dark: true, rendered: false });
    await expect(page.getByTestId("theme-toggle")).toHaveAttribute(
      "data-theme",
      "dark",
    );
    expect(problems.csp).toEqual([]);
    expect(problems.errors).toEqual([]);
  });
});
