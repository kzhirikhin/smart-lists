import { expect, test as base, type Browser, type Page } from "@playwright/test";

import {
  addItem,
  createList,
  createSpace,
  expectClean,
  itemRow,
  listCard,
  openApp,
  openItemMenu,
  visible,
  watchProblems,
} from "./helpers";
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
    const relay = await createRelay();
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

/** Окно «Синхронизация» через меню настроек. */
async function openSync(page: Page) {
  await visible(page, "settings-trigger").click();
  await visible(page, "sync-open").click();
  await expect(page.getByTestId("sync-dialog")).toBeVisible();
}

/** Состояние видно в меню, не открывая окна. */
async function expectMenuState(page: Page, state: string) {
  await visible(page, "settings-trigger").click();
  await expect(visible(page, "sync-open")).toHaveAttribute("data-state", state);
  await visible(page, "settings-trigger").click();
}

const expectStatus = (page: Page, status: string) =>
  expect(page.getByTestId("sync-status")).toHaveAttribute("data-status", status, { timeout: 20_000 });

/** Код со страницы первого устройства; окно «Синхронизация» уже открыто. */
async function showCode(page: Page): Promise<string> {
  await page.getByTestId("sync-offer").click();
  const code = page.getByTestId("sync-offer-code");
  await expect(code).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  await expect(code).toHaveText(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2}$/);
  return (await code.textContent()) ?? "";
}

/** Первое устройство показывает код, второе вводит его. */
async function connectByCode(first: Page, second: Page) {
  const code = await showCode(first);
  await second.getByTestId("sync-join-code").fill(code.toLowerCase().replaceAll("-", " "));
  await second.getByTestId("sync-join-submit").click();
  await expect(second.getByTestId("sync-join-dialog")).toHaveCount(0, { timeout: 20_000 });
  // Первое устройство замечает, что код использован, и убирает его.
  await expect(first.getByTestId("sync-offer-dialog")).toHaveCount(0, { timeout: 10_000 });
  await expect(first.getByTestId("sync-dialog")).toBeVisible();
}

