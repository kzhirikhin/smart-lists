import { expect, test, type Page } from "@playwright/test";

/**
 * Слой данных на Evolu в настоящем Chromium под production-CSP.
 *
 * Каждый тест получает новый контекст браузера, а значит пустые OPFS и
 * localStorage, — тесты не мешают друг другу и идут параллельно.
 * Операции вызываются через `window.harness` тестовой страницы `e2e.html`.
 */

type Problems = { csp: string[]; errors: string[]; foreignRequests: string[] };

async function openHarness(page: Page): Promise<Problems> {
  const problems: Problems = { csp: [], errors: [], foreignRequests: [] };
  await page.exposeFunction("__reportCsp", (text: string) => problems.csp.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportCsp: (t: string) => void }).__reportCsp;
      report(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  page.on("pageerror", (error) => problems.errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.errors.push(message.text());
  });
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1:4173/")) problems.foreignRequests.push(request.url());
  });
  await page.goto("/e2e.html");
  await expect(page.getByTestId("harness-status")).toHaveText("ready", { timeout: 30_000 });
  return problems;
}

async function reopen(page: Page) {
  await page.reload();
  await expect(page.getByTestId("harness-status")).toHaveText("ready", { timeout: 30_000 });
}

test("Evolu запускается под production-CSP без нарушений и внешних запросов", async ({ page }) => {
  const problems = await openHarness(page);
  const persistence = await page.evaluate(async () => {
    const view = await (await harness.space()).view();
    return { lists: view.lists.length, persistence: await harness.db.evolu.devicePersistence };
  });
  expect(persistence.lists).toBe(0);
  expect(problems).toEqual({ csp: [], errors: [], foreignRequests: [] });
});

test("списки, записи, подпункты, статусы и заметки переживают перезагрузку", async ({ page }) => {
  const problems = await openHarness(page);
  const ids = await page.evaluate(async () => {
    const s = await harness.space();
    const must = <T extends { success: boolean; error?: string }>(r: T) => {
      if (!r.success) throw new Error(r.error);
      return r;
    };
    const list = must(await s.createList({ title: "  Покупки  " })).id as string;
    const milk = must(await s.addItem(list, "Молоко")).id as string;
    const bread = must(await s.addItem(list, "Хлеб")).id as string;
    const sub1 = must(await s.addItem(list, "Ржаной", bread)).id as string;
    const sub2 = must(await s.addItem(list, "Белый", bread)).id as string;
    must(await s.renameItem(milk, "Молоко 2,5%"));
    must(await s.updateItemState(milk, "в холодильнике"));
    must(await s.setItemStatus(sub1, "COMPLETED"));
    const note = must(await s.updateListNote(list, "к выходным\r\n", null));
    must(await s.updateItemNote(sub2, "свежий", null));
    must(await s.renameList(list, "Покупки на неделю"));
    return { list, milk, bread, sub1, sub2, noteRev: note.noteRev };
  });

  await reopen(page);
  const view = await page.evaluate(async () => (await harness.space()).view());
  expect(view.lists).toHaveLength(1);
  const list = view.lists[0];
  expect(list).toMatchObject({ id: ids.list, title: "Покупки на неделю", note: "к выходным", noteRev: ids.noteRev });
  expect(list?.items.map((i) => [i.name, i.parentId, i.status, i.statusText, i.note])).toEqual([
    ["Молоко 2,5%", null, "NOT_STARTED", "в холодильнике", null],
    ["Хлеб", null, "IN_PROGRESS", null, null],
    ["Ржаной", ids.bread, "COMPLETED", null, null],
    ["Белый", ids.bread, "NOT_STARTED", null, "свежий"],
  ]);
  expect(problems).toEqual({ csp: [], errors: [], foreignRequests: [] });
});

