import { useSyncExternalStore } from "react";

/**
 * Минимальный роутер: в приложении один вид маршрута — пространство
 * `/s/<id>`. Своя реализация вместо библиотеки: адресов два, а всякая новая
 * зависимость здесь — код рядом с расшифрованными данными.
 *
 * id в адресе ничего не открывает сам по себе: он только выбирает одно из
 * пространств этого устройства, а неизвестный id ведёт в основное.
 */

const SPACE_PATH = /^\/s\/([A-Za-z0-9_-]{1,64})\/?$/;

/** id пространства из пути или null, если путь не про пространство. */
export function spaceIdFromPath(pathname: string): string | null {
  return SPACE_PATH.exec(pathname)?.[1] ?? null;
}

export function spacePath(spaceId: string): string {
  return `/s/${encodeURIComponent(spaceId)}`;
}

const CHANGE = "local-first:navigate";

function subscribe(listener: () => void): () => void {
  window.addEventListener("popstate", listener);
  window.addEventListener(CHANGE, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(CHANGE, listener);
  };
}

const getPathname = () => window.location.pathname;

/** Текущий путь; перерисовывает при навигации и кнопках браузера. */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, getPathname);
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === window.location.pathname) return;
  if (options.replace) window.history.replaceState(null, "", path);
  else window.history.pushState(null, "", path);
  window.dispatchEvent(new Event(CHANGE));
}
