
import { useSettings } from "@/components/providers/SettingsProvider";
import { useTranslations } from "use-intl";

/**
 * Компонент с переключателями пользовательских настроек.
 * Используется внутри HeaderSettings (и на мобильном, и на десктопе).
 */
export default function SettingsToggles() {
  const {
    showScrollToTop,
    toggleShowScrollToTop,
    showItemNumbers,
    toggleShowItemNumbers,
    showItemsCounter,
    toggleShowItemsCounter,
  } = useSettings();
  const t = useTranslations("Settings");

  return (
    <div className="flex flex-col gap-3 p-2">
      <SettingToggle
        testId="setting-show-item-numbers"
        label={t("showItemNumbers")}
        checked={showItemNumbers}
        onChange={toggleShowItemNumbers}
      />
      <SettingToggle
        testId="setting-show-items-counter"
        label={t("showItemsCounter")}
        checked={showItemsCounter}
        onChange={toggleShowItemsCounter}
      />
      <SettingToggle
        testId="setting-scroll-to-top"
        label={t("scrollToTop")}
        checked={showScrollToTop}
        onChange={toggleShowScrollToTop}
      />
    </div>
  );
}

export function SettingToggle({
  label,
  checked,
  onChange,
  testId,
  id,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  /** Стабильный якорь для E2E: подписи переводятся, тумблеры — нет. */
  testId: string;
  /** Что переключается, когда таких тумблеров несколько. */
  id?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm text-gray-600 dark:text-zinc-300">{label}</span>
      <button
        type="button"
        data-testid={testId}
        data-id={id}
        aria-label={label}
        disabled={disabled}
        onClick={onChange}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
          checked ? "bg-gray-800 dark:bg-zinc-200" : "bg-gray-200 dark:bg-zinc-700"
        }`}
        role="switch"
        aria-checked={checked}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white dark:bg-zinc-900 shadow transform transition-transform duration-200 ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}
