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

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
});
