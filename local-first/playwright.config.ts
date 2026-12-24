import { defineConfig, devices } from "@playwright/test";

const isCI = Boolean(process.env.CI);
const port = 4173;
const baseURL = `http://127.0.0.1:${port}`;

/**
 * E2E против production-сборки (`vite build` + `vite preview`) с заголовками
 * из `vercel.json`. Только Chromium, как в старом приложении.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: 0,
  reporter: isCI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run build -- --mode e2e && npm run preview -- --host 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: !isCI,
    timeout: 120_000,
    // Включает имитацию нового деплоя для теста обновления (vite.config.ts).
    env: { SMART_LISTS_E2E: "1" },
  },
});
