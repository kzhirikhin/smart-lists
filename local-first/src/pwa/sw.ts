/**
 * Service worker приложения: офлайн-запуск и обновление только по кнопке.
 *
 * Собирается отдельным файлом `/sw.js` (плагин в `vite.config.ts`), который
 * подставляет вместо `__PRECACHE_MANIFEST__` список файлов и версию сборки.
 * С приложением он делит только чистый модуль `precache.ts`, поэтому в
 * `sw.js` нет ни `import`, ни общих чанков — это обычный классический скрипт.
 *
 * Жизненный цикл:
 * - install: скачать все файлы версии в её кэш. Если хоть один не скачался,
 *   установка проваливается и прежняя версия продолжает работать;
 * - waiting: новая версия ждёт. Сама она не активируется — приложение
 *   показывает плашку, и только кнопка присылает `SKIP_WAITING`;
 * - activate: удалить кэши прежних версий и взять открытые вкладки под
 *   контроль. Вкладки затем перезагружаются сами (см. `update.ts`).
 *
 * Данные пользователя здесь не участвуют: они в локальной базе (OPFS), а
 * не в Cache Storage, и смена версии их не трогает.
 */

import { cacheName, routeRequest, staleCaches, type PrecacheManifest } from "./precache";

// Типы среды service worker'а. Библиотека `webworker` конфликтует с `DOM`
// в общем tsconfig, поэтому описано ровно то, что используется.
type ExtendableEvent = Event & { waitUntil(promise: Promise<unknown>): void };
type FetchEvent = ExtendableEvent & {
  request: Request;
  respondWith(response: Promise<Response>): void;
};
type ExtendableMessageEvent = ExtendableEvent & { data: unknown };
type ServiceWorkerScope = {
  location: Location;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: "install" | "activate", listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEvent) => void): void;
  addEventListener(type: "message", listener: (event: ExtendableMessageEvent) => void): void;
};

declare const __PRECACHE_MANIFEST__: PrecacheManifest;

const scope = globalThis as unknown as ServiceWorkerScope;
const manifest = __PRECACHE_MANIFEST__;
const CACHE = cacheName(manifest.version);
const precached = new Set(manifest.urls);

scope.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // `reload` — мимо HTTP-кэша браузера: иначе в новую версию мог бы
      // попасть устаревший `index.html`.
      cache.addAll(manifest.urls.map((url) => new Request(url, { cache: "reload" }))),
    ),
  );
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(staleCaches(names, manifest.version).map((name) => caches.delete(name))))
      .then(() => scope.clients.claim()),
  );
});

scope.addEventListener("message", (event) => {
  const data = event.data as { type?: unknown } | null;
  if (data?.type === "SKIP_WAITING") void scope.skipWaiting();
});

scope.addEventListener("fetch", (event) => {
  const { request } = event;
  const route = routeRequest(
    { method: request.method, url: request.url, mode: request.mode, origin: scope.location.origin },
    precached,
  );
  if (route.kind === "network") return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(route.path);
      // Кэш версии мог быть удалён браузером или вручную: тогда сеть.
      return cached ?? fetch(request);
    }),
  );
});
