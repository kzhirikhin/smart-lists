import { describe, expect, it } from "vitest";

import { isTrashPath, spaceIdFromPath, spacePath, trashPath } from "./router";

describe("адрес пространства", () => {
  it("разбирает /s/<id> и собирает его обратно", () => {
    expect(spaceIdFromPath("/s/abc_DEF-123")).toBe("abc_DEF-123");
    expect(spaceIdFromPath("/s/abc/")).toBe("abc");
    expect(spaceIdFromPath(spacePath("Xy-_9"))).toBe("Xy-_9");
  });

  it("не принимает другие пути и посторонние символы", () => {
    for (const path of ["/", "/s/", "/s", "/x/abc", "/s/a/b", "/s/a%2Fb", "/s/<script>", `/s/${"a".repeat(65)}`]) {
      expect(spaceIdFromPath(path)).toBeNull();
    }
  });
});

describe("корзина пространства", () => {
  it("свой адрес у каждого пространства", () => {
    expect(trashPath("abc_DEF-123")).toBe("/s/abc_DEF-123/trash");
    expect(spaceIdFromPath("/s/abc/trash")).toBe("abc");
    expect(spaceIdFromPath("/s/abc/trash/")).toBe("abc");
    expect(isTrashPath("/s/abc/trash")).toBe(true);
    expect(isTrashPath("/s/abc")).toBe(false);
  });

  it("лишние сегменты не принимаются", () => {
    expect(spaceIdFromPath("/s/abc/trash/x")).toBeNull();
    expect(spaceIdFromPath("/s/abc/other")).toBeNull();
    expect(isTrashPath("/trash")).toBe(false);
  });
});
