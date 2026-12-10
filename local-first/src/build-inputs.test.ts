import { describe, expect, it } from "vitest";

import { buildInputs } from "../vite.config";

describe("точки входа сборки", () => {
  it("production-сборка не содержит тестовую страницу с доступом к хранилищу", () => {
    expect(Object.keys(buildInputs("production"))).toEqual(["index"]);
  });

  it("тестовая сборка её содержит", () => {
    expect(Object.keys(buildInputs("e2e"))).toEqual(["index", "e2e"]);
  });
});
