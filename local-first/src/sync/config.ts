/**
 * Адрес сервера синхронизации (`relay/`). Тот же адрес разрешён в CSP
 * (`vercel.json`), и расходиться им не даёт `security-headers.test.ts`.
 */
export const SYNC_SERVER_URL = "https://sync.eavelamp.com";

/**
 * В тестовой сборке адрес берётся из localStorage: у каждого теста свой сервер
 * на своём порту, а без адреса пункта «Синхронизация» нет в меню. Vite
 * подставляет режим при сборке, и в production этой ветки не остаётся.
 */
export function syncServerUrl(): string | null {
  if (import.meta.env.MODE === "e2e") return window.localStorage.getItem("e2e-sync-url");
  return SYNC_SERVER_URL;
}
