import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Приёмы библиотек, которые под нашей CSP (`style-src 'self'`) дают
 * нарушение. E2E ловит их только на пройденном сценарии, поэтому самые
 * известные запрещены по всему `src` заранее.
 */
const FORBIDDEN: { pattern: RegExp; reason: string }[] = [
  {
    pattern: /mode=["']popLayout["']/,
    reason: "AnimatePresence popLayout вставляет <style> в документ",
  },
  {
    pattern: /from ["']react-hot-toast["']/,
    reason: "react-hot-toast вставляет <style> через goober",
  },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".test.ts")
      ? [path]
      : [];
  });
}

describe("приёмы, несовместимые с CSP", () => {
  const files = sourceFiles(join(import.meta.dirname, "."));

  it("каталог обходится", () => {
    expect(files.some((file) => file.endsWith("ListsContainer.tsx"))).toBe(true);
  });

  for (const { pattern, reason } of FORBIDDEN) {
    it(`нигде нет: ${reason}`, () => {
      const offenders = files.filter((file) =>
        pattern.test(readFileSync(file, "utf8")),
      );
      expect(offenders).toEqual([]);
    });
  }
});
