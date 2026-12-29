import { readFile } from "node:fs/promises";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { buildCloudExport } from "../../src/lib/cloud-export";
import { expectClean, openApp, visible, watchProblems } from "./helpers";

/**
 * Резервная копия через интерфейс: выгрузка, загрузка в чистый профиль,
 * отказ без пароля и на подменённом файле. Данные заводятся через тестовую
 * страницу `e2e.html` (тот же origin, та же база), сравниваются — по
 * содержимому, без id: импорт выдаёт новые.
 */

const PASSWORD = "длинный пароль 42";

type Snapshot = {
  lists: { title: string; note: string | null; items: { name: string; status: string; statusText: string | null; note: string | null; sub: boolean }[]; groups: string[] }[];
  groups: string[];
  trash: string[];
};

async function openHarness(page: Page) {
  await page.goto("/e2e.html");
  await expect(page.getByTestId("harness-status")).toHaveText("ready", { timeout: 30_000 });
}

/** Наполняет основное пространство всем, что должно пережить копию. */
async function seed(page: Page) {
  await openHarness(page);
  await page.evaluate(async () => {
    const space = await harness.space();
    const older = await space.createList({ title: "Старый список" });
    const list = await space.createList({ title: "Покупки" });
    if (!older.id || !list.id) throw new Error("список");
    await space.updateListNote(list.id, "к выходным", null);
    const milk = await space.addItem(list.id, "Молоко");
    const bread = await space.addItem(list.id, "Хлеб");
    if (!milk.id || !bread.id) throw new Error("запись");
    await space.addItem(list.id, "Безлактозное", milk.id);
    await space.setItemStatus(bread.id, "IN_PROGRESS");
    await space.updateItemState(bread.id, "в пекарне");
    await space.updateItemNote(bread.id, "ржаной", null);
    const gone = await space.addItem(list.id, "Лишнее");
    if (!gone.id) throw new Error("запись");
    await space.deleteItem(gone.id);
    const group = await space.createGroup("Быт");
    if (!group.id) throw new Error("группа");
    await space.addListToGroup(list.id, group.id);
  });
}

/** Содержимое пространства без id. */
async function snapshot(page: Page, spaceId?: string): Promise<Snapshot> {
  return page.evaluate(async (id) => {
    const space = await harness.space(id);
    const view = await space.view();
    const groupName = new Map(view.groups.map((g) => [g.id, g.name]));
    return {
      lists: view.lists.map((list) => ({
        title: list.title,
        note: list.note,
        items: list.items.map((item) => ({
          name: item.name,
          status: item.status,
          statusText: item.statusText,
          note: item.note,
          sub: item.parentId !== null,
        })),
        groups: list.groupIds.map((g) => groupName.get(g) ?? "?"),
      })),
      groups: view.groups.map((g) => g.name),
      trash: (await space.trash()).map((entry) => entry.title),
    };
  }, spaceId);
}

async function exportBackup(page: Page, password: string | null): Promise<string> {
  await visible(page, "settings-trigger").click();
  await visible(page, "backup-export-open").click();
  const dialog = page.getByTestId("backup-export-dialog");
  if (password === null) {
    await dialog.getByTestId("backup-plain-toggle").check();
    await expect(dialog.getByTestId("backup-plain-warning")).toBeVisible();
  } else {
    await dialog.getByTestId("backup-password").fill(password);
    await dialog.getByTestId("backup-password-repeat").fill(password);
  }
  const download = page.waitForEvent("download");
  await dialog.getByTestId("backup-export-submit").click();
  const file = await download;
  await expect(dialog).toHaveCount(0);
  return readFile((await file.path()) as string, "utf8");
}

async function chooseFile(page: Page, text: string) {
  await visible(page, "settings-trigger").click();
  await visible(page, "backup-import-open").click();
  await page.getByTestId("backup-import-file").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(text, "utf8"),
  });
}

async function cleanProfile(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = await watchProblems(page);
  await openApp(page);
  return { context, page, problems };
}

test("зашифрованная копия восстанавливается в чистом профиле и только с паролем", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const problems = await watchProblems(page);
  await seed(page);
  const original = await snapshot(page);
  expect(original.lists.map((l) => l.title)).toEqual(["Покупки", "Старый список"]);

  await openApp(page);
  const text = await exportBackup(page, PASSWORD);
  for (const secret of ["Покупки", "Молоко", "ржаной", "Быт"]) expect(text).not.toContain(secret);
  expectClean(problems);

  const fresh = await cleanProfile(browser);
  await chooseFile(fresh.page, text);
  await fresh.page.getByTestId("backup-import-password").fill("не тот пароль 123");
  await fresh.page.getByTestId("backup-import-unlock").click();
  await expect(fresh.page.getByTestId("backup-error")).toBeVisible({ timeout: 30_000 });
  await expect(fresh.page.getByTestId("backup-import-preview")).toHaveCount(0);

  await fresh.page.getByTestId("backup-import-password").fill(PASSWORD);
  await fresh.page.getByTestId("backup-import-unlock").click();
  const preview = fresh.page.getByTestId("backup-import-preview");
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await expect(preview.getByTestId("backup-import-space")).toHaveCount(1);
  await preview.getByTestId("backup-import-submit").click();
  await expect(fresh.page.getByTestId("backup-import-dialog")).toHaveCount(0);
  await expect(fresh.page).toHaveURL(/\/s\/[^/]+$/);
  const importedId = fresh.page.url().split("/s/")[1] as string;

  await openHarness(fresh.page);
  expect(await snapshot(fresh.page, importedId)).toEqual(original);
  // Основное пространство чистого профиля не тронуто: импорт только добавляет.
  expect((await snapshot(fresh.page)).lists).toEqual([]);
  expectClean(fresh.problems);
  await fresh.context.close();
});

