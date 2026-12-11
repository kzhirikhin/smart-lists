import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { LOCALES } from "./locale";
import { loadMessages } from "./messages";

const MESSAGES_DIR = fileURLToPath(new URL("../../messages", import.meta.url));

describe("словари", () => {
  // Набор языков сверяется с каталогом, а не с ручным списком: новый словарь
  // без поддержки в приложении (или наоборот) роняет тест.
  it("поддерживает ровно те языки, для которых есть словари", () => {
    const files = readdirSync(MESSAGES_DIR)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.replace(/\.json$/, ""))
      .sort();
    expect(files).toEqual([...LOCALES].sort());
  });

  it.each(LOCALES)("загружает словарь %s с ключами оболочки", async (locale) => {
    const messages = await loadMessages(locale);
    const shell = messages.LocalFirst as Record<string, unknown> | undefined;
    expect(typeof shell?.language).toBe("string");
    expect(typeof shell?.deviceHint).toBe("string");
    expect(typeof shell?.storageError).toBe("string");
    const common = messages.Common as Record<string, unknown> | undefined;
    expect(typeof common?.themeDark).toBe("string");
    expect(typeof common?.themeLight).toBe("string");
  });
});
