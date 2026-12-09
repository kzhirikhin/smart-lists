import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE, LOCALES, detectLocale, isLocale } from "./locale";

describe("detectLocale", () => {
  it("предпочитает сохранённый выбор языкам браузера", () => {
    expect(detectLocale("ja", ["ru-RU", "en"])).toBe("ja");
  });

  it("берёт первый поддерживаемый язык браузера по основному подтегу", () => {
    expect(detectLocale(null, ["de-DE", "vi-VN", "ru"])).toBe("vi");
    expect(detectLocale(null, ["RU-ru"])).toBe("ru");
  });

  it("игнорирует испорченное сохранённое значение", () => {
    expect(detectLocale("xx", ["ru"])).toBe("ru");
    expect(detectLocale("__proto__", [])).toBe(DEFAULT_LOCALE);
  });

  it("падает на английский, если совпадений нет", () => {
    expect(detectLocale(null, ["de", "fr-FR"])).toBe("en");
    expect(detectLocale(null, [])).toBe("en");
  });
});

describe("isLocale", () => {
  it("принимает только поддерживаемые коды", () => {
    for (const locale of LOCALES) expect(isLocale(locale)).toBe(true);
    expect(isLocale("toString")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});
