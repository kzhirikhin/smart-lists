import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";

import { readSetting, writeSetting } from "./storage";
import {
  THEME_STORAGE_KEY,
  parseThemePreference,
  resolveTheme,
  type ThemePreference,
} from "./theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeToSystemTheme(onChange: () => void): () => void {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function systemPrefersDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

/**
 * Переключатель темы. Подпись называет тему, в которую переключит нажатие, а
 * иконка показывает текущую — как в старом приложении.
 */
export function ThemeToggle() {
  const t = useTranslations("Common");
  const [preference, setPreference] = useState<ThemePreference>(() =>
    parseThemePreference(readSetting(THEME_STORAGE_KEY)),
  );
  const systemDark = useSyncExternalStore(subscribeToSystemTheme, systemPrefersDark);
  const resolved = resolveTheme(preference, systemDark);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolved === "dark");
  }, [resolved]);

  const next = resolved === "dark" ? "light" : "dark";
  const label = next === "dark" ? t("themeDark") : t("themeLight");

  return (
    <button
      type="button"
      data-testid="theme-toggle"
      data-theme={resolved}
      aria-label={label}
      title={label}
      onClick={() => {
        writeSetting(THEME_STORAGE_KEY, next);
        setPreference(next);
      }}
      className="rounded-md p-2 transition-colors hover:bg-gray-100 dark:hover:bg-zinc-800"
    >
      {resolved === "dark" ? <MoonIcon /> : <SunIcon />}
    </button>
  );
}

function SunIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-6 w-6 text-gray-700"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-6 w-6 text-gray-200"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}
