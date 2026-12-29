import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";
import { MonitorDown } from "lucide-react";

import { MenuButton, MenuSection } from "@/components/ui/Menu";
import { currentInstallOption, promptInstall, subscribeInstall } from "@/pwa/install";

/** Раздел меню настроек про само приложение: установка на устройство. */
export function AppSettings() {
  const t = useTranslations("LocalFirst.pwa");
  const install = useSyncExternalStore(subscribeInstall, currentInstallOption, () => "none" as const);
  const [showIosHint, setShowIosHint] = useState(false);

  if (install === "none") return null;
  return (
    <MenuSection>
      <MenuButton
        icon={MonitorDown}
        label={t("install")}
        data-testid="app-install"
        data-mode={install}
        onClick={() => (install === "prompt" ? void promptInstall() : setShowIosHint((shown) => !shown))}
      />
      {install === "ios" && showIosHint && (
        <p data-testid="app-install-ios-hint" className="px-2 pb-2 text-xs text-gray-500 dark:text-zinc-400">
          {t("installIosHint")}
        </p>
      )}
    </MenuSection>
  );
}
