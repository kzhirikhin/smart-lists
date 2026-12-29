import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SYNC_SERVER_URL } from "./sync/config";

/**
 * Контракт заголовков из `vercel.json`. E2E проверяет, что под этой политикой
 * нет нарушений, но не заметит её ослабления: с `'unsafe-inline'` тесты тоже
 * зелёные. Здесь закреплено, что ослаблять нельзя без явной правки теста.
 *
 * Код приложения — главная граница доверия local-first: кто выполнит свой
 * скрипт на странице, тот прочитает расшифрованные данные и фразу.
 */

type Header = { key: string; value: string };
type Rule = { source: string; headers: Header[] };

const vercel = JSON.parse(
  readFileSync(new URL("../vercel.json", import.meta.url), "utf8"),
) as { headers: Rule[] };

const sitewide = vercel.headers.find((rule) => rule.source === "/(.*)");
const header = (key: string) =>
  sitewide?.headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value;

const csp = new Map(
  (header("Content-Security-Policy") ?? "")
    .split(";")
    .map((part) => part.trim().split(/\s+/))
    .filter((tokens) => tokens[0])
    .map((tokens) => [tokens[0] as string, tokens.slice(1)]),
);

describe("Content-Security-Policy", () => {
  it("закрыта по умолчанию", () => {
    expect(csp.get("default-src")).toEqual(["'none'"]);
  });

  it("исполняет скрипты и стили только своего origin", () => {
    // 'wasm-unsafe-eval' разрешает только компиляцию WebAssembly (SQLite
    // локальной базы); eval и new Function он не открывает.
    expect(csp.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(csp.get("style-src")).toEqual(["'self'"]);
  });

  it("воркеры — только свои, запросы — к своему origin и серверу синхронизации", () => {
    // Ровно один внешний адрес: любой другой дал бы чужому скрипту, если он
    // всё же выполнится, куда отправить расшифрованные данные.
    expect(csp.get("worker-src")).toEqual(["'self'"]);
    expect(csp.get("connect-src")).toEqual(["'self'", SYNC_SERVER_URL, SYNC_SERVER_URL.replace(/^https:/, "wss:")]);
    expect(SYNC_SERVER_URL).toMatch(/^https:\/\/[a-z.]+$/);
  });

  it("не содержит послаблений ни в одной директиве", () => {
    for (const [directive, sources] of csp) {
      for (const weak of ["'unsafe-inline'", "'unsafe-eval'", "'allow-duplicates'", "*", "data:", "blob:", "http:", "https:", "ws:", "wss:"]) {
        expect(sources, `${directive} содержит ${weak}`).not.toContain(weak);
      }
    }
  });

  it("требует Trusted Types для DOM-синков", () => {
    expect(csp.get("require-trusted-types-for")).toEqual(["'script'"]);
    // Единственная разрешённая политика — `default` (src/trusted-types.ts):
    // через неё проходят только адреса воркеров Evolu. Без
    // 'allow-duplicates' вторую политику создать нельзя.
    expect(csp.get("trusted-types")).toEqual(["default"]);
  });

  it("запрещает base, плагины, формы и встраивание", () => {
    expect(csp.get("base-uri")).toEqual(["'none'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("form-action")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
  });
});

describe("прочие заголовки безопасности", () => {
  it("заданы для всех путей", () => {
    expect(header("X-Content-Type-Options")).toBe("nosniff");
    expect(header("X-Frame-Options")).toBe("DENY");
    expect(header("Referrer-Policy")).toBe("no-referrer");
    expect(header("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(header("Strict-Transport-Security")).toMatch(/max-age=\d{8,}/);
    expect(header("Permissions-Policy")).toContain("camera=()");
  });
});

describe("service worker", () => {
  it("sw.js не кэшируется по HTTP", () => {
    // Иначе CDN или браузер отдавали бы старый sw.js, и новая версия
    // находилась бы с задержкой. Браузер и сам сверяет sw.js мимо кэша
    // (`updateViaCache: "none"`), заголовок — вторая линия.
    const rule = vercel.headers.find((r) => r.source === "/sw.js");
    expect(rule?.headers).toContainEqual({ key: "Cache-Control", value: "no-cache" });
  });
});
