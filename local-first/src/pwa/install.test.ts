import { describe, expect, it } from "vitest";

import { installOption, isAppleMobile } from "./install";

describe("installOption", () => {
  it("уже установленному ничего не предлагает", () => {
    expect(installOption({ standalone: true, canPrompt: true, appleMobile: true })).toBe("none");
  });

  it("системное окно, если браузер его дал", () => {
    expect(installOption({ standalone: false, canPrompt: true, appleMobile: false })).toBe("prompt");
  });

  it("на iPhone и iPad — подсказка, на прочих без события — ничего", () => {
    expect(installOption({ standalone: false, canPrompt: false, appleMobile: true })).toBe("ios");
    expect(installOption({ standalone: false, canPrompt: false, appleMobile: false })).toBe("none");
  });
});

describe("isAppleMobile", () => {
  it("узнаёт iPhone и iPad, в том числе iPadOS под видом Mac", () => {
    expect(isAppleMobile("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe(true);
    expect(isAppleMobile("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe(true);
    expect(isAppleMobile("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe(false);
    expect(isAppleMobile("Mozilla/5.0 (Linux; Android 15)", 5)).toBe(false);
  });
});
