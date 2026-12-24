/**
 * Единственная политика Trusted Types приложения.
 *
 * CSP требует Trusted Types для всех DOM-синков (`require-trusted-types-for
 * 'script'`). Evolu создаёт свои воркеры сам — `new Worker(new URL(...))`
 * внутри библиотеки, — и передать туда объект нашей именованной политики
 * нельзя. Такой вызов проходит только через политику `default`, поэтому она
 * и заведена, но сведена к минимуму:
 *
 * - умеет только `createScriptURL`: HTML и скрипты строкой по-прежнему
 *   блокируются, `innerHTML` и `eval` остаются закрыты;
 * - пропускает только файлы воркеров Evolu из собственной сборки
 *   (`/assets/Db.worker-*.js`, `/assets/Shared.worker-*.js`) и service
 *   worker `/sw.js` (регистрация — тоже синк Trusted Types) того же origin,
 *   без query и fragment; всё остальное — исключение и отказ браузера;
 * - создаётся первым модулем приложения: CSP разрешает ровно одну политику с
 *   именем `default` (`trusted-types default` без `'allow-duplicates'`), так
 *   что чужой код после нас вторую создать не сможет.
 */

const WORKER_PATH = /^(?:\/assets\/(?:Db|Shared)\.worker-[\w-]+\.js|\/sw\.js)$/;

/** Можно ли создать воркер из этого адреса. Вынесено отдельно ради юнит-теста. */
export function isAllowedWorkerUrl(raw: string, origin: string): boolean {
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return false;
  }
  return (
    url.origin === origin &&
    WORKER_PATH.test(url.pathname) &&
    url.search === "" &&
    url.hash === "" &&
    // Сравнение с исходной строкой отсекает обходы через нормализацию URL
    // (`/assets/../`, `%2e`, обратные слэши): разрешён только канонический вид.
    (raw === url.href || raw === url.pathname)
  );
}

type TrustedTypesLike = {
  createPolicy: (
    name: string,
    rules: { createScriptURL: (value: string) => string },
  ) => unknown;
};

/** Ставит политику `default`. В браузерах без Trusted Types ничего не делает. */
export function installTrustedTypesPolicy(): void {
  const factory = (globalThis as { trustedTypes?: TrustedTypesLike }).trustedTypes;
  if (!factory) return;
  const origin = globalThis.location.origin;
  factory.createPolicy("default", {
    createScriptURL(value) {
      if (isAllowedWorkerUrl(value, origin)) return value;
      throw new TypeError("Адрес скрипта не разрешён политикой Trusted Types");
    },
  });
}

installTrustedTypesPolicy();
