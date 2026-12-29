import { expect, test as base, type Browser, type Page } from "@playwright/test";

import { addItem, createList, expectClean, itemRow, listCard, openApp, visible, watchProblems } from "./helpers";
import { createRelay, type Relay } from "./relay";

/**
 * Синхронизация между двумя «устройствами»: у каждого свой контекст браузера,
 * то есть своя база и свой localStorage, а сервер — настоящий, свой у теста.
 */

const ORIGIN = "http://127.0.0.1:4173";
const WRONG_CODE = "0".repeat(64);

type Device = { page: Page; requests: string[] };

const test = base.extend<{ relay: Relay }>({
  // eslint-disable-next-line no-empty-pattern -- так Playwright объявляет фикстуру без зависимостей
  relay: async ({}, use) => {
    const relay = await createRelay(ORIGIN);
    await use(relay);
    await relay.dispose();
  },
});

async function newDevice(browser: Browser, relay: Relay): Promise<Device> {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await context.addInitScript((url) => localStorage.setItem("e2e-sync-url", url), relay.url);
  const page = await context.newPage();
  const requests: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(`${ORIGIN}/`)) requests.push(request.url());
  });
  page.on("websocket", (socket) => requests.push(socket.url()));
  return { page, requests };
}

async function openHarness(page: Page) {
  await page.goto("/e2e.html");
  await expect(page.getByTestId("harness-status")).toHaveText("ready", { timeout: 30_000 });
}

const syncStatus = (page: Page) => page.evaluate(() => harness.sync?.get().status);
const serverOwners = (page: Page) => page.evaluate(() => harness.serverOwners());
const settled = (page: Page) => expect.poll(() => syncStatus(page), { timeout: 20_000 }).toBe("synced");

/** Названия списков и записей основного пространства — одной строкой на список. */
const contents = (page: Page) =>
  page.evaluate(async () => {
    const view = await (await harness.space()).view();
    return view.lists.map((list) => `${list.title}: ${list.items.map((item) => item.name).sort().join(", ")}`).sort();
  });

const addList = (page: Page, title: string, ...items: string[]) =>
  page.evaluate(
    async ({ title, items }) => {
      const store = await harness.space();
      const id = (await store.createList({ title })).id as string;
      for (const item of items) await store.addItem(id, item);
      return id;
    },
    { title, items },
  );

/** Первое устройство с включённой синхронизацией основного пространства. */
async function firstDevice(browser: Browser, relay: Relay): Promise<Device> {
  const device = await newDevice(browser, relay);
  await openHarness(device.page);
  await relay.start(await device.page.evaluate(() => harness.sync?.serverCode ?? ""));
  await device.page.evaluate(() => harness.sync?.setSynced(harness.defaultSpaceId, true));
  await settled(device.page);
  return device;
}

/** Второе устройство: о первом ему известна только фраза. */
async function secondDevice(browser: Browser, relay: Relay, first: Device): Promise<Device> {
  const mnemonic = await first.page.evaluate(() => harness.db.appOwner.mnemonic);
  const device = await newDevice(browser, relay);
  await openHarness(device.page);
  await device.page.evaluate((words) => harness.restore(words), mnemonic);
  await openHarness(device.page);
  await settled(device.page);
  return device;
}

const setPaused = (page: Page, paused: boolean) => page.evaluate((value) => harness.sync?.setPaused(value), paused);

/** Устройства сошлись: одинаковое содержимое и ничего не осталось неотправленным. */
async function expectSame(devices: Device[], expected: string[]) {
  for (const { page } of devices) {
    await expect.poll(() => contents(page), { timeout: 30_000 }).toEqual(expected);
    await settled(page);
  }
}

test("пока синхронизация выключена, приложение никуда не обращается", async ({ browser, relay }) => {
  const { page, requests } = await newDevice(browser, relay);
  await openHarness(page);
  await addList(page, "Покупки", "Хлеб");
  await page.waitForTimeout(500);
  expect(await syncStatus(page)).toBe("off");
  expect(requests).toEqual([]);
});

