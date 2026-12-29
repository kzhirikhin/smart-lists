/**
 * Адрес сервера синхронизации задаётся при сборке. Пока его нет, приложение
 * ни к какому серверу не обращается, а пункта «Синхронизация» нет в меню.
 *
 * В тестовой сборке адрес берётся из localStorage: у каждого теста свой
 * сервер на своём порту. Vite подставляет режим при сборке, и в production
 * этой ветки не остаётся.
 */
export function syncServerUrl(): string | null {
  if (import.meta.env.MODE === "e2e") return window.localStorage.getItem("e2e-sync-url");
  const url: unknown = import.meta.env.VITE_SYNC_URL;
  return typeof url === "string" && url !== "" ? url : null;
}
