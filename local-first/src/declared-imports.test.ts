import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Каждый пакет, импортируемый из `src/` и `e2e/`, объявлен в своём
 * `package.json`.
 *
 * Папка лежит внутри репозитория старого приложения, и Node при поиске
 * модуля поднимается к корневому `node_modules`. Забытый в `package.json`
 * пакет (например, `next-intl` в перенесённом компоненте) локально
 * собирается, а на Vercel, где есть только эта папка, — нет. Хуже того, он
 * приехал бы в сборку мимо своего lock и выдержки Dependabot.
 */

const root = new URL("..", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const declared = new Set([...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)]);

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const SPECIFIER = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;

function packageName(specifier: string): string | null {
  if (specifier.startsWith(".") || specifier.startsWith("@/") || specifier.startsWith("node:")) {
    return null;
  }
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? `${parts[0]}/${parts[1]}` : (parts[0] ?? null);
}

describe("объявленные зависимости", () => {
  const files = [...sources("src"), ...sources("e2e")];

  it("набор файлов не пуст", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("каждый импортированный пакет есть в package.json", () => {
    const missing = new Set<string>();
    for (const file of files) {
      for (const match of readFileSync(join(root, file), "utf8").matchAll(SPECIFIER)) {
        const name = packageName(match[1] ?? "");
        if (name && !declared.has(name)) missing.add(`${name} (${file})`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
