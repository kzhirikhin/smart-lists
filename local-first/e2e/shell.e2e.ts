import { expect, test, type Page } from "@playwright/test";

/**
 * Оболочка нового приложения: четыре языка, обе темы и отсутствие нарушений
 * CSP под production-заголовками из `vercel.json`.
 */

const LOCALES = ["ru", "vi", "en", "ja"] as const;
const THEMES = ["light", "dark"] as const;

type Problems = { csp: string[]; errors: string[] };

/**
 * Собирает нарушения CSP и ошибки страницы. Слушатель ставится до загрузки
 * документа: нарушение во время разбора `<head>` иначе прошло бы незамеченным.
 */
async function watchProblems(page: Page): Promise<Problems> {
  const problems: Problems = { csp: [], errors: [] };
  await page.exposeFunction("__reportCsp", (text: string) => {
    problems.csp.push(text);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportCsp: (t: string) => void })
        .__reportCsp;
      report(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  page.on("pageerror", (error) => problems.errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.errors.push(message.text());
  });
  return problems;
}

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
      await expect(page.getByTestId("shell-placeholder")).not.toBeEmpty();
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
  const english = await page.getByTestId("shell-placeholder").textContent();

  await page.getByTestId("locale-select").selectOption("ja");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByTestId("shell-placeholder")).not.toHaveText(
    english ?? "",
  );

  await page.reload();
  await expect(page.getByTestId("locale-select")).toHaveValue("ja");
  expect(problems.csp).toEqual([]);
  expect(problems.errors).toEqual([]);
});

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