test("включение, второе устройство по фразе, пауза и выключение через окно", async ({ browser, relay }) => {
  test.setTimeout(90_000);
  const first = await newDevice(browser, relay);
  const { page } = first;
  const problems = await watchProblems(page);
  await relay.start(WRONG_CODE);
  await openApp(page);
  const offHint = await page.getByTestId("device-hint").textContent();
  await addItem(await createList(page, "Покупки"), "Хлеб");

  const openSync = async (target: Page) => {
    await visible(target, "settings-trigger").click();
    await visible(target, "sync-open").click();
    await expect(target.getByTestId("sync-dialog")).toBeVisible();
  };
  const status = (target: Page) => target.getByTestId("sync-status");

  // Сервер ещё не знает эту фразу: окно показывает код для его настроек.
  await openSync(page);
  await expect(page.getByTestId("sync-space")).toHaveCount(1);
  await expect(status(page)).toHaveCount(0);
  await page.getByTestId("sync-space").click();
  await expect(status(page)).toHaveAttribute("data-status", "refused");
  const code = (await page.getByTestId("sync-code").textContent()) ?? "";
  await relay.start(code);
  await expect(status(page)).toHaveAttribute("data-status", "synced", { timeout: 20_000 });
  await expect(page.getByTestId("sync-space")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("sync-close").click();
  await expect(page.getByTestId("device-hint")).not.toHaveText(offHint ?? "");

  // Фраза с первого устройства.
  await visible(page, "settings-trigger").click();
  await visible(page, "security-open").click();
  await page.getByTestId("security-phrase-open").click();
  await page.getByTestId("phrase-reveal").click();
  const words = await page.getByTestId("phrase-word").locator("span:last-child").allTextContents();
  await page.keyboard.press("Escape");
  await page.getByTestId("security-close").click();

  const second = await newDevice(browser, relay);
  await openApp(second.page);
  await visible(second.page, "settings-trigger").click();
  await visible(second.page, "security-open").click();
  await second.page.getByTestId("security-restore-open").click();
  await second.page.getByTestId("restore-phrase").fill(words.join(" "));
  await second.page.getByTestId("restore-submit").click();
  await second.page.getByTestId("restore-confirm").click();
  const secondCard = listCard(second.page, "Покупки");
  await expect(secondCard).toBeVisible({ timeout: 20_000 });
  await expect(itemRow(secondCard, "Хлеб")).toBeVisible();

  // Правки идут в обе стороны без перезагрузки.
  await addItem(secondCard, "Молоко");
  await expect(itemRow(listCard(page, "Покупки"), "Молоко")).toBeVisible({ timeout: 10_000 });

  // Пауза: правка остаётся здесь, после снятия уходит.
  await openSync(page);
  await page.getByTestId("sync-pause").click();
  await expect(status(page)).toHaveAttribute("data-status", "paused");
  await expect(page.getByTestId("sync-space")).toBeDisabled();
  await page.getByTestId("sync-close").click();
  await addItem(listCard(page, "Покупки"), "Сыр");
  await second.page.waitForTimeout(700);
  await expect(itemRow(secondCard, "Сыр")).toHaveCount(0);
  await openSync(page);
  await page.getByTestId("sync-pause").click();
  await expect(itemRow(secondCard, "Сыр")).toBeVisible({ timeout: 10_000 });

  // Выключение: сначала вопрос; списки остаются на обоих устройствах.
  await page.getByTestId("sync-space").click();
  await page.getByTestId("sync-off-cancel").click();
  await expect(page.getByTestId("sync-space")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("sync-space").click();
  await page.getByTestId("sync-off-confirm").click();
  await expect(page.getByTestId("sync-pause")).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId("sync-space")).toHaveAttribute("aria-checked", "false");
  await page.getByTestId("sync-close").click();
  await expect(second.page.getByTestId("device-hint")).toHaveText(
    (await page.getByTestId("device-hint").textContent()) ?? "",
    { timeout: 20_000 },
  );
  await expect(itemRow(listCard(page, "Покупки"), "Сыр")).toBeVisible();
  await expect(itemRow(secondCard, "Сыр")).toBeVisible();
  // Отказ сервера браузер сам пишет в консоль; других ошибок быть не должно.
  problems.errors = problems.errors.filter((text) => !/401|ERR_CONNECTION|WebSocket/.test(text));
  expectClean(problems);
});

test("правки без связи сходятся, а сервер хранит только включённое", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  const listId = await addList(first.page, "Общий", "Один");
  const privateOwner = await first.page.evaluate(async () => {
    const id = (await harness.spaces.create("Личное")).id as string;
    await (await harness.space(id)).createList({ title: "Не для сервера" });
    return (await harness.spaces.get(id))?.owner.id;
  });
  const second = await secondDevice(browser, relay, first);
  await expectSame([first, second], ["Общий: Один"]);
  const owners = await serverOwners(first.page);
  expect(owners).toHaveLength(2);
  expect(owners).not.toContain(privateOwner);
  // Название несинхронизируемого пространства видно, содержимое — нет.
  const seen = await second.page.evaluate(async () => {
    const space = (await harness.spaces.list()).find((s) => s.name === "Личное");
    return space && (await (await harness.space(space.id)).view()).lists.length;
  });
  expect(seen).toBe(0);

  const code = await first.page.evaluate(() => harness.sync?.serverCode ?? "");
  await relay.stop();
  await expect.poll(() => syncStatus(first.page), { timeout: 20_000 }).toBe("offline");
  const add = (device: Device, name: string) =>
    device.page.evaluate(async ({ listId, name }) => (await harness.space()).addItem(listId, name), { listId, name });
  await add(first, "С первого");
  await add(second, "Со второго");
  await relay.start(code);
  await expectSame([first, second], ["Общий: Один, С первого, Со второго"]);
});