test("включение, второе устройство по коду, пауза и выключение через окно", async ({ browser, relay }) => {
  test.setTimeout(120_000);
  const { page } = await newDevice(browser, relay);
  const problems = await watchProblems(page);
  await relay.start(WRONG_CODE);
  await openApp(page);
  const offHint = (await page.getByTestId("device-hint").textContent()) ?? "";
  await addItem(await createList(page, "Покупки"), "Хлеб");
  await createSpace(page, "Работа");
  await createList(page, "Отчёт");
  await visible(page, "space-switcher-trigger").click();
  await visible(page, "space-option").first().click();
  await expect(listCard(page, "Покупки")).toBeVisible();

  const box = (target: Page, index: number) => target.getByTestId("sync-space").nth(index);

  // Отмена ничего не включает.
  await expectMenuState(page, "off");
  await openSync(page);
  await page.getByTestId("sync-start").click();
  await expect(page.getByTestId("sync-space")).toHaveCount(2);
  await expect(box(page, 0)).toBeChecked();
  await expect(box(page, 1)).not.toBeChecked();
  await box(page, 0).uncheck();
  await expect(page.getByTestId("sync-save")).toBeDisabled();
  await page.getByTestId("sync-toggle-all").click();
  await expect(box(page, 1)).toBeChecked();
  await page.getByTestId("sync-cancel").click();
  await expect(page.getByTestId("sync-start")).toBeVisible();

  // Сервер ещё не знает эту фразу. Код для его настроек не лезет на глаза.
  await page.getByTestId("sync-start").click();
  await page.getByTestId("sync-toggle-all").click();
  await page.getByTestId("sync-save").click();
  await expectStatus(page, "refused");
  await expect(page.getByTestId("sync-refused-join")).toBeVisible();
  await expect(page.getByTestId("sync-offer")).toHaveCount(0);
  await expect(page.getByTestId("sync-code")).toHaveCount(0);
  await page.getByTestId("sync-own-server").click();
  await relay.start((await page.getByTestId("sync-code").textContent()) ?? "");
  await expectStatus(page, "synced");
  await expect(box(page, 0)).toBeChecked();
  await expect(box(page, 1)).toBeChecked();
  await expect(page.getByTestId("device-hint")).not.toHaveText(offHint);

  // Закрытое окно с кодом делает код недействительным.
  const staleCode = await showCode(page);
  await page.getByTestId("sync-offer-cancel").click();

  const second = (await newDevice(browser, relay)).page;
  await openApp(second);
  await openSync(second);
  await second.getByTestId("sync-join").click();
  await expect(second.getByTestId("sync-join-warning")).toHaveCount(0);
  await second.getByTestId("sync-join-back").click();
  await second.getByTestId("sync-close").click();
  await createList(second, "Старый");
  await openSync(second);
  await second.getByTestId("sync-join").click();
  await expect(second.getByTestId("sync-join-warning")).toBeVisible();
  const joinError = second.getByTestId("sync-join-error");
  await second.getByTestId("sync-join-code").fill("K7MP");
  await second.getByTestId("sync-join-submit").click();
  await expect(joinError).toHaveAttribute("data-error", "codeFormat");
  await second.getByTestId("sync-join-code").fill(staleCode);
  await second.getByTestId("sync-join-submit").click();
  await expect(joinError).toHaveAttribute("data-error", "wrongCode", { timeout: 20_000 });

  await connectByCode(page, second);
  await page.getByTestId("sync-close").click();
  await expectMenuState(page, "on");
  const secondCard = listCard(second, "Покупки");
  await expect(itemRow(secondCard, "Хлеб")).toBeVisible({ timeout: 20_000 });
  await expect(listCard(second, "Старый")).toHaveCount(0);

  // Правки идут в обе стороны без перезагрузки.
  await addItem(secondCard, "Молоко");
  await expect(itemRow(listCard(page, "Покупки"), "Молоко")).toBeVisible({ timeout: 10_000 });

  // Пауза: правка остаётся здесь, после снятия уходит.
  await openSync(page);
  await page.getByTestId("sync-pause").click();
  await expectStatus(page, "paused");
  await expect(box(page, 0)).toBeDisabled();
  await expect(page.getByTestId("sync-offer")).toBeDisabled();
  await page.getByTestId("sync-close").click();
  await expectMenuState(page, "paused");
  await addItem(listCard(page, "Покупки"), "Сыр");
  await second.waitForTimeout(700);
  await expect(itemRow(secondCard, "Сыр")).toHaveCount(0);
  await openSync(page);
  await page.getByTestId("sync-pause").click();
  await expect(itemRow(secondCard, "Сыр")).toBeVisible({ timeout: 10_000 });

  // Снятая галочка сама ничего не выключает: нужны «Сохранить» и ответ на вопрос.
  await expectStatus(page, "synced");
  await box(page, 1).uncheck();
  await page.getByTestId("sync-cancel").click();
  await expect(box(page, 1)).toBeChecked();
  await box(page, 1).uncheck();
  await page.getByTestId("sync-save").click();
  await expect(page.getByTestId("sync-off-spaces").locator("li")).toHaveText(["Работа"]);
  await page.getByTestId("sync-off-cancel").click();
  await expect(box(page, 1)).not.toBeChecked();
  await page.getByTestId("sync-save").click();
  await page.getByTestId("sync-off-confirm").click();
  await expect(page.getByTestId("sync-close")).toBeVisible();
  await expectStatus(page, "synced");
  await expect(box(page, 0)).toBeChecked();
  await expect(box(page, 1)).not.toBeChecked();

  // Выключено последнее: оба устройства без синхронизации, списки на месте.
  await box(page, 0).uncheck();
  await page.getByTestId("sync-save").click();
  await page.getByTestId("sync-off-confirm").click();
  await expect(page.getByTestId("sync-start")).toBeVisible({ timeout: 20_000 });
  await expect(second.getByTestId("device-hint")).toHaveText(offHint, { timeout: 20_000 });
  await expect(itemRow(listCard(page, "Покупки"), "Сыр")).toBeVisible();
  await expect(itemRow(secondCard, "Сыр")).toBeVisible();

  // Снова включили: у второго устройства та же фраза, заменять в нём нечего.
  await page.getByTestId("sync-start").click();
  await page.getByTestId("sync-save").click();
  await expectStatus(page, "synced");
  await addItem(secondCard, "Своё");
  await openSync(second);
  await second.getByTestId("sync-join").click();
  await connectByCode(page, second);
  await expect(itemRow(secondCard, "Своё")).toBeVisible();
  await expect(itemRow(listCard(page, "Покупки"), "Своё")).toBeVisible({ timeout: 20_000 });

  // Отказ сервера браузер сам пишет в консоль; других ошибок быть не должно.
  problems.errors = problems.errors.filter((text) => !/401|ERR_CONNECTION|WebSocket/.test(text));
  expectClean(problems);
});

