import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Юнит-тесты чистых функций. Интерфейс проверяет Playwright (`e2e/`) в
 * настоящем браузере и под production-CSP.
 */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
