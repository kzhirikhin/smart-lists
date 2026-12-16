import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { buildPrecacheManifest, cacheName, routeRequest, staleCaches } from "./precache";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const ORIGIN = "https://lists.example";

describe("buildPrecacheManifest", () => {
  const files = [
    { path: "/index.html", hash: "a" },
    { path: "/assets/index-1.js", hash: "b" },
    { path: "/sw.js", hash: "c" },
    { path: "/assets/index-1.js.map", hash: "d" },
  ];

  it("кладёт всё, кроме самого sw.js и карт, по порядку", () => {
    expect(buildPrecacheManifest(files, sha).urls).toEqual(["/assets/index-1.js", "/index.html"]);
  });

  it("версия зависит от содержимого, но не от порядка и не от sw.js", () => {
    const base = buildPrecacheManifest(files, sha).version;
    expect(buildPrecacheManifest(files.toReversed(), sha).version).toBe(base);
    expect(
      buildPrecacheManifest(files.map((f) => (f.path === "/sw.js" ? { ...f, hash: "z" } : f)), sha).version,
    ).toBe(base);
    expect(
      buildPrecacheManifest(files.map((f) => (f.path === "/index.html" ? { ...f, hash: "z" } : f)), sha).version,
    ).not.toBe(base);
  });

  it("отказывает на повторах и относительных путях", () => {
    expect(() => buildPrecacheManifest([...files, { path: "/index.html", hash: "x" }], sha)).toThrow();
    expect(() => buildPrecacheManifest([{ path: "index.html", hash: "x" }], sha)).toThrow();
  });
});

describe("staleCaches", () => {
  it("удаляет только свои прежние версии", () => {
    expect(staleCaches([cacheName("old"), cacheName("new"), "other-cache"], "new")).toEqual([cacheName("old")]);
  });
});

describe("routeRequest", () => {
  const precached = new Set(["/index.html", "/e2e.html", "/assets/index-1.js"]);
  const route = (url: string, extra: Partial<{ method: string; mode: string }> = {}) =>
    routeRequest({ method: "GET", mode: "cors", origin: ORIGIN, url, ...extra }, precached);

  it("маршруты приложения получают оболочку из кэша", () => {
    for (const path of ["/", "/s/abc", "/s/abc/trash", "/s/abc?x=1"]) {
      expect(route(`${ORIGIN}${path}`, { mode: "navigate" }), path).toEqual({ kind: "cache", path: "/index.html" });
    }
  });

  it("отдельная HTML-страница сборки отдаётся сама", () => {
    expect(route(`${ORIGIN}/e2e.html`, { mode: "navigate" })).toEqual({ kind: "cache", path: "/e2e.html" });
  });

  it("переход к файлу, которого нет в сборке, идёт в сеть", () => {
    expect(route(`${ORIGIN}/robots.txt`, { mode: "navigate" })).toEqual({ kind: "network" });
    expect(route(`${ORIGIN}/other.html`, { mode: "navigate" })).toEqual({ kind: "network" });
  });

  it("файлы сборки — из кэша, остальное — в сеть", () => {
    expect(route(`${ORIGIN}/assets/index-1.js`)).toEqual({ kind: "cache", path: "/assets/index-1.js" });
    expect(route(`${ORIGIN}/assets/index-2.js`)).toEqual({ kind: "network" });
  });

  it("не трогает чужой origin и запросы кроме GET", () => {
    expect(route("https://evil.example/assets/index-1.js")).toEqual({ kind: "network" });
    expect(route(`${ORIGIN}/assets/index-1.js`, { method: "POST" })).toEqual({ kind: "network" });
    expect(route("not a url")).toEqual({ kind: "network" });
  });
});
