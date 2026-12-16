/**
 * Регистрация service worker'а и обновление по кнопке.
 *
 * Новая версия скачивается в фоне (браузер сам сверяет `sw.js` при
 * переходах, плюс проверка раз в час и при возврате на вкладку) и ждёт.
 * Пока пользователь не нажал «Обновить», работает прежняя: состояние не
 * меняется посреди работы, а плохой деплой не приезжает молча.
 *
 * После нажатия новая версия берёт управление, и все открытые вкладки
 * перезагружаются: в старой вкладке остался бы код прежней версии, чьи
 * файлы уже удалены из кэша и с хостинга. Данные это не задевает — они в
 * локальной базе, а каждая правка сохраняется сразу.
 */

/**
 * Адрес service worker'а. Совпадает с `SERVICE_WORKER_PATH` из
 * `precache.ts` (закреплено тестом), но не импортируется оттуда: общий модуль
 * сборщик вынес бы в общий чанк, и `sw.js` перестал бы быть самостоятельным
 * классическим скриптом.
 */
export const SERVICE_WORKER_URL = "/sw.js";

/** Как часто проверять, не вышла ли новая версия, пока вкладка открыта. */
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** Подмножество `ServiceWorkerContainer`, которым пользуется модуль. */
export type WorkerContainer = Pick<ServiceWorkerContainer, "controller" | "register"> & EventTarget;

export type Updater = {
  /** Готова ли новая версия к применению. */
  isReady(): boolean;
  subscribe(listener: () => void): () => void;
  /** Применить новую версию: все вкладки перезагрузятся. */
  apply(): void;
};

type Options = {
  container: WorkerContainer;
  reload: () => void;
  /**
   * Когда регистрировать. Установка скачивает всю сборку мимо HTTP-кэша,
   * поэтому в приложении она ждёт полной загрузки страницы и не отнимает
   * канал у первого показа.
   */
  after?: Promise<unknown>;
  /** Подписка на «вкладка снова видна» и таймер — снаружи, ради тестов. */
  onWake?: (check: () => void) => void;
};

export function createUpdater({ container, reload, after, onWake }: Options): Updater {
  let ready = false;
  let registration: ServiceWorkerRegistration | null = null;
  const listeners = new Set<() => void>();
  const setReady = (value: boolean) => {
    if (ready === value) return;
    ready = value;
    for (const listener of listeners) listener();
  };

  // Первое появление контроллера — это первая установка: страница уже
  // загружена из той же версии, перезагружать незачем. Любая следующая
  // смена — применённое обновление, своё или из соседней вкладки.
  let controlled = container.controller !== null;
  container.addEventListener("controllerchange", () => {
    if (controlled) reload();
    controlled = true;
  });

  // Новая версия «готова», только если уже есть действующая: при первой
  // установке ждущей версии нет и предлагать нечего.
  const offerIfWaiting = (reg: ServiceWorkerRegistration) => {
    if (reg.waiting && container.controller) setReady(true);
  };

  Promise.resolve(after)
    .then(() => container.register(SERVICE_WORKER_URL, { scope: "/", updateViaCache: "none" }))
    .then((reg) => {
      registration = reg;
      offerIfWaiting(reg);
      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        installing?.addEventListener("statechange", () => {
          if (installing.state === "installed") offerIfWaiting(reg);
        });
      });
      // Без сети проверка падает — это нормально, повторится позже.
      onWake?.(() => void reg.update().catch(() => undefined));
    })
    .catch(() => {
      // Без service worker'а приложение работает как обычный сайт, только
      // без офлайн-запуска. Сломать загрузку это не должно.
    });

  return {
    isReady: () => ready,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    apply() {
      const waiting = registration?.waiting;
      // Ждущей версии нет — её уже применила другая вкладка: достаточно
      // перезагрузиться.
      if (!waiting) return reload();
      waiting.postMessage({ type: "SKIP_WAITING" });
    },
  };
}

const inert: Updater = { isReady: () => false, subscribe: () => () => undefined, apply: () => undefined };

/**
 * Обновлятор приложения. В dev-режиме service worker не регистрируется:
 * кэш мешал бы горячей перезагрузке, а проверяется он на production-сборке.
 */
export const updater: Updater =
  !import.meta.env.DEV && typeof navigator !== "undefined" && "serviceWorker" in navigator
    ? createUpdater({
        container: navigator.serviceWorker,
        reload: () => window.location.reload(),
        after: new Promise((resolve) => {
          if (document.readyState === "complete") resolve(undefined);
          else window.addEventListener("load", resolve, { once: true });
        }),
        onWake(check) {
          window.setInterval(check, UPDATE_CHECK_INTERVAL_MS);
          document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") check();
          });
        },
      })
    : inert;
