import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { SERVICE_WORKER_PATH, buildPrecacheManifest, type PrecacheFile } from "./src/pwa/precache.ts";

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
 * Тесты синхронизации поднимают сервер на случайном порту этого компьютера.
 * Послабление есть только у preview под Playwright (`SMART_LISTS_E2E`), а
 * строгость самой политики закреплена в `security-headers.test.ts`.
 */
if (process.env.SMART_LISTS_E2E === "1") {
  const name = "Content-Security-Policy";
  sitewideHeaders[name] = (sitewideHeaders[name] ?? "").replace(
    "connect-src 'self'",
    "connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*",
  );
}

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

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

/**
 * Собирает `src/pwa/sw.ts` в `/sw.js` и вписывает в него список всех файлов
 * сборки (чанки, стили, wasm, воркеры Evolu и файлы `public/`) с версией.
 * Отдельная библиотека (Workbox и обёртки) не нужна: вся логика — несколько
 * десятков строк, а лишняя зависимость в коде, который управляет тем, что
 * исполняется на устройстве, — лишняя точка доверия.
 *
 * Только для `vite build`: в dev-режиме service worker не регистрируется.
 */
function serviceWorker(): Plugin {
  let publicDir = "";
  return {
    name: "smart-lists:service-worker",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    buildStart() {
      this.emitFile({
        type: "chunk",
        id: fileURLToPath(new URL("./src/pwa/sw.ts", import.meta.url)),
        fileName: SERVICE_WORKER_PATH.slice(1),
      });
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const files: PrecacheFile[] = Object.values(bundle).map((output) => ({
          path: `/${output.fileName}`,
          hash: sha256(output.type === "chunk" ? output.code : output.source),
        }));
        if (publicDir) {
          for (const path of filesUnder(publicDir)) {
            files.push({
              path: `/${relative(publicDir, path).split(sep).join("/")}`,
              hash: sha256(readFileSync(path)),
            });
          }
        }
        const manifest = buildPrecacheManifest(files, sha256);
        const sw = bundle[SERVICE_WORKER_PATH.slice(1)];
        if (sw?.type !== "chunk" || !sw.code.includes("__PRECACHE_MANIFEST__")) {
          throw new Error("sw.js собран без места для списка файлов");
        }
        // Service worker регистрируется как классический скрипт: импорт
        // общего с приложением чанка в нём — ошибка исполнения и нет офлайна.
        if (sw.imports.length > 0 || sw.dynamicImports.length > 0) {
          throw new Error(`sw.js импортирует чанки приложения: ${[...sw.imports, ...sw.dynamicImports].join(", ")}`);
        }
        sw.code = sw.code.replaceAll("__PRECACHE_MANIFEST__", JSON.stringify(manifest));
      },
    },
  };
}

/**
 * Имитация нового деплоя для E2E: вкладке с cookie `e2e-next-deploy` preview
 * отдаёт тот же `sw.js`, но с другой версией. Cookie у каждого контекста
 * браузера своя, поэтому параллельные тесты «нового деплоя» не видят.
 * Включается только переменной окружения из `playwright.config.ts`; на
 * хостинге preview-сервера нет вовсе.
 */
function fakeNextDeploy(): Plugin {
  return {
    name: "smart-lists:e2e-next-deploy",
    configurePreviewServer(server) {
      if (process.env.SMART_LISTS_E2E !== "1") return;
      const outDir = server.config.build.outDir;
      server.middlewares.use((req, res, next) => {
        if (req.url !== SERVICE_WORKER_PATH || !/(?:^|;\s*)e2e-next-deploy=1(?:;|$)/.test(req.headers.cookie ?? "")) {
          return next();
        }
        const code = readFileSync(join(server.config.root, outDir, "sw.js"), "utf8");
        res.setHeader("Content-Type", "text/javascript");
        res.setHeader("Cache-Control", "no-cache");
        res.end(code.replace(/"version":"([0-9a-f]+)"/, '"version":"$1-next"'));
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), serviceWorker(), fakeNextDeploy()],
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