test("проверки ввода и структуры совпадают с облачной версией", async ({ page }) => {
  await openHarness(page);
  const results = await page.evaluate(async () => {
    const s = await harness.space();
    const list = (await s.createList({ title: "L" })).id as string;
    const other = (await s.createList({ title: "M" })).id as string;
    const parent = (await s.addItem(list, "P")).id as string;
    const child = (await s.addItem(list, "C", parent)).id as string;
    return {
      emptyTitle: await s.createList({ title: "   " }),
      longTitle: await s.createList({ title: "x".repeat(51) }),
      longItem: await s.addItem(list, "x".repeat(201)),
      longNote: await s.updateListNote(list, "x".repeat(4001), null),
      grandChild: await s.addItem(list, "G", child),
      parentInOtherList: await s.addItem(other, "G", parent),
      moveSubItem: await s.moveItemToList(child, other, "move"),
      sameList: await s.moveItemToList(parent, list, "move"),
      unknownList: await s.addItem("nope", "x"),
      badStatus: await s.setItemStatus(parent, "DONE" as "COMPLETED"),
      staleNeighbour: await s.moveItem(parent, "gone", null),
    };
  });
  expect(results).toEqual({
    emptyTitle: { success: false, error: "validationError" },
    longTitle: { success: false, error: "tooLong" },
    longItem: { success: false, error: "tooLong" },
    longNote: { success: false, error: "tooLong" },
    grandChild: { success: false, error: "subItem" },
    parentInOtherList: { success: false, error: "notFound" },
    moveSubItem: { success: false, error: "subItem" },
    sameList: { success: false, error: "sameList" },
    unknownList: { success: false, error: "notFound" },
    badStatus: { success: false, error: "validationError" },
    staleNeighbour: { success: false, error: "stale" },
  });
});

test("статус родителя расходится на подпункты по правилам облачной версии", async ({ page }) => {
  await openHarness(page);
  const statuses = await page.evaluate(async () => {
    const s = await harness.space();
    const list = (await s.createList({ title: "L" })).id as string;
    const parent = (await s.addItem(list, "P")).id as string;
    const done = (await s.addItem(list, "done", parent)).id as string;
    await s.addItem(list, "todo", parent);
    await s.setItemStatus(done, "COMPLETED");
    const read = async () => (await s.view()).lists[0]?.items.map((i) => i.status);
    const mixed = await read();
    await s.setItemStatus(parent, "DEFERRED");
    const deferred = await read();
    await s.toggleItem(parent, false);
    const completed = await read();
    await s.toggleItem(parent, true);
    const reset = await read();
    return { mixed, deferred, completed, reset };
  });
  expect(statuses).toEqual({
    mixed: ["IN_PROGRESS", "COMPLETED", "NOT_STARTED"],
    // «Отложено» не снимает отметку с выполненного подпункта; родитель с
    // выполненным и отложенным подпунктами — отложен.
    deferred: ["DEFERRED", "COMPLETED", "DEFERRED"],
    completed: ["COMPLETED", "COMPLETED", "COMPLETED"],
    reset: ["NOT_STARTED", "NOT_STARTED", "NOT_STARTED"],
  });
});

test("порядок записей, перенос и копия между списками", async ({ page }) => {
  await openHarness(page);
  const result = await page.evaluate(async () => {
    const s = await harness.space();
    const a = (await s.createList({ title: "A" })).id as string;
    const b = (await s.createList({ title: "B" })).id as string;
    const [x, y, z] = [
      (await s.addItem(a, "x")).id as string,
      (await s.addItem(a, "y")).id as string,
      (await s.addItem(a, "z")).id as string,
    ];
    await s.addItem(a, "y1", y);
    await s.updateItemNote(y, "заметка", null);
    await s.moveItem(z, null, x); // в начало
    await s.moveItem(x, y, null); // в конец
    const names = async (listId: string) =>
      (await s.view()).lists.find((l) => l.id === listId)?.items.map((i) => i.name);
    const reordered = await names(a);
    await s.addItem(b, "b0");
    await s.moveItemToList(y, b, "copy");
    const afterCopy = { a: await names(a), b: await names(b) };
    await s.moveItemToList(y, b, "move");
    const afterMove = { a: await names(a), b: await names(b) };
    const copiedNote = (await s.view()).lists.find((l) => l.id === b)?.items.filter((i) => i.name === "y").map((i) => i.note);
    return { reordered, afterCopy, afterMove, copiedNote };
  });
  expect(result).toEqual({
    reordered: ["z", "y", "y1", "x"],
    afterCopy: { a: ["z", "y", "y1", "x"], b: ["b0", "y", "y1"] },
    afterMove: { a: ["z", "x"], b: ["b0", "y", "y1", "y", "y1"] },
    copiedNote: ["заметка", "заметка"],
  });
});

