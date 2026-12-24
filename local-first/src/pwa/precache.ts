/**
 * Список файлов офлайн-кэша и версия сборки.
 *
 * Собирается при `vite build` (плагин в `vite.config.ts`) и вписывается в
 * `sw.js`. Версия — хеш всего содержимого: любая правка любого файла меняет
 * байты `sw.js`, браузер видит новый service worker и готовит обновление.
 * Неизменная сборка, наоборот, даёт байт-в-байт тот же `sw.js`, и ложной
 * плашки «доступна новая версия» не бывает.
 *
 * Модуль чистый: его используют и Node (сборка), и сам service worker.
 */

export type PrecacheFile = { path: string; hash: string };
export type PrecacheManifest = { version: string; urls: string[] };

/** Сам service worker в свой кэш не кладётся: его обновляет браузер. */
export const SERVICE_WORKER_PATH = "/sw.js";

/** Что из сборки не нужно для работы офлайн. */
export function isPrecached(path: string): boolean {
  return path !== SERVICE_WORKER_PATH && !path.endsWith(".map") && !path.startsWith("/.");
}

/**
 * Манифест для `sw.js`. `digest` — хеш-функция среды (в Node — SHA-256):
 * модулю не нужно знать, где он выполняется.
 */
export function buildPrecacheManifest(
  files: readonly PrecacheFile[],
  digest: (text: string) => string,
): PrecacheManifest {
  const kept = files
    .filter((file) => isPrecached(file.path))
    .toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const paths = new Set<string>();
  for (const file of kept) {
    if (!file.path.startsWith("/")) throw new Error(`Путь кэша без ведущего слэша: ${file.path}`);
    if (paths.has(file.path)) throw new Error(`Файл кэша повторяется: ${file.path}`);
    paths.add(file.path);
  }
  const version = digest(kept.map((file) => `${file.path}\0${file.hash}`).join("\n")).slice(0, 16);
  return { version, urls: kept.map((file) => file.path) };
}

/** Имя кэша версии. Префикс отличает наши кэши от чужих при очистке. */
export const CACHE_PREFIX = "smart-lists-";
export function cacheName(version: string): string {
  return `${CACHE_PREFIX}${version}`;
}

/** Кэши прежних версий, которые можно удалить после переключения. */
export function staleCaches(names: readonly string[], version: string): string[] {
  const current = cacheName(version);
  return names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== current);
}

export type RouteInput = {
  method: string;
  url: string;
  mode: string;
  origin: string;
};

/**
 * Откуда отвечать на запрос.
 *
 * - Переход по адресу приложения (`/s/<id>`, `/s/<id>/trash`, `/`) — та же
 *   оболочка `index.html` из кэша: маршруты разбирает сам SPA, как и
 *   rewrite в `vercel.json`. Страница из кэша, а не из сети, — иначе новая
 *   версия попадала бы к пользователю без кнопки обновления.
 * - Файл из списка — из кэша.
 * - Остальное — мимо service worker'а, обычным запросом браузера. Чужие
 *   origin сюда не дойдут: их запрещает CSP.
 */
export function routeRequest(
  request: RouteInput,
  precached: ReadonlySet<string>,
): { kind: "cache"; path: string } | { kind: "network" } {
  if (request.method !== "GET") return { kind: "network" };
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return { kind: "network" };
  }
  if (url.origin !== request.origin) return { kind: "network" };
  if (request.mode === "navigate") {
    // Отдельные HTML-страницы сборки (тестовая `e2e.html`) отдаются как есть.
    if (url.pathname.endsWith(".html") && precached.has(url.pathname)) {
      return { kind: "cache", path: url.pathname };
    }
    if (url.pathname.endsWith(".html") || !looksLikeAppRoute(url.pathname)) {
      return { kind: "network" };
    }
    return precached.has("/index.html") ? { kind: "cache", path: "/index.html" } : { kind: "network" };
  }
  return precached.has(url.pathname) ? { kind: "cache", path: url.pathname } : { kind: "network" };
}

/** Адрес без расширения файла — маршрут приложения, а не файл. */
function looksLikeAppRoute(pathname: string): boolean {
  const last = pathname.split("/").pop() ?? "";
  return !last.includes(".");
}
