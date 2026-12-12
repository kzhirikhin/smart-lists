import { describe, expect, it } from "vitest";

import { spaceIdFromPath, spacePath } from "./router";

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
