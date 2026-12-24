/**
 * Тема — тоже настройка устройства. По умолчанию следует системе, как
 * `defaultTheme="system"` в старом приложении; явный выбор сохраняется.
 *
 * Ключ хранилища и правило выбора продублированы в `public/theme-init.js`:
 * тот скрипт применяет тему до первой отрисовки и не может импортировать
 * модуль. Меняя одно, меняй и другое — E2E проверяет их совпадение.
 */

export type ThemePreference = "light" | "dark" | "system";

export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "sl.theme";

export function parseThemePreference(value: string | null): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}
