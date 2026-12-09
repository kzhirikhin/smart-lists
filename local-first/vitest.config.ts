import { defineConfig } from "vitest/config";

/**
 * Юнит-тесты чистых функций. Интерфейс проверяет Playwright (`e2e/`) в
 * настоящем браузере и под production-CSP.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