test("подключение по 24 словам, а под чужой фразой списки не заменяются", async ({ browser, relay }) => {
  const first = await firstDevice(browser, relay);
  await addList(first.page, "Покупки", "Хлеб");
  const stranger = await newDevice(browser, relay);
  await openHarness(stranger.page);
  const [phrase, strangerPhrase] = await Promise.all(
    [first, stranger].map(({ page }) => page.evaluate(() => harness.db.appOwner.mnemonic as string)),
  );

  const { page } = await newDevice(browser, relay);
  await openApp(page);
  await createList(page, "Старый");
  await openSync(page);
  await page.getByTestId("sync-join").click();
  await page.getByTestId("sync-join-switch").click();
  const submit = async (text: string) => {
    await page.getByTestId("sync-join-phrase").fill(text);
    await page.getByTestId("sync-join-submit").click();
  };
  const error = page.getByTestId("sync-join-error");
  await submit("not a phrase");
  await expect(error).toHaveAttribute("data-error", "phraseFormat");
  await submit(strangerPhrase ?? "");
  await expect(error).toHaveAttribute("data-error", "nothingThere");
  await expect(listCard(page, "Старый")).toBeVisible();
  await relay.stop();
  await submit(phrase ?? "");
  await expect(error).toHaveAttribute("data-error", "offline");
  await expect(listCard(page, "Старый")).toBeVisible();

  await relay.start(await first.page.evaluate(() => harness.sync?.serverCode ?? ""));
  await submit(phrase ?? "");
  await expect(itemRow(listCard(page, "Покупки"), "Хлеб")).toBeVisible({ timeout: 20_000 });
  await expect(listCard(page, "Старый")).toHaveCount(0);
});

test("код истекает, и окно предлагает новый", async ({ browser, relay }) => {
  const { page } = await newDevice(browser, relay);
  await page.clock.install();
  await relay.start(WRONG_CODE);
  await openApp(page);
  await openSync(page);
  await page.getByTestId("sync-start").click();
  await page.getByTestId("sync-save").click();
  await expectStatus(page, "refused");
  await page.getByTestId("sync-own-server").click();
  await relay.start((await page.getByTestId("sync-code").textContent()) ?? "");
  await page.clock.runFor(60_000);
  await expectStatus(page, "synced");

  const first = await showCode(page);
  await expect(page.getByTestId("sync-offer-again")).toHaveCount(0);
  // Перевод часов, а не прогон: иначе опросы за пять минут ушли бы на сервер разом.
  await page.clock.fastForward(5 * 60_000);
  await page.getByTestId("sync-offer-again").click();
  await expect(page.getByTestId("sync-offer-code")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  await expect(page.getByTestId("sync-offer-code")).not.toHaveText(first);
  await expect(page.getByTestId("sync-offer-again")).toHaveCount(0);
});

test("клик мимо не закрывает диалоги, Esc закрывает", async ({ page }) => {
  await openApp(page);
  const card = await createList(page, "Покупки");
  await addItem(card, "Хлеб");
  const staysOpen = async (testId: string) => {
    const dialog = visible(page, testId);
    await expect(dialog).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  };
  await visible(page, "settings-trigger").click();
  await visible(page, "security-open").click();
  await staysOpen("security-dialog");
  await (await openItemMenu(card, "Хлеб")).getByTestId("item-delete").click();
  await staysOpen("item-delete-modal");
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
