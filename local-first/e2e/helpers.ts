import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Общие действия для сценариев интерфейса. Селекторы держатся на
 * `data-testid`, а не на тексте: интерфейс переводится на четыре языка.
 */

export type Problems = { csp: string[]; errors: string[] };

/**
 * Собирает нарушения CSP и ошибки страницы. Слушатель ставится до загрузки
 * документа: нарушение во время разбора `<head>` иначе прошло бы незамеченным.
 */
export async function watchProblems(page: Page): Promise<Problems> {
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

/** Открывает приложение и ждёт, когда хранилище откроется и форма оживёт. */
export async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(visible(page, "create-list-form")).toBeVisible();
}

/**
 * Видимый элемент по `data-testid`: AnimatePresence на время анимации держит
 * в DOM уходящую копию узла, и strict mode засчитал бы её вторым совпадением.
 */
export function visible(scope: Page | Locator, testId: string): Locator {
  return scope.locator(`[data-testid="${testId}"]:visible`);
}

/**
 * Ждёт, когда на экране останется только содержимое пространства `id`:
 * при смене прежнее ещё ~0,15 с уходит, и ввод в это время ему не адресован.
 */
export async function spaceShown(page: Page, id: string): Promise<void> {
  await expect(page.getByTestId("space-content")).toHaveCount(1);
  await expect(page.getByTestId("space-content")).toHaveAttribute("data-space-id", id);
  await expect(page.locator(".content-leave")).toHaveCount(0);
}

/** Карточка списка по названию. */
export function listCard(page: Page, title: string): Locator {
  return visible(page, "list-card").filter({
    has: page.getByTestId("list-title").getByText(title, { exact: true }),
  });
}

/**
 * Создаёт список и возвращает его карточку по постоянному id: по названию
 * карточку не найти, пока оно редактируется.
 *
 * Ждём ровно одну карточку с настоящим id. Сразу после отправки на экране
 * временная карточка (`temp-…`), затем на время exit-анимации — две; без
 * этого ожидания следующий шаг попал бы в одну из них.
 */
export async function createList(page: Page, title: string): Promise<Locator> {
  await visible(page, "create-list-input").fill(title);
  await visible(page, "create-list-submit").click();
  const cards = listCard(page, title);
  let id = "";
  await expect
    .poll(async () => {
      const ids = await cards.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-list-id") ?? ""),
      );
      const real = ids.find((value) => value && !value.startsWith("temp-"));
      if (real && ids.every((value) => value === real)) id = real;
      return Boolean(real) && ids.every((value) => value === real);
    })
    .toBe(true);
  // Уходящая копия временной карточки может ещё доигрывать анимацию.
  const card = page.locator(`[data-testid="list-card"][data-list-id="${id}"]:visible`);
  await expect(card).toHaveCount(1);
  return card;
}

/**
 * Строка записи по названию. Подпункты лежат внутри строки родителя, поэтому
 * сначала находится само название, а строка — ближайший предок с `data-item-id`.
 */
export function itemRow(card: Locator, name: string): Locator {
  return card
    .getByTestId("item-name")
    .getByText(name, { exact: true })
    .locator("xpath=ancestor::*[@data-item-id][1]");
}

/** Собственный элемент строки: у родителя первым идёт его, затем подпунктов. */
export function own(card: Locator, name: string, testId: string): Locator {
  return itemRow(card, name).getByTestId(testId).first();
}

/** Названия записей верхнего уровня в порядке отображения. */
export async function itemNames(card: Locator): Promise<string[]> {
  const rows = await card.getByTestId("item").all();
  return Promise.all(
    rows.map((row) => row.getByTestId("item-name").first().innerText()),
  );
}

/**
 * Строка записи по постоянному id: нужна, когда название на время правки
 * превращается в поле ввода и найти строку по нему уже нельзя.
 */
export async function pinnedRow(card: Locator, name: string): Promise<Locator> {
  const id = await itemRow(card, name).getAttribute("data-item-id");
  return card.locator(`[data-item-id="${id}"]`);
}

/**
 * Добавляет запись и ждёт, когда она сохранится: пока сохранение идёт
 * (`aria-busy`), форма не принимает следующую запись.
 */
export async function addItem(card: Locator, name: string): Promise<void> {
  await card.getByTestId("add-item-input").fill(name);
  await card.getByTestId("add-item-submit").click();
  await expect(itemRow(card, name)).toHaveCount(1);
  await expect(card.getByTestId("add-item-form")).toHaveAttribute("aria-busy", "false");
}

/** Открывает меню записи. */
export async function openItemMenu(card: Locator, name: string): Promise<Locator> {
  await own(card, name, "item-menu-trigger").click();
  const menu = itemRow(card, name).getByTestId("item-menu").first();
  await expect(menu).toBeVisible();
  return menu;
}

/** Открывает меню списка. */
export async function openListMenu(card: Locator): Promise<Locator> {
  await card.getByTestId("list-menu-trigger").click();
  const menu = card.getByTestId("list-menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** Нарушений CSP и ошибок страницы не было. */
export function expectClean(problems: Problems): void {
  expect(problems.csp).toEqual([]);
  expect(problems.errors).toEqual([]);
}

/**
 * Перезагрузка после того, как всё показанное дошло до базы: интерфейс
 * оптимистичен, и ранняя перезагрузка оборвала бы незавершённую запись.
 */
export async function reloadSaved(page: Page): Promise<void> {
  await expect(page.getByTestId("local-home")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(visible(page, "create-list-form")).toBeVisible();
}

/** Создаёт пространство через переключатель и ждёт, когда оно откроется. */
export async function createSpace(page: Page, name: string): Promise<string> {
  await visible(page, "space-switcher-trigger").click();
  await visible(page, "space-create-open").click();
  await visible(page, "space-name-input").fill(name);
  await visible(page, "space-name-save").click();
  await expect(visible(page, "space-current-name")).toHaveText(name);
  const id = currentSpaceId(page);
  await spaceShown(page, id);
  return id;
}

export function currentSpaceId(page: Page): string {
  const match = /^\/s\/([^/]+)$/.exec(new URL(page.url()).pathname);
  if (!match?.[1]) throw new Error(`Адрес без пространства: ${page.url()}`);
  return match[1];
}