test("корзина: пункт с подпунктами, список, восстановление и окончательное удаление", async ({ page }) => {
  await openHarness(page);
  const ids = await page.evaluate(async () => {
    const s = await harness.space();
    const list = (await s.createList({ title: "L" })).id as string;
    const parent = (await s.addItem(list, "P")).id as string;
    await s.addItem(list, "C1", parent);
    await s.addItem(list, "C2", parent);
    const keep = (await s.addItem(list, "keep")).id as string;
    await s.deleteItem(parent);
    return { list, parent, keep };
  });

  await reopen(page);
  const trashed = await page.evaluate(async () => {
    const s = await harness.space();
    return { view: (await s.view()).lists[0]?.items.map((i) => i.name), trash: await s.trash() };
  });
  expect(trashed.view).toEqual(["keep"]);
  expect(trashed.trash.map((e) => [e.kind, e.title, e.contains])).toEqual([["item", "P", 2]]);
  // Срок хранения — 30 дней от удаления.
  const entry = trashed.trash[0];
  expect(Date.parse(entry?.expiresAt ?? "") - Date.parse(entry?.trashedAt ?? "")).toBe(30 * 86_400_000);

  const restored = await page.evaluate(async (parent) => {
    const s = await harness.space();
    await s.restore("item", parent);
    return (await s.view()).lists[0]?.items.map((i) => i.name);
  }, ids.parent);
  expect(restored).toEqual(["P", "C1", "C2", "keep"]);

  const purged = await page.evaluate(async (list) => {
    const s = await harness.space();
    await s.deleteList(list);
    const beforePurge = { lists: (await s.view()).lists.length, trash: (await s.trash()).map((e) => e.kind) };
    const notYet = await s.purgeExpired(new Date(Date.now() + 29 * 86_400_000));
    const removed = await s.purgeExpired(new Date(Date.now() + 31 * 86_400_000));
    return { beforePurge, notYet, removed, trashAfter: await s.trash(), restoreAfter: await s.restore("list", list) };
  }, ids.list);
  expect(purged).toEqual({
    beforePurge: { lists: 0, trash: ["list"] },
    notYet: 0,
    // Список и все четыре записи.
    removed: 5,
    trashAfter: [],
    restoreAfter: { success: false, error: "notFound" },
  });
});

test("подпункт, пришедший к удалённому родителю, уходит в корзину вместе с ним", async ({ page }) => {
  await openHarness(page);
  const result = await page.evaluate(async () => {
    const s = await harness.space();
    const list = (await s.createList({ title: "L" })).id as string;
    const parent = (await s.addItem(list, "P")).id as string;
    await s.deleteItem(parent);
    // Через хранилище нельзя: родителя «нет».
    const viaStore = await s.addItem(list, "late", parent);
    // Так выглядит подпункт, добавленный на другом устройстве до того, как
    // туда дошло удаление родителя: прямая запись в базу.
    await new Promise<void>((resolve, reject) => {
      harness.db.evolu.insert(
        "item",
        {
          listId: list,
          parentId: parent,
          name: "late",
          status: "NOT_STARTED",
          statusText: null,
          note: null,
          noteRev: null,
          noteBaseRev: null,
          position: "a0",
          trashedAt: null,
        } as never,
        { owner: s.space.owner, onSuccess: resolve, onError: reject },
      );
    });
    const hidden = (await s.view()).lists[0]?.items.length;
    const trash = (await s.trash()).map((e) => [e.title, e.contains]);
    await s.restore("item", parent);
    const restored = (await s.view()).lists[0]?.items.map((i) => i.name);
    return { viaStore, hidden, trash, restored };
  });
  expect(result).toEqual({
    viaStore: { success: false, error: "notFound" },
    hidden: 0,
    trash: [["P", 1]],
    restored: ["P", "late"],
  });
});