test("подменённый или чужой файл отклоняется, открытая копия читается без пароля", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await seed(page);
  await openApp(page);
  const encrypted = await exportBackup(page, PASSWORD);
  const plain = await exportBackup(page, null);
  expect(plain).toContain("Молоко");

  const fresh = await cleanProfile(browser);
  // Один бит шифртекста.
  const envelope = JSON.parse(encrypted);
  const bytes = Buffer.from(envelope.ciphertext, "base64");
  bytes[5] = (bytes[5] ?? 0) ^ 1;
  await chooseFile(fresh.page, JSON.stringify({ ...envelope, ciphertext: bytes.toString("base64") }));
  await fresh.page.getByTestId("backup-import-password").fill(PASSWORD);
  await fresh.page.getByTestId("backup-import-unlock").click();
  await expect(fresh.page.getByTestId("backup-error")).toBeVisible({ timeout: 30_000 });
  await expect(fresh.page.getByTestId("backup-import-preview")).toHaveCount(0);
  await fresh.page.getByTestId("backup-cancel").click();

  // Открытая копия с испорченной ссылкой.
  const broken = JSON.parse(plain);
  broken.data.spaces[0].items[0].listRef = "nowhere";
  await chooseFile(fresh.page, JSON.stringify(broken));
  await expect(fresh.page.getByTestId("backup-error")).toBeVisible();
  await expect(fresh.page.getByTestId("backup-import-preview")).toHaveCount(0);
  await fresh.page.getByTestId("backup-cancel").click();

  // Чужой JSON.
  await chooseFile(fresh.page, JSON.stringify({ hello: "world" }));
  await expect(fresh.page.getByTestId("backup-error")).toBeVisible();
  await fresh.page.getByTestId("backup-cancel").click();

  // Целая открытая копия.
  await chooseFile(fresh.page, plain);
  await expect(fresh.page.getByTestId("backup-import-preview")).toBeVisible();
  await fresh.page.getByTestId("backup-import-submit").click();
  await expect(fresh.page.getByTestId("backup-import-dialog")).toHaveCount(0);
  await expect(visible(fresh.page, "list-card")).toHaveCount(2);
  expectClean(fresh.problems);
  await fresh.context.close();
});

test("повторный импорт добавляет новое пространство и не трогает существующие", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = await watchProblems(page);
  await seed(page);
  const before = await snapshot(page);
  await openApp(page);
  const plain = await exportBackup(page, null);
  await chooseFile(page, plain);
  await page.getByTestId("backup-import-submit").click();
  await expect(page.getByTestId("backup-import-dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/s\/[^/]+$/);
  const importedId = page.url().split("/s/")[1] as string;
  await openHarness(page);
  expect(await snapshot(page)).toEqual(before);
  expect(await snapshot(page, importedId)).toEqual(before);
  expectClean(problems);
});

test("файл из облачного приложения импортируется с тем же порядком", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = await watchProblems(page);
  const item = (id: string, name: string, parentId: string | null = null) => ({
    id,
    parentId,
    name,
    note: null,
    statusText: null,
    isCompleted: false,
    status: "NOT_STARTED" as const,
  });
  const file = buildCloudExport(
    [
      {
        name: null,
        isDefault: true,
        lists: [
          { id: "old", title: "Старый", note: "к выходным", items: [] },
          {
            id: "mid",
            title: "Покупки",
            note: null,
            // Подпункты в выгрузке могут стоять раньше своего пункта.
            items: [
              item("s1", "Первый", "milk"),
              item("bread", "Хлеб"),
              item("s2", "Второй", "milk"),
              { ...item("milk", "Молоко"), statusText: "в пути" },
              { ...item("cheese", "Сыр"), note: "твёрдый", isCompleted: true },
            ],
          },
          { id: "new", title: "Новый", note: null, items: [] },
        ],
        groups: [
          { id: "g2", name: "Работа", listIds: [] },
          { id: "g1", name: "Быт", listIds: ["old", "mid"] },
        ],
      },
      { name: "Дача", isDefault: false, lists: [{ id: "d", title: "Грядки", note: null, items: [] }], groups: [] },
    ],
    new Date(),
  );
  if (!file.ok) throw new Error(file.where);

  await openApp(page);
  await chooseFile(page, file.text);
  await expect(page.getByTestId("backup-import-space")).toHaveCount(2);
  await page.getByTestId("backup-import-submit").click();
  await expect(page.getByTestId("backup-import-dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/s\/[^/]+$/);
  const importedId = page.url().split("/s/")[1] as string;

  await openHarness(page);
  const plain = { status: "NOT_STARTED", statusText: null, note: null, sub: false };
  const imported = await snapshot(page, importedId);
  expect(imported.groups).toEqual(["Работа", "Быт"]);
  expect(imported.lists.map((list) => [list.title, list.note, list.groups])).toEqual([
    ["Новый", null, []],
    ["Покупки", null, ["Быт"]],
    ["Старый", "к выходным", ["Быт"]],
  ]);
  const items = imported.lists[1]?.items ?? [];
  expect(items.filter((row) => !row.sub)).toEqual([
    { ...plain, name: "Хлеб" },
    { ...plain, name: "Молоко", statusText: "в пути" },
    { ...plain, name: "Сыр", note: "твёрдый", status: "COMPLETED" },
  ]);
  expect(items.filter((row) => row.sub).map((row) => row.name)).toEqual(["Первый", "Второй"]);
  expectClean(problems);
});
