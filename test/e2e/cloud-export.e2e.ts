/**
 * @file cloud-export.e2e.ts
 * @description Кнопка «Экспорт в файл» в настройках скачивает свои данные.
 *
 * Состав файла разбирают интеграционные тесты, его совместимость с новым
 * приложением — `local-first/src/backup/cloud-export.test.ts`. Здесь — путь
 * от кнопки до файла на диске.
 */

import { readFile } from "node:fs/promises";

import { expect, test } from "./fixtures";
import { makeItems, makeList, makeSpace } from "./factories";
import { openSpace, visible } from "./helpers";

for (const [variant, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test(`экспорт скачивает файл со всеми пространствами: ${variant}`, async ({ page, user, db }) => {
    await page.setViewportSize(viewport);
    const work = await makeSpace(db, user.id, "Работа");
    const list = await makeList(db, user.id, user.defaultSpaceId, { title: "Покупки" });
    await makeItems(db, list.id, ["Молоко", "Хлеб"]);
    await makeList(db, user.id, work.id, { title: "Отчёт" });

    await openSpace(page, user);
    await visible(page, `settings-trigger-${variant}`).click();
    const download = page.waitForEvent("download");
    await visible(page, "cloud-export").click();
    const file = await download;

    expect(file.suggestedFilename()).toMatch(/^smart-lists-cloud-\d{4}-\d{2}-\d{2}\.json$/);
    const { format, data } = JSON.parse(await readFile(await file.path(), "utf8"));
    expect(format).toBe("smart-lists-backup");
    expect(
      data.spaces.map((space: { lists: { title: string }[]; items: { name: string }[] }) => [
        space.lists.map(({ title }) => title),
        space.items.map(({ name }) => name),
      ]),
    ).toEqual([
      [["Покупки"], ["Молоко", "Хлеб"]],
      [["Отчёт"], []],
    ]);
  });
}