test("история заметки: версии, проигравшая в конфликте и возврат версии", async ({ page }) => {
  await openHarness(page);
  const result = await page.evaluate(async () => {
    const s = await harness.space();
    const list = (await s.createList({ title: "L" })).id as string;
    const item = (await s.addItem(list, "I")).id as string;
    const v1 = await s.updateItemNote(item, "первая", null);
    const v2 = await s.updateItemNote(item, "вторая", v1.noteRev ?? null);
    // Вкладка со старой версией: конфликт, как в облачной версии.
    const stale = await s.updateItemNote(item, "из старой вкладки", v1.noteRev ?? null);
    // Другое устройство правило «первую», не видя «вторую», и пришло позже.
    await new Promise<void>((resolve, reject) => {
      harness.db.evolu.update(
        "item",
        { id: item, note: "с другого устройства", noteRev: "remote-rev", noteBaseRev: v1.noteRev } as never,
        { owner: s.space.owner, onSuccess: resolve, onError: reject },
      );
    });
    const history = (await s.noteHistory("item", item)).map((h) => [h.note, h.current, h.lostInConflict]);
    const view = (await s.view()).lists[0]?.items[0];
    const restored = await s.restoreNoteVersion("item", item, v2.noteRev as string, view?.noteRev ?? null);
    const after = (await s.view()).lists[0]?.items[0]?.note;
    const historyAfter = (await s.noteHistory("item", item)).map((h) => [h.note, h.lostInConflict]);
    return { stale: [stale.error, stale.currentNote], history, restored: restored.success, after, historyAfter };
  });
  expect(result).toEqual({
    stale: ["noteConflict", "вторая"],
    history: [
      ["с другого устройства", true, false],
      ["вторая", false, true],
      ["первая", false, false],
    ],
    restored: true,
    after: "вторая",
    historyAfter: [
      ["вторая", false],
      ["с другого устройства", false],
      ["вторая", true],
      ["первая", false],
    ],
  });
});

test("конфликт заметки между двумя вкладками одного устройства", async ({ page, context }) => {
  await openHarness(page);
  const setup = await page.evaluate(async () => {
    const s = await harness.space();
    const list = (await s.createList({ title: "L" })).id as string;
    const saved = await s.updateListNote(list, "общая", null);
    return { list, rev: saved.noteRev ?? null };
  });
  const second = await context.newPage();
  await second.goto("/e2e.html");
  await expect(second.getByTestId("harness-status")).toHaveText("ready", { timeout: 30_000 });
  const fromSecond = await second.evaluate(
    async ({ list, rev }) => (await harness.space()).updateListNote(list, "из второй вкладки", rev),
    setup,
  );
  expect(fromSecond.success).toBe(true);
  const fromFirst = await page.evaluate(
    async ({ list, rev }) => (await harness.space()).updateListNote(list, "из первой вкладки", rev),
    setup,
  );
  expect(fromFirst).toMatchObject({ success: false, error: "noteConflict", currentNote: "из второй вкладки" });
});

test("группы: порядок, размещения, удаление в корзину и возврат", async ({ page }) => {
  await openHarness(page);
  const result = await page.evaluate(async () => {
    const s = await harness.space();
    const g1 = (await s.createGroup("Дом")).id as string;
    const g2 = (await s.createGroup("Работа")).id as string;
    const a = (await s.createList({ title: "A", groupId: g1 })).id as string;
    const b = (await s.createList({ title: "B" })).id as string;
    await s.addListToGroup(b, g1);
    await s.addListToGroup(b, g1); // повтор не создаёт второе размещение
    await s.addListToGroup(a, g2);
    await s.moveListInGroup(g1, b, null, a);
    await s.moveGroup(g2, null, g1);
    await s.renameGroup(g1, "Дом и сад");
    const ordered = (await s.view()).groups;
    await s.removeListFromGroup(a, g1);
    await s.addListToGroup(a, g1); // вернуть после снятия — снова одна строка, в конце
    const readded = (await s.view()).groups.find((g) => g.id === g1)?.listIds;
    await s.deleteGroup(g2);
    const afterDelete = { groups: (await s.view()).groups.map((g) => g.name), lists: (await s.view()).lists.length };
    const trash = (await s.trash()).map((e) => [e.kind, e.title]);
    await s.restore("group", g2);
    const afterRestore = (await s.view()).groups.map((g) => [g.name, g.listIds.length]);
    return { ordered: ordered.map((g) => [g.name, g.listIds]), a, b, readded, afterDelete, trash, afterRestore };
  });
  expect(result.ordered).toEqual([
    ["Работа", [result.a]],
    ["Дом и сад", [result.b, result.a]],
  ]);
  expect(result.readded).toEqual([result.b, result.a]);
  expect(result.afterDelete).toEqual({ groups: ["Дом и сад"], lists: 2 });
  expect(result.trash).toEqual([["group", "Работа"]]);
  expect(result.afterRestore).toEqual([
    ["Работа", 1],
    ["Дом и сад", 2],
  ]);
});

