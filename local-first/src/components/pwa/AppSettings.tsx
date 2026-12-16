import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";

import { currentInstallOption, promptInstall, subscribeInstall } from "@/pwa/install";
import { readPersistence, requestPersistence, type Persistence } from "@/pwa/persistence";

/**
 * Раздел меню настроек про само приложение: установка на устройство и
 * защита данных от автоочистки браузером.
 */
export function AppSettings() {
  const t = useTranslations("LocalFirst.pwa");
  const install = useSyncExternalStore(subscribeInstall, currentInstallOption, () => "none" as const);
  const [showIosHint, setShowIosHint] = useState(false);
  const [persistence, setPersistence] = useState<Persistence | null>(null);

  useEffect(() => {
    let active = true;
    void readPersistence().then((value) => {
      if (active) setPersistence(value);
    });
    return () => {
      active = false;
    };
  }, []);

  const buttonClass =
    "self-start rounded-md border border-gray-200 px-2.5 py-1 text-sm text-gray-700 transition hover:bg-gray-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-gray-100 pt-4 dark:border-zinc-700">
      {install !== "none" && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            data-testid="app-install"
            data-mode={install}
            onClick={() => (install === "prompt" ? void promptInstall() : setShowIosHint((shown) => !shown))}
            className={buttonClass}
          >
            {t("install")}
          </button>
          {install === "ios" && showIosHint && (
            <p data-testid="app-install-ios-hint" className="text-xs text-gray-500 dark:text-zinc-400">
              {t("installIosHint")}
            </p>
          )}
        </div>
      )}
      {persistence !== null && persistence !== "unsupported" && (
        <div className="flex flex-col gap-2" data-testid="storage-persistence" data-state={persistence}>
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            {persistence === "persisted" ? t("storagePersisted") : t("storageNotPersisted")}
          </p>
          {persistence === "not-persisted" && (
            <button
              type="button"
              data-testid="storage-persist-request"
              onClick={() => void requestPersistence().then(setPersistence)}
              className={buttonClass}
            >
              {t("storageProtect")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
