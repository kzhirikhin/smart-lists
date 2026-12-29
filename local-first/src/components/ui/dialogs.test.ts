import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Клик мимо диалога его не закрывает — решение для всех окон приложения.
 * Подложка диалога узнаётся по классам `fixed inset-0`: у такого элемента не
 * должно быть обработчиков указателя. Собранный иначе диалог проверка не
 * заметит.
 */
const components = join(import.meta.dirname, "..");
const backdrops = readdirSync(components, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx"))
  .flatMap((file) => {
    const text = readFileSync(join(components, file), "utf8");
    return [...text.matchAll(/fixed inset-0/g)].map(({ index }) => ({
      file,
      // Открывающий тег целиком; обработчик со стрелкой оборвёт его раньше, но уже после своего имени.
      tag: text.slice(text.lastIndexOf("<", index), text.indexOf(">", index)),
    }));
  });

describe("диалоги", () => {
  it("находятся все известные", () => {
    expect(new Set(backdrops.map(({ file }) => file.split("/").at(-1)))).toEqual(
      new Set(["ConfirmModal.tsx", "Dialog.tsx", "MoveItemModal.tsx", "Notes.tsx", "SmartList.tsx"]),
    );
  });

  it("не закрываются по клику мимо", () => {
    for (const { file, tag } of backdrops) expect(tag, file).not.toMatch(/\bon[A-Z]\w*=/);
  });
});