test("очистка корзины стирает прежнее и на сервере, и на другом устройстве, а неотправленное сохраняет", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  const listId = await addList(first.page, "Общий", "Один");
  await addList(first.page, "Лишний", "Секрет");
  const second = await secondDevice(browser, relay, first);
  await expectSame([first, second], ["Лишний: Секрет", "Общий: Один"]);
  const oldOwner = await first.page.evaluate(async () => (await harness.spaces.list())[0]?.owner.id as string);

  // Второе устройство без связи: у него есть правка, о которой никто не знает.
  await setPaused(second.page, true);
  await second.page.evaluate(async (id) => (await harness.space()).addItem(id, "Неотправленное"), listId);

  const result = await first.page.evaluate(async () => {
    const store = await harness.space();
    const extra = (await store.view()).lists.find((list) => list.title === "Лишний");
    await store.deleteList(extra?.id ?? "");
    return harness.spaces.emptyTrash(harness.defaultSpaceId, harness.sync?.uploadOwner);
  });
  expect(result).toEqual({ success: true });
  await settled(first.page);
  await expect.poll(() => serverOwners(first.page)).not.toContain(oldOwner);

  await setPaused(second.page, false);
  await expectSame([first, second], ["Общий: Неотправленное, Один"]);
  for (const { page } of [first, second]) {
    await expect
      .poll(() => page.evaluate((id) => harness.historyCount(id as Parameters<typeof harness.historyCount>[0]), oldOwner), { timeout: 20_000 })
      .toBe(0);
    expect(await page.evaluate(async () => (await (await harness.space()).trash()).length)).toBe(0);
  }
  expect(await serverOwners(second.page)).toHaveLength(2);
  expect(await serverOwners(second.page)).not.toContain(oldOwner);
});

test("корзину очистили на двух устройствах сразу: списки обоих целы", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  await addList(first.page, "Общий", "Один");
  const second = await secondDevice(browser, relay, first);
  await expectSame([first, second], ["Общий: Один"]);
  const empty = (device: Device, title: string) =>
    device.page.evaluate(async (title) => {
      const result = await harness.spaces.emptyTrash(harness.defaultSpaceId, harness.sync?.uploadOwner);
      await (await harness.space()).createList({ title });
      return result;
    }, title);
  await Promise.all([empty(first, "После А"), empty(second, "После Б")]);
  await expectSame([first, second], ["Общий: Один", "После А: ", "После Б: "]);
  await expect.poll(async () => (await serverOwners(first.page)).length, { timeout: 20_000 }).toBe(2);
});

