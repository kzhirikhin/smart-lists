import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";

import { menuItemClass } from "@/components/ui/Dialog";
import { currentInstallOption, promptInstall, subscribeInstall } from "@/pwa/install";

/** Раздел меню настроек про само приложение: установка на устройство. */
export function AppSettings() {
  const t = useTranslations("LocalFirst.pwa");
  const install = useSyncExternalStore(subscribeInstall, currentInstallOption, () => "none" as const);
  const [showIosHint, setShowIosHint] = useState(false);

  if (install === "none") return null;
  return (
    <div className="mt-4 flex flex-col gap-2 border-t border-gray-100 pt-4 dark:border-zinc-700">
      <button
        type="button"
        data-testid="app-install"
        data-mode={install}
        onClick={() => (install === "prompt" ? void promptInstall() : setShowIosHint((shown) => !shown))}
        className={menuItemClass}
      >
        {t("install")}
      </button>
      {install === "ios" && showIosHint && (
        <p data-testid="app-install-ios-hint" className="text-xs text-gray-500 dark:text-zinc-400">
          {t("installIosHint")}
        </p>
      )}
    </div>
  );
}
