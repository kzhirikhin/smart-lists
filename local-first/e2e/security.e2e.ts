import { expect, test, type BrowserContext, type CDPSession, type Page } from "@playwright/test";

import { createList, expectClean, listCard, visible, watchProblems } from "./helpers";

/**
 * Фраза восстановления и passkey через интерфейс. Passkey даёт виртуальный
 * аутентификатор Chromium (CDP WebAuthn) — с расширением PRF или без него.
 *
 * WebAuthn не принимает IP-адрес как домен, поэтому эти сценарии открывают
 * приложение на `localhost`, а не на `127.0.0.1` из общего `baseURL`.
 */

const ORIGIN = "http://localhost:4173";
/** Каталог OPFS базы устройства InstantStart (см. `src/data/device-directory.ts`). */
const INSTANT_DIRECTORY = ".smart-lists-2Ys4s_5pq5PB9xYtTVAZ4Q";

type Authenticator = { cdp: CDPSession; id: string };

async function addAuthenticator(context: BrowserContext, page: Page, hasPrf: boolean): Promise<Authenticator> {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, id: authenticatorId };
}

async function credentialCount({ cdp, id }: Authenticator): Promise<number> {
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId: id });
  return credentials.length;
}

async function openAppAt(page: Page) {
  await page.goto(`${ORIGIN}/`);
  await expect(visible(page, "create-list-form")).toBeVisible();
}

async function opfsEntries(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    return names;
  });
}

async function openSecurity(page: Page) {
  await visible(page, "settings-trigger").click();
  await visible(page, "security-open").click();
  await expect(page.getByTestId("security-dialog")).toBeVisible();
}

async function openSecurityItem(page: Page, testId: string) {
  await openSecurity(page);
  await page.getByTestId(testId).click();
}

/** Ответ браузера на просьбу не удалять данные: Chromium решает сам, тест — за него. */
async function answerPersistence(page: Page, granted: boolean) {
  await page.addInitScript((value) => {
    StorageManager.prototype.persisted = async () => value;
    StorageManager.prototype.persist = async () => value;
  }, granted);
}

/** Показывает фразу и возвращает её слова. Окно остаётся на шаге «показ». */
async function revealPhrase(page: Page): Promise<string[]> {
  await page.getByTestId("phrase-reveal").click();
  const words = await page.getByTestId("phrase-word").locator("span:last-child").allInnerTexts();
  expect(words).toHaveLength(24);
  return words;
}

/** Проходит проверку трёх слов: сначала с ошибкой, затем верно. */
async function passCheck(page: Page, words: string[]) {
  await page.getByTestId("phrase-check-start").click();
  const inputs = page.getByTestId("phrase-check-input");
  await expect(inputs).toHaveCount(3);
  for (const input of await inputs.all()) await input.fill("wrong");
  await page.getByTestId("phrase-check-submit").click();
  await expect(page.getByTestId("security-error")).toBeVisible();
  for (const input of await inputs.all()) {
    const position = Number(await input.getAttribute("data-position"));
    await input.fill(` ${(words[position - 1] ?? "").toUpperCase()} `);
  }
  await page.getByTestId("phrase-check-submit").click();
}

/** Включает passkey из предложения на первом запуске, проходя проверку фразы. */
async function enablePasskeyFromOffer(page: Page): Promise<string[]> {
  await page.getByTestId("passkey-offer-accept").click();
  const dialog = page.getByTestId("security-passkey-dialog");
  await expect(dialog.getByTestId("passkey-needs-phrase")).toBeVisible();
  const words = await revealPhrase(page);
  await passCheck(page, words);
  await dialog.getByTestId("passkey-enable").click();
  await expect(dialog).toBeHidden();
  await expect(visible(page, "create-list-form")).toBeVisible();
  return words;
}

async function expectLocked(page: Page) {
  await expect(page.getByTestId("lock-screen")).toBeVisible();
  await expect(page.getByTestId("create-list-form")).toHaveCount(0);
  await expect(page.getByTestId("list-card")).toHaveCount(0);
}