test("две вкладки одного устройства: очистка корзины в одной не мешает другой", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  const listId = await addList(first.page, "Общий", "Один");
  const second = await secondDevice(browser, relay, first);
  const tab: Device = { page: await first.page.context().newPage(), requests: [] };
  await openHarness(tab.page);
  await settled(tab.page);
  const result = await first.page.evaluate(() =>
    harness.spaces.emptyTrash(harness.defaultSpaceId, harness.sync?.uploadOwner),
  );
  expect(result).toEqual({ success: true });
  await tab.page.evaluate(async (id) => (await harness.space()).addItem(id, "Из вкладки"), listId);
  await expectSame([first, tab, second], ["Общий: Из вкладки, Один"]);
  // Пауза — на всё устройство, а не на вкладку.
  await setPaused(first.page, true);
  await expect.poll(() => syncStatus(tab.page)).toBe("paused");
});

test("без связи корзина синхронизируемого пространства не очищается", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  await addList(first.page, "Общий", "Один");
  await settled(first.page);
  await relay.stop();
  const result = await first.page.evaluate(() =>
    harness.spaces.emptyTrash(harness.defaultSpaceId, harness.sync?.uploadOwner),
  );
  expect(result).toEqual({ success: false, error: "offline" });
  expect(await contents(first.page)).toEqual(["Общий: Один"]);
  expect(await first.page.evaluate(() => harness.historyOwners())).toBe(2);
});

test("устройство, пролежавшее без сети, не возвращает на сервер стёртое", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  await addList(first.page, "Общий", "Один");
  const second = await secondDevice(browser, relay, first);
  await expectSame([first, second], ["Общий: Один"]);
  await setPaused(second.page, true);
  await addList(second.page, "Второе", "Два");

  await first.page.evaluate(() => harness.sync?.setSynced(harness.defaultSpaceId, false));
  await expect.poll(() => syncStatus(first.page), { timeout: 20_000 }).toBe("off");
  expect(await serverOwners(first.page)).toEqual([]);

  await setPaused(second.page, false);
  await expect.poll(() => syncStatus(second.page), { timeout: 20_000 }).toBe("off");
  expect(await serverOwners(first.page)).toEqual([]);
  expect(await contents(second.page)).toEqual(["Второе: Два", "Общий: Один"]);
  expect(await contents(first.page)).toEqual(["Общий: Один"]);
  expect(await second.page.evaluate(async () => (await harness.spaces.list())[0]?.synced)).toBe(false);
});

test("удалённое пространство стирается со второго устройства и с сервера", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  const spaceId = await first.page.evaluate(async () => {
    const id = (await harness.spaces.create("Поездка")).id as string;
    await (await harness.space(id)).createList({ title: "Вещи" });
    await harness.sync?.setSynced(id, true);
    return id;
  });
  await settled(first.page);
  const second = await secondDevice(browser, relay, first);
  const lists = () =>
    second.page.evaluate(async (id) => {
      const known = (await harness.spaces.list()).some((space) => space.id === id);
      return known ? (await (await harness.space(id)).view()).lists.length : -1;
    }, spaceId);
  await expect.poll(lists, { timeout: 20_000 }).toBe(1);
  expect(await serverOwners(first.page)).toHaveLength(3);

  await first.page.evaluate(async (id) => {
    await harness.spaces.trash(id);
    await harness.spaces.emptyTrash(harness.defaultSpaceId, harness.sync?.uploadOwner);
  }, spaceId);
  await expect.poll(lists, { timeout: 20_000 }).toBe(-1);
  await expect.poll(async () => (await serverOwners(first.page)).length, { timeout: 20_000 }).toBe(2);
  await expect.poll(() => second.page.evaluate(() => harness.historyOwners()), { timeout: 20_000 }).toBe(1);
});
