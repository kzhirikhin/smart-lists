import { describe, expect, it } from "vitest";

import { isAllowedWorkerUrl } from "./trusted-types";

const ORIGIN = "https://smart-lists.example";

describe("isAllowedWorkerUrl", () => {
  it("пропускает воркеры Evolu из собственной сборки", () => {
    expect(isAllowedWorkerUrl(`${ORIGIN}/assets/Db.worker-AbC_12-x.js`, ORIGIN)).toBe(true);
    expect(isAllowedWorkerUrl("/assets/Shared.worker-AbC12.js", ORIGIN)).toBe(true);
  });

  it("пропускает service worker приложения", () => {
    expect(isAllowedWorkerUrl("/sw.js", ORIGIN)).toBe(true);
    expect(isAllowedWorkerUrl(`${ORIGIN}/sw.js`, ORIGIN)).toBe(true);
  });

  it("отказывает всему остальному", () => {
    for (const url of [
      "https://evil.example/assets/Db.worker-abc.js",
      `${ORIGIN}/assets/index-abc.js`,
      `${ORIGIN}/assets/Db.worker-abc.js?x=1`,
      `${ORIGIN}/assets/Db.worker-abc.js#x`,
      `${ORIGIN}/assets/../assets/Db.worker-abc.js`,
      `${ORIGIN}/assets/%2e%2e/Db.worker-abc.js`,
      `${ORIGIN}/other/Db.worker-abc.js`,
      `${ORIGIN}/assets/sw.js`,
      `${ORIGIN}/sw.js?v=1`,
      "https://evil.example/sw.js",
      "data:text/javascript,alert(1)",
      "blob:https://smart-lists.example/123",
      "javascript:alert(1)",
      "",
    ]) {
      expect(isAllowedWorkerUrl(url, ORIGIN), url).toBe(false);
    }
  });
});
