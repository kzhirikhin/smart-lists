import { useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";

import { updater } from "@/pwa/update";

/**
 * Плашка «Доступна новая версия». Новая версия применяется только по кнопке:
 * до нажатия работает прежняя, сколько бы вкладку ни перезагружали.
 */
export function UpdateBanner() {
  const ready = useSyncExternalStore(updater.subscribe, updater.isReady, () => false);
  const t = useTranslations("LocalFirst.pwa");
  if (!ready) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[100] flex justify-center px-4">
      <div
        role="status"
        data-testid="update-banner"
        className="fade-enter pointer-events-auto flex items-center gap-3 rounded-lg bg-white px-4 py-2.5 text-sm text-gray-800 shadow-lg ring-1 ring-black/5 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-white/10"
      >
        <span>{t("updateReady")}</span>
        <button
          type="button"
          data-testid="update-apply"
          onClick={() => updater.apply()}
          className="rounded-md bg-gray-900 px-3 py-1 text-sm font-medium text-white transition hover:bg-gray-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {t("updateApply")}
        </button>
      </div>
    </div>
  );
}