test("потолок подпунктов и возврат из корзины при занятом месте", async ({ page }) => {
  test.setTimeout(120_000);
  await openHarness(page);
  const result = await page.evaluate(async () => {
    const s = await harness.space();
    const list = (await s.createList({ title: "L" })).id as string;
    const parent = (await s.addItem(list, "P")).id as string;
    const first = (await s.addItem(list, "c0", parent)).id as string;
    await s.deleteItem(first);
    for (let i = 1; i <= 100; i++) {
      const r = await s.addItem(list, `c${i}`, parent);
      if (!r.success) throw new Error(`c${i}: ${r.error}`);
    }
    return {
      over: await s.addItem(list, "c101", parent),
      restore: await s.restore("item", first),
    };
  });
  expect(result).toEqual({
    over: { success: false, error: "subItemLimitReached" },
    restore: { success: false, error: "subItemLimitReached" },
  });
});

test("пространства изолированы, удаляются в корзину и стираются целиком", async ({ page }) => {
  await openHarness(page);
  const result = await page.evaluate(async () => {
    const created = await harness.spaces.create("Работа");
    const work = await harness.space(created.id);
    const home = await harness.space();
    const workList = (await work.createList({ title: "W" })).id as string;
    const homeList = (await home.createList({ title: "H" })).id as string;
    const homeItem = (await home.addItem(homeList, "i")).id as string;
    await work.updateListNote(workList, "секрет", null);
    const isolation = {
      home: (await home.view()).lists.map((l) => l.title),
      work: (await work.view()).lists.map((l) => l.title),
      // Список другого пространства недоступен ни для правки, ни для переноса.
      renameForeign: await home.renameList(workList, "x"),
      moveForeign: await home.moveItemToList(homeItem, workList, "move"),
      trashDefault: await harness.spaces.trash(harness.defaultSpaceId),
    };
    await harness.spaces.rename(created.id as string, "Работа 2");
    await harness.spaces.trash(created.id as string);
    const listed = (await harness.spaces.list()).map((sp) => sp.name);
    await harness.spaces.restore(created.id as string);
    const restored = (await harness.spaces.list()).map((sp) => sp.name);
    await harness.spaces.trash(created.id as string);
    const purged = await harness.spaces.purgeExpired(new Date(Date.now() + 31 * 86_400_000));
    // Данные и история владельца стёрты с устройства.
    const historyBefore = await harness.historyCount(home.space.owner.id);
    const historyAfter = await harness.historyCount(work.space.owner.id);
    return { isolation, listed, restored, purged, historyBefore, historyAfter, workAfter: (await work.view()).lists.length };
  });
  expect(result.isolation).toEqual({
    home: ["H"],
    work: ["W"],
    renameForeign: { success: false, error: "notFound" },
    moveForeign: { success: false, error: "notFound" },
    trashDefault: { success: false, error: "notFound" },
  });
  expect(result.listed).toEqual([null]);
  expect(result.restored).toEqual([null, "Работа 2"]);
  expect(result.purged).toBe(1);
  expect(result.workAfter).toBe(0);
  expect(result.historyBefore).toBeGreaterThan(0);
  expect(result.historyAfter).toBe(0);
});