test.describe("фраза и passkey", () => {
  test("фраза показывается по кнопке и проверяется по трём словам", async ({ page }) => {
    const problems = await watchProblems(page);
    await openAppAt(page);
    await openSecurityItem(page, "security-phrase-open");
    const dialog = page.getByTestId("security-phrase-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("phrase-words")).toHaveCount(0);
    const words = await revealPhrase(page);
    expect(new Set(words).size).toBeGreaterThan(1);
    // Случайный клик мимо окна не обрывает процесс посередине.
    await page.mouse.click(5, 5);
    await expect(dialog.getByTestId("phrase-words")).toBeVisible();
    await passCheck(page, words);

    // Шаг возвращает к списку пунктов; проверенная фраза больше не
    // спрашивается перед включением passkey.
    await expect(dialog).toBeHidden();
    await page.getByTestId("security-passkey-open").click();
    const passkey = page.getByTestId("security-passkey-dialog");
    await expect(passkey.getByTestId("passkey-enable")).toBeVisible();
    await expect(passkey.getByTestId("passkey-needs-phrase")).toHaveCount(0);

    // Esc в шаге — назад к пунктам, в самом окне — закрыть.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("security-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expectClean(problems);
  });

  test("passkey защищает данные, удаляет незащищённую базу и отключается", async ({ context, page }) => {
    const problems = await watchProblems(page);
    const authenticator = await addAuthenticator(context, page, true);
    await openAppAt(page);
    await createList(page, "Секретный список");
    expect(await opfsEntries(page)).toContain(INSTANT_DIRECTORY);

    await enablePasskeyFromOffer(page);
    await expect(listCard(page, "Секретный список")).toBeVisible();
    await expect(page.getByTestId("passkey-offer")).toHaveCount(0);
    expect(await credentialCount(authenticator)).toBe(1);
    // Старая база устройства хранила фразу с публичным ключом — её больше нет.
    await expect.poll(() => opfsEntries(page), { timeout: 30_000 }).not.toContain(INSTANT_DIRECTORY);
    await openSecurity(page);
    await expect(page.getByTestId("security-passkey-open")).toHaveAttribute("data-protection", "passkey");
    await page.getByTestId("security-close").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Новый запуск — только через passkey.
    await page.reload();
    await expectLocked(page);
    await page.getByTestId("unlock-button").click();
    await expect(listCard(page, "Секретный список")).toBeVisible();
    expect(await credentialCount(authenticator)).toBe(1);

    // Отключение возвращает запуск без вопроса, данные на месте.
    await openSecurityItem(page, "security-passkey-open");
    await page.getByTestId("passkey-disable").click();
    await page.getByTestId("passkey-disable-confirm").click();
    await expect(listCard(page, "Секретный список")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("lock-screen")).toHaveCount(0);
    await expect(listCard(page, "Секретный список")).toBeVisible();
    expectClean(problems);
  });

  test("менеджер паролей без PRF: понятная ошибка, данные без изменений", async ({ context, page }) => {
    const problems = await watchProblems(page);
    await addAuthenticator(context, page, false);
    await openAppAt(page);
    await createList(page, "Обычный список");
    await openSecurityItem(page, "security-phrase-open");
    const words = await revealPhrase(page);
    await passCheck(page, words);

    await page.getByTestId("security-passkey-open").click();
    const dialog = page.getByTestId("security-passkey-dialog");
    await dialog.getByTestId("passkey-enable").click();
    const error = dialog.getByTestId("security-error");
    await expect(error).toBeVisible();
    await expect(error).toHaveAttribute("data-error", /DeviceSecretKey(Unavailable|Refused)/);
    await dialog.getByTestId("security-cancel").click();
    await expect(page.getByTestId("security-passkey-open")).toHaveAttribute("data-protection", "none");

    await page.reload();
    await expect(page.getByTestId("lock-screen")).toHaveCount(0);
    await expect(listCard(page, "Обычный список")).toBeVisible();
    expect(await opfsEntries(page)).toContain(INSTANT_DIRECTORY);
    expectClean(problems);
  });

  test("потерянный passkey: сброс защиты и возврат данных по фразе", async ({ context, page }) => {
    const authenticator = await addAuthenticator(context, page, true);
    await openAppAt(page);
    await createList(page, "Важный список");
    const words = await enablePasskeyFromOffer(page);

    // Passkey удалён из менеджера паролей.
    await authenticator.cdp.send("WebAuthn.clearCredentials", { authenticatorId: authenticator.id });
    await page.reload();
    await expectLocked(page);
    await page.getByTestId("unlock-button").click();
    await expect(page.getByTestId("unlock-error")).toBeVisible();
    await page.getByTestId("unlock-reset").click();
    await expect(page.getByTestId("unlock-reset-warning")).toBeVisible();
    await page.getByTestId("unlock-reset-confirm").click();

    // Приложение открылось пустым и без защиты.
    await expect(visible(page, "create-list-form")).toBeVisible();
    await expect(page.getByTestId("lock-screen")).toHaveCount(0);
    await expect(page.getByTestId("list-card")).toHaveCount(0);

    // Неверная и текущая фразы не принимаются.
    await openSecurityItem(page, "security-restore-open");
    const dialog = page.getByTestId("security-restore-dialog");
    await dialog.getByTestId("restore-phrase").fill("один два три");
    await dialog.getByTestId("restore-submit").click();
    await expect(dialog.getByTestId("security-error")).toBeVisible();

    await dialog.getByTestId("restore-phrase").fill(words.map((word, index) => `${index + 1}. ${word}`).join("\n"));
    await dialog.getByTestId("restore-submit").click();
    await expect(dialog.getByTestId("restore-warning")).toBeVisible();
    await dialog.getByTestId("restore-confirm").click();
    await expect(listCard(page, "Важный список")).toBeVisible();

    await page.reload();
    await expect(listCard(page, "Важный список")).toBeVisible();
    await openSecurityItem(page, "security-restore-open");
    await page.getByTestId("restore-phrase").fill(words.join(" "));
    await page.getByTestId("restore-submit").click();
    await expect(page.getByTestId("security-error")).toBeVisible();
  });

  test("другие вкладки запираются после включения passkey", async ({ context, page }) => {
    await addAuthenticator(context, page, true);
    await openAppAt(page);
    await createList(page, "Общий список");
    const other = await context.newPage();
    await openAppAt(other);
    await expect(listCard(other, "Общий список")).toBeVisible();

    await enablePasskeyFromOffer(page);
    await expectLocked(other);
  });

  test("предупреждение о браузере есть только при отказе хранить данные", async ({ context, page }) => {
    await answerPersistence(page, false);
    await openAppAt(page);
    await openSecurity(page);
    await expect(page.getByTestId("storage-warning")).toBeVisible();
    await page.getByTestId("storage-warning-export").click();
    await expect(page.getByTestId("backup-export-dialog")).toBeVisible();
    await expect(page.getByTestId("security-dialog")).toHaveCount(0);

    const calm = await context.newPage();
    await answerPersistence(calm, true);
    await openAppAt(calm);
    await openSecurity(calm);
    await expect(calm.getByTestId("security-restore-open")).toBeVisible();
    await expect(calm.getByTestId("storage-warning")).toHaveCount(0);
  });

  test("«Не сейчас» скрывает предложение насовсем", async ({ page }) => {
    await openAppAt(page);
    await expect(page.getByTestId("passkey-offer")).toBeVisible();
    await page.getByTestId("passkey-offer-dismiss").click();
    await expect(page.getByTestId("passkey-offer")).toHaveCount(0);
    await page.reload();
    await expect(visible(page, "create-list-form")).toBeVisible();
    await expect(page.getByTestId("passkey-offer")).toHaveCount(0);
  });
});
