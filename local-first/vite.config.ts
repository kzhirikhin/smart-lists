import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

type VercelConfig = {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};

/**
 * Заголовки безопасности заданы один раз — в `vercel.json`, откуда их берёт
 * хостинг. `vite preview` отдаёт те же заголовки, поэтому E2E проверяет
 * сборку под той же CSP, что и production, а не под отдельной копией политики.
 *
 * Dev-сервер их не получает: Vite в разработке вставляет стили inline-тегами,
 * и строгая CSP сломала бы горячую перезагрузку.
 */
const vercel = JSON.parse(
  readFileSync(new URL("./vercel.json", import.meta.url), "utf8"),
) as VercelConfig;

const sitewideHeaders = Object.fromEntries(
  vercel.headers
    .filter((rule) => rule.source === "/(.*)")
    .flatMap((rule) => rule.headers.map(({ key, value }) => [key, value])),
);

/**
 * Точки входа сборки. Страница `e2e.html` открывает тестам прямой доступ к
 * хранилищу и поэтому собирается только в режиме `e2e`; production-сборка
 * её не содержит, что закреплено тестом `build-inputs.test.ts`.
 */
export function buildInputs(mode: string): Record<string, string> {
  const inputs: Record<string, string> = {
    index: fileURLToPath(new URL("./index.html", import.meta.url)),
  };
  if (mode === "e2e") {
    inputs.e2e = fileURLToPath(new URL("./e2e.html", import.meta.url));
  }
  return inputs;
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Тот же алиас, что в старом приложении: перенесённые компоненты
    // импортируются без правки путей.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    rollupOptions: { input: buildInputs(mode) },
  },
  worker: { format: "es" },
  // Evolu грузит SQLite (wasm) сам; предварительная сборка Vite в dev ломает
  // пути к wasm-файлу.
  optimizeDeps: { exclude: ["@evolu/sqlite-wasm", "kysely"] },
  server: {
    // Словари лежат в корне репозитория, общем со старым приложением.
    fs: {
      allow: [
        fileURLToPath(new URL(".", import.meta.url)),
        fileURLToPath(new URL("../messages", import.meta.url)),
      ],
    },
  },
  preview: {
    headers: sitewideHeaders,
  },
}));
